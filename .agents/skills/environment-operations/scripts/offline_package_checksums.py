#!/usr/bin/env python3
from __future__ import annotations

import argparse
import hashlib
import os
import re
import tarfile
from pathlib import Path, PurePosixPath


MANIFEST = "SHA256SUMS"
EXCLUDED_NAMES = {MANIFEST, f".{MANIFEST}.tmp", ".DS_Store"}
WINDOWS_DRIVE = re.compile(r"^[A-Za-z]:")


def digest(path: Path) -> str:
    value = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            value.update(chunk)
    return value.hexdigest()


def validate_relative(name: str) -> None:
    normalized = name.removeprefix("./")
    path = PurePosixPath(normalized)
    parts = path.parts
    if not normalized or "\\" in normalized or path.is_absolute() or ".." in parts:
        raise ValueError(f"unsafe path: {name}")
    if WINDOWS_DRIVE.match(normalized):
        raise ValueError(f"windows path is forbidden: {name}")
    if any(part in {".deploy-build", "__MACOSX"} for part in parts):
        raise ValueError(f"local or metadata path is forbidden: {name}")
    if any(part.startswith("._") or part == ".DS_Store" for part in parts):
        raise ValueError(f"macOS metadata is forbidden: {name}")
    if parts and parts[0] in {"Users", "home", "mnt", "private", "tmp"}:
        raise ValueError(f"host path is forbidden: {name}")


def payload_files(root: Path) -> list[Path]:
    files: list[Path] = []
    for path in root.rglob("*"):
        if not path.is_file() or path.is_symlink():
            continue
        rel = path.relative_to(root).as_posix()
        validate_relative(rel)
        if path.name in EXCLUDED_NAMES or path.suffix == ".sha256":
            continue
        files.append(path)
    return sorted(files, key=lambda item: item.relative_to(root).as_posix())


def write_manifest(root: Path) -> Path:
    target = root / MANIFEST
    lines = [
        f"{digest(path)}  ./{path.relative_to(root).as_posix()}"
        for path in payload_files(root)
    ]
    target.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return target


def parse_manifest(root: Path) -> list[tuple[str, Path]]:
    target = root / MANIFEST
    entries: list[tuple[str, Path]] = []
    for line_number, raw in enumerate(target.read_text(encoding="utf-8").splitlines(), start=1):
        if not raw.strip():
            continue
        try:
            expected, name = raw.split("  ", 1)
        except ValueError as exc:
            raise ValueError(f"invalid manifest line {line_number}") from exc
        name = name.removeprefix("./")
        validate_relative(name)
        if Path(name).name in EXCLUDED_NAMES or name.endswith(".sha256"):
            raise ValueError(f"manifest contains excluded file: {name}")
        path = root / name
        if not path.is_file() or path.is_symlink() or not path.resolve().is_relative_to(root.resolve()):
            raise ValueError(f"manifest payload is missing or unsafe: {name}")
        entries.append((expected, path))
    return entries


def verify_manifest(root: Path) -> None:
    entries = parse_manifest(root)
    paths = [p for _, p in entries]
    if len(paths) != len(set(paths)) or set(paths) != set(payload_files(root)):
        raise ValueError("manifest must cover every payload exactly once")
    for expected, path in entries:
        actual = digest(path)
        if actual != expected:
            raise ValueError(f"checksum mismatch: {path.relative_to(root)}")


def archive_filter(info: tarfile.TarInfo) -> tarfile.TarInfo:
    validate_relative(info.name)
    info.uid = 0
    info.gid = 0
    info.uname = ""
    info.gname = ""
    info.mtime = 0
    info.pax_headers = {}
    return info


def write_archive(root: Path, archive: Path) -> None:
    verify_manifest(root)
    archive.parent.mkdir(parents=True, exist_ok=True)
    with tarfile.open(archive, "w:gz", format=tarfile.PAX_FORMAT) as output:
        for path in sorted(root.rglob("*"), key=lambda item: item.relative_to(root).as_posix()):
            if path.is_symlink():
                raise ValueError(f"symlink is forbidden: {path.relative_to(root)}")
            rel = path.relative_to(root).as_posix()
            validate_relative(rel)
            output.add(path, arcname=rel, recursive=False, filter=archive_filter)


def inspect_tar(archive: Path) -> None:
    with tarfile.open(archive, "r:gz") as source:
        for member in source.getmembers():
            validate_relative(member.name)
            if member.issym() or member.islnk() or member.isdev():
                raise ValueError(f"unsafe tar member type: {member.name}")
            if member.pax_headers:
                forbidden = [key for key in member.pax_headers if "xattr" in key.lower()]
                if forbidden:
                    raise ValueError(f"extended attributes are forbidden: {member.name}")


def write_outer_checksum(archive: Path) -> Path:
    target = archive.with_name(f"{archive.name}.sha256")
    target.write_text(f"{digest(archive)}  {archive.name}\n", encoding="utf-8")
    return target


def parser() -> argparse.ArgumentParser:
    result = argparse.ArgumentParser()
    sub = result.add_subparsers(dest="command", required=True)
    for name in ("write-manifest", "verify-manifest"):
        command = sub.add_parser(name)
        command.add_argument("--root", required=True)
    command = sub.add_parser("write-archive")
    command.add_argument("--root", required=True)
    command.add_argument("--archive", required=True)
    command = sub.add_parser("inspect-tar")
    command.add_argument("--archive", required=True)
    command = sub.add_parser("write-outer-checksum")
    command.add_argument("--archive", required=True)
    return result


def main() -> int:
    args = parser().parse_args()
    if args.command == "write-manifest":
        print(write_manifest(Path(args.root).resolve()))
    elif args.command == "verify-manifest":
        verify_manifest(Path(args.root).resolve())
        print("PASS")
    elif args.command == "write-archive":
        write_archive(Path(args.root).resolve(), Path(args.archive).resolve())
        print(Path(args.archive).resolve())
    elif args.command == "inspect-tar":
        inspect_tar(Path(args.archive).resolve())
        print("PASS")
    elif args.command == "write-outer-checksum":
        print(write_outer_checksum(Path(args.archive).resolve()))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
