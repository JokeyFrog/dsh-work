package main

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

const componentVersion = "2.3.0"
const payloadSHA256 = "b505e1d6cf35638eb7ce277b9450f397ac03141e472184852d3a84077e2be76f"

var requiredFiles = []string{"HikWonderCast.exe", "Qt5Core.dll", "Qt5Gui.dll", "Qt5Widgets.dll", "platforms/qwindows.dll"}
var reservedName = regexp.MustCompile(`(?i)^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)`)

func verifyPayload(data []byte) error {
	sum := sha256.Sum256(data)
	if hex.EncodeToString(sum[:]) != payloadSHA256 {
		return fmt.Errorf("投屏程序内容校验失败，请重新下载完整程序")
	}
	return nil
}

func extractPayload(data []byte, destination string) error {
	archive, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return fmt.Errorf("无法读取投屏组件: %w", err)
	}
	if len(archive.File) > 5000 {
		return fmt.Errorf("投屏组件文件数量超过限制")
	}
	seen := map[string]bool{}
	var total uint64
	for _, file := range archive.File {
		name := strings.TrimPrefix(file.Name, "./")
		if name == "" && file.Name == "./" {
			continue
		}
		if strings.Contains(name, "\\") || strings.HasPrefix(name, "/") || file.Mode()&os.ModeSymlink != 0 || (!file.Mode().IsRegular() && !file.FileInfo().IsDir()) {
			return fmt.Errorf("投屏组件路径或文件类型无效")
		}
		for _, part := range strings.Split(strings.TrimSuffix(name, "/"), "/") {
			if part == "" || part == "." || part == ".." || strings.ContainsAny(part, ":\x00\r\n") || strings.HasSuffix(part, ".") || strings.HasSuffix(part, " ") || reservedName.MatchString(part) {
				return fmt.Errorf("投屏组件包含不安全的文件名")
			}
		}
		key := strings.ToLower(strings.TrimSuffix(name, "/"))
		if seen[key] {
			return fmt.Errorf("投屏组件包含重复文件")
		}
		seen[key] = true
		if file.UncompressedSize64 > 100<<20 || total > 400<<20-file.UncompressedSize64 {
			return fmt.Errorf("投屏组件超过大小限制")
		}
		total += file.UncompressedSize64
		const prefix = "win32/HikWonderCast/"
		if !strings.HasPrefix(name, prefix) || name == prefix {
			continue
		}
		target := filepath.Join(destination, filepath.FromSlash(strings.TrimPrefix(name, prefix)))
		if file.FileInfo().IsDir() {
			if err := os.MkdirAll(target, 0700); err != nil {
				return err
			}
			continue
		}
		if err := os.MkdirAll(filepath.Dir(target), 0700); err != nil {
			return err
		}
		if err := extractFile(file, target); err != nil {
			return err
		}
	}
	for _, name := range requiredFiles {
		info, err := os.Stat(filepath.Join(destination, filepath.FromSlash(name)))
		if err != nil || !info.Mode().IsRegular() {
			return fmt.Errorf("投屏组件缺少必要文件: %s", name)
		}
	}
	exe, err := os.ReadFile(filepath.Join(destination, requiredFiles[0]))
	if err != nil {
		return err
	}
	if len(exe) < 64 || string(exe[:2]) != "MZ" {
		return fmt.Errorf("投屏组件不是有效的 Windows 程序")
	}
	offset := uint64(binary.LittleEndian.Uint32(exe[60:64]))
	if offset+6 > uint64(len(exe)) || string(exe[offset:offset+4]) != "PE\x00\x00" {
		return fmt.Errorf("投屏程序 PE 头无效")
	}
	machine := binary.LittleEndian.Uint16(exe[offset+4 : offset+6])
	if machine != 0x14c && machine != 0x8664 {
		return fmt.Errorf("投屏程序不支持此架构")
	}
	return nil
}

func extractFile(file *zip.File, target string) error {
	reader, err := file.Open()
	if err != nil {
		return err
	}
	defer reader.Close()
	out, err := os.OpenFile(target, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return err
	}
	n, copyErr := io.Copy(out, io.LimitReader(reader, int64(file.UncompressedSize64)+1))
	closeErr := out.Close()
	if copyErr != nil {
		return copyErr
	}
	if n != int64(file.UncompressedSize64) {
		return fmt.Errorf("投屏组件大小校验失败")
	}
	return closeErr
}
