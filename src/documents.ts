import type { Workbench } from "./workbench.js";
import { rows } from "./hiklink.js";

export const documentSpaces = [
  "my",
  "shared",
  "received",
  "favorites",
  "trash",
] as const;
export type DocumentSpace = (typeof documentSpaces)[number];
export async function listDocuments(
  w: Workbench,
  v: {
    space: DocumentSpace;
    folder: string;
    query: string;
    page: number;
  },
) {
  const owner = w.s.account!.username;
  const call = (args: string[]) =>
    w.bots.documentCommand(owner, w.cli, ["doc", ...args]);
  let payloads: any[],
    hasMore = false,
    total: number | undefined;
  if (v.query.trim()) {
    payloads = [
      await call([
        "search",
        "--keywords",
        v.query.trim(),
        "--page",
        String(v.page),
        "--page-size",
        "30",
      ]),
    ];
    total = payloads[0].data?.total;
    hasMore =
      typeof total === "number"
        ? v.page * 30 < total
        : rows(payloads[0]).length === 30;
  } else if (v.folder) {
    payloads = [
      await call([
        "list",
        "--folder-token",
        v.folder,
        "--rank-column",
        "MODIFIED_TIME",
        "--rank-order",
        "DESC",
      ]),
    ];
  } else if (v.space === "favorites" || v.space === "trash") {
    payloads = [await call([v.space])];
  } else {
    // The service paginates folders and files independently, with no total count.
    const results = await Promise.allSettled(
      ["folders", "files"].map((kind) =>
        call([
          v.space + "-" + kind,
          "--page",
          String(v.page),
          "--page-size",
          "30",
        ]),
      ),
    );
    const failed = results.find((r) => r.status === "rejected");
    if (failed?.status === "rejected") throw failed.reason;
    payloads = results.map((r) => (r as PromiseFulfilledResult<any>).value);
    hasMore = payloads.some((p) => rows(p).length === 30);
  }
  const items = payloads.flatMap((payload) =>
    rows(payload).map((n) => {
      const token = String(
        n.nodeToken || n.token || n.fileToken || n.folderToken || "",
      );
      const type = String(n.type ?? "FILE"),
        name = String(n.name ?? n.fileName ?? "文档");
      const item: any = { token, type, name, modifiedTime: n.modifiedTime };
      if (type === "FOLDER") item.folderToken = token;
      else if (token && v.space !== "trash") {
        item.attachment = {
          key: "doc:" + token,
          source: "doc",
          kind: "file",
          name,
          size: Number(n.fileSize ?? 0),
          fileId: token,
        };
        w.files.register(owner, item.attachment);
      }
      return item;
    }),
  );
  return { items, hasMore, total };
}
