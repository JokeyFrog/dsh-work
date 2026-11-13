import { readFile, writeFile } from "node:fs/promises";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { imageSize } from "image-size";
import { stdin as input, stdout as output } from "node:process";

import {
  applyQuery,
  boundedBytes,
  findAccessToken,
  isApiFailure,
  isTokenInvalidOrExpired,
  joinApi,
  requestApi,
} from "./client.mjs";
import {
  collaboratorType,
  filenameFromDisposition,
  folderQuery,
  freeQuery,
  scheduleBody,
  scheduleListQuery,
} from "./docCal.mjs";
import {
  configPath,
  loadConfig,
  resolveBaseUrl,
  resolveHikkeBaseUrl,
  saveConfig,
} from "./config.mjs";
import {
  isTokenExpired,
  readSystemCredentialPassword,
  readSystemCredentialToken,
  saveSystemCredentialPassword,
  vendorLogin,
} from "./auth.mjs";

const COMMANDS = [
  {
    name: "im send",
    method: "POST",
    path: "/im/message/send",
    help: "发送文本，或 --file 文件副本 / --image 原生图片。服务端读查询参数，不读 JSON",
    queryEncoded: true,
    prepare(flags) {
      return {
        json: {
          chatNo: flags["chat-no"],
          content: flags.content,
          msgType: flags.file ? "file" : "text",
          atWho: flags.at || "",
        },
      };
    },
  },
  {
    name: "im reply",
    method: "POST",
    path: "/im/message/send",
    help: "引用回复。msgType=quote_message，用 seqId 或 messageId 定位原消息",
    queryEncoded: true,
    prepare(flags) {
      return {
        json: {
          chatNo: flags["chat-no"] || flags.chatid,
          content: flags.content,
          msgType: "quote_message",
          seqId: flags["seq-id"] || flags.seqId,
          messageId: flags.messageid,
          atWho: flags.at || "",
        },
      };
    },
  },
  {
    name: "im chat-list",
    method: "GET",
    path: "/im/chat",
    help: "列出会话。chatType=GROUP 只看群，lastChatTime 为续拉游标",
    query: { chatType: "type", lastChatTime: "last-chat-time" },
  },
  {
    name: "im detail",
    method: "GET",
    path: "/im/chat/",
    help: "会话详情。chatNo 是路径参数",
    suffix: "chat-no",
  },
  {
    name: "im members",
    method: "GET",
    path: "/im/chat/",
    help: "会话成员。路径为 /im/chat/{chatNo}/user",
    suffix: "chat-no",
    suffixTail: "/user",
    query: { size: "size" },
  },
  {
    name: "im chat-biz",
    method: "GET",
    path: "/im/chat/queryByChatBizNo",
    help: "按业务会话号查询会话",
    query: { chatBizNo: "chat-biz-no" },
  },
  {
    name: "im groups",
    method: "GET",
    path: "/search/groupchat",
    help: "搜索群聊",
    query: { q: "keyword", page: "page", pageSize: "page-size" },
  },
  {
    name: "im create-group",
    method: "POST",
    path: "/im/chat",
    help: "创建群聊",
    body: { name: "name", members: "members" },
  },
  {
    name: "im messages",
    method: "GET",
    path: "/im/messages",
    help: "按 seq 区间列消息。page/pageSize 对这个接口无效",
    query: {
      chatNo: "chat-no",
      beginSeqId: "begin-seq",
      endSeqId: "end-seq",
    },
  },
  {
    name: "im search",
    method: "POST",
    path: "/search/messageFullTextSearch",
    help: "检索聊天记录。POST 表单 keywords/page/pageSize",
    formEncoded: true,
    body: {
      keywords: "keyword",
      chatNo: "chat-no",
      page: "page",
      pageSize: "page-size",
      startTime: "start-time",
      endTime: "end-time",
    },
  },
  {
    name: "im upload",
    method: "POST",
    path: "/hiklinkcliapi/imfile/upload",
    help: "上传 IM 文件。必须带 flag=BLUE，否则网关 500",
    file: "file",
    prepare(flags) {
      return { query: { flag: flags.flag || "BLUE" } };
    },
  },
  {
    name: "im download",
    method: "POST",
    path: "/rms/im/atturl",
    help: "下载 IM 文件。POST 查询 fileId、bizType、flag，再拉取 attUrl",
    queryEncoded: true,
    downloadUrl: true,
    prepare(flags) {
      return {
        json: {
          fileId: flags["file-id"],
          bizType: flags["biz-type"] || "imFile",
          flag: flags.flag || "BLUE",
          rmsReqId: flags["rms-req-id"],
          robotFileUrl: flags["robot-file-url"],
        },
      };
    },
  },
  {
    name: "contact search",
    method: "GET",
    path: "/contacts",
    help: "按姓名、账号或手机号检索通讯录",
    query: { queryparams: "keyword", size: "size", page: "page" },
  },
  {
    name: "contact users",
    method: "GET",
    path: "/user",
    help: "按 size 拉取用户",
    query: { size: "size" },
  },
  ...[
    ["my-folders", "/mySpace/folderList"],
    ["my-files", "/mySpace/fileList"],
    ["shared-folders", "/myShareSpace/folderList"],
    ["shared-files", "/myShareSpace/fileList"],
    ["received-folders", "/shareMeSpace/folderList/v2"],
    ["received-files", "/shareMeSpace/fileList"],
    ["favorites", "/favoriteSpace/docList"],
    ["trash", "/trashSpace/docList"],
  ].map(([name, path]) => ({
    name: "doc " + name,
    method: "GET",
    path: "/doc" + path,
    help: "云文档空间目录；使用当前账号 MOA 登录态",
    prepare(flags) {
      return { query: { pageNum: flags.page || "1", pageSize: flags["page-size"] || "30", rankColumn: "MODIFIED_TIME", rankOrder: "DESC" } };
    },
  })),
  {
    name: "doc search",
    method: "POST",
    path: "/doc/search/docFullTextSearch",
    help: "检索云文档。实测为 POST 表单字段 keywords/page/pageSize，JSON 体会 500",
    formEncoded: true,
    body: { keywords: "keywords", page: "page", pageSize: "page-size" },
  },
  {
    name: "doc list",
    method: "GET",
    path: "/doc/folder/children",
    help: "列出文件夹内容。sortBy/order 会按官方客户端映射为 rankColumn/rankOrder",
    prepare(flags) {
      return { query: folderQuery(flags) };
    },
  },
  {
    name: "doc upload",
    method: "POST",
    path: "/doc/file/upload",
    help: "上传云文档。本地路径用 --location，对应官方 -l",
    file: "location",
    fields: { parentFolderToken: "parent-folder-token", fileName: "file-name" },
  },
  {
    name: "doc download",
    method: "GET",
    path: "/doc/file/download",
    help: "按 fileToken 下载云文档",
    query: { fileToken: "file-token" },
    download: "output",
  },
  {
    name: "doc perm-list",
    method: "GET",
    path: "/doc/fileCollaborator/list",
    help: "查看协作者",
    query: { fileToken: "file-token" },
  },
  {
    name: "doc perm-add",
    method: "POST",
    path: "/doc/fileCollaborator/create",
    help: "添加协作者",
    body: {
      fileToken: "file-token",
      collaboratorId: "collaborator-id",
      permRole: "perm-role",
      needNotify: "need-notify",
      notifyText: "notify-text",
    },
    prepare(flags) {
      return { json: { collaboratorType: collaboratorType(flags["collaborator-type"]) } };
    },
  },
  {
    name: "doc perm-update",
    method: "POST",
    path: "/doc/fileCollaborator/update",
    help: "修改协作者权限",
    body: {
      fileToken: "file-token",
      collaboratorId: "collaborator-id",
      permRole: "perm-role",
      isExtend: "is-extend",
    },
    prepare(flags) {
      return { json: { collaboratorType: collaboratorType(flags["collaborator-type"]) } };
    },
  },
  {
    name: "doc perm-delete",
    method: "POST",
    path: "/doc/fileCollaborator/delete",
    help: "删除协作者",
    body: {
      fileToken: "file-token",
      collaboratorId: "collaborator-id",
    },
    prepare(flags) {
      return { json: { collaboratorType: collaboratorType(flags["collaborator-type"]) } };
    },
  },
  {
    name: "cal sync",
    method: "POST",
    path: "/calcore/calendar/sync",
    help: "拉取日历列表。实测必须 POST，GET 会 405；响应字段是 syncList",
    body: {},
  },
  {
    name: "cal list",
    method: "GET",
    path: "/calcore/schedule/list",
    help: "按日历编号列出日程。查询名是 calendarNoList，不是 start/end",
    prepare(flags) {
      return { query: scheduleListQuery(flags) };
    },
  },
  {
    name: "cal list-all",
    method: "GET",
    path: "/calcore/schedule/listAll",
    help: "按时间列出日程。响应字段含 calendarTitle、createUid",
    prepare(flags) {
      return { query: scheduleListQuery(flags) };
    },
  },
  {
    name: "cal add",
    method: "POST",
    path: "/calcore/schedule",
    help: "创建日程。服务端读查询参数，不读 JSON；时间用毫秒时间戳",
    queryEncoded: true,
    prepare(flags) {
      return { json: scheduleBody(flags) };
    },
  },
  {
    name: "cal update",
    method: "POST",
    path: "/calcore/schedule/update",
    help: "修改日程。字段走查询参数",
    queryEncoded: true,
    prepare(flags) {
      return { json: scheduleBody(flags, { update: true }) };
    },
  },
  {
    name: "cal delete",
    method: "POST",
    path: "/calcore/schedule/delete",
    help: "删除日程。scheduleNo 和 calendarNo 走查询参数",
    queryEncoded: true,
    body: { scheduleNo: "schedule-no", calendarNo: "calendar-no" },
  },
  {
    name: "cal detail",
    method: "GET",
    path: "/calcore/schedule/detail",
    help: "查询日程详情",
    query: { scheduleNo: "schedule-no", calendarNo: "calendar-no" },
  },
  {
    name: "cal free",
    method: "GET",
    path: "/search/schedule",
    help: "查询空闲时间。用户名写入 queryParam，默认 limit=100",
    prepare(flags) {
      return { query: freeQuery(flags) };
    },
  },
  {
    name: "hikke templates",
    method: "GET",
    path: "/hikkeapi/cli/project/templates",
    help: "查询海客项目模板",
    host: "hikke",
    query: { type: "type" },
  },
  {
    name: "hikke project-create",
    method: "POST",
    path: "/hikke-minder/cli/minder-project/createProject",
    help: "创建海客项目",
    host: "hikke",
    body: { title: "title", description: "description", templateId: "template-id" },
  },
  {
    name: "hikke project-list",
    method: "POST",
    path: "/hikkeapi/cli/project/queryPage",
    help: "查询海客项目。必须 POST JSON",
    host: "hikke",
    body: { title: "title", state: "state", pageNum: "page-num", pageSize: "page-size" },
  },
  {
    name: "hikke project-update",
    method: "POST",
    path: "/hikke-minder/cli/minder-project/updateProject/",
    help: "更新海客项目",
    host: "hikke",
    suffix: "project-id",
    body: { title: "title", description: "description" },
  },
  {
    name: "hikke project-get",
    method: "GET",
    path: "/hikkeapi/cli/project/queryDetail/",
    help: "查询海客项目详情",
    host: "hikke",
    suffix: "project-id",
  },
  {
    name: "hikke project-finish",
    method: "POST",
    path: "/hikkeapi/cli/project/project/finish/",
    help: "结项",
    host: "hikke",
    suffix: "project-id",
  },
  {
    name: "hikke task-create",
    method: "POST",
    path: "/hikkeapi/cli/task/save",
    help: "创建任务",
    host: "hikke",
    body: {
      projectId: "project-id",
      text: "text",
      priority: "priority",
      workTime: "work-time",
    },
  },
  {
    name: "hikke task-list",
    method: "POST",
    path: "/hikkeapi/cli/task/queryTaskListByPage",
    help: "查询任务。必须 POST JSON",
    host: "hikke",
    body: { projectId: "project-id", page: "page", pageSize: "page-size" },
  },
  {
    name: "hikke task-update",
    method: "POST",
    path: "/hikke-minder/cli/minder-task/updateTask",
    help: "更新任务",
    host: "hikke",
    body: { projectId: "project-id", taskId: "task-id", text: "text", priority: "priority", workTime: "work-time" },
  },
  {
    name: "hikke task-delete",
    method: "POST",
    path: "/hikke-minder/cli/minder-task/deleteTask/",
    help: "删除任务",
    host: "hikke",
    suffix: "task-id",
  },
  {
    name: "hikke task-class",
    method: "GET",
    path: "/hikkeapi/cli/taskClass/queryByProjectId",
    help: "查询任务类别",
    host: "hikke",
    query: { projectId: "project-id" },
  },
  {
    name: "hikke task-get",
    method: "GET",
    path: "/hikkeapi/cli/task/taskDetail/",
    help: "查询任务详情",
    host: "hikke",
    suffix: "task-id",
  },
  {
    name: "hikke progress-create",
    method: "POST",
    path: "/hikke-minder/cli/minder-progress/createProgress",
    help: "登记任务进展",
    host: "hikke",
    body: {
      projectId: "project-id",
      taskId: "task-id",
      progressDate: "progress-date",
      workTime: "work-time",
      description: "description",
    },
  },
  {
    name: "hikke progress-list",
    method: "GET",
    path: "/hikkeapi/cli/progress/progress/query",
    help: "查询任务进展",
    host: "hikke",
    query: { taskId: "task-id" },
  },
  {
    name: "hikke progress-update",
    method: "POST",
    path: "/hikkeapi/cli/progress/progress/update",
    help: "修改任务进展",
    host: "hikke",
    body: {
      id: "id",
      projectId: "project-id",
      taskId: "task-id",
      workTime: "work-time",
      description: "description",
      progressDate: "progress-date",
    },
  },
  {
    name: "hikke progress-delete",
    method: "POST",
    path: "/hikkeapi/cli/progress/progress/delete/",
    help: "删除任务进展",
    host: "hikke",
    suffix: "id",
  },
];

function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith("--")) {
      positionals.push(arg);
      continue;
    }
    const eq = arg.indexOf("=");
    let key;
    let value;
    if (eq !== -1) {
      key = arg.slice(2, eq);
      value = arg.slice(eq + 1);
    } else {
      key = arg.slice(2);
      const next = argv[index + 1];
      if (next === undefined || next.startsWith("--")) value = "true";
      else {
        value = next;
        index += 1;
      }
    }
    if (key === "query" || key === "field") {
      flags[key] = [...(flags[key] ?? []), value];
    } else {
      flags[key] = value;
    }
  }
  return { positionals, flags };
}

function pairs(values = []) {
  const out = {};
  for (const item of values) {
    const eq = item.indexOf("=");
    if (eq <= 0) throw new Error(`需要 key=value：${item}`);
    out[item.slice(0, eq)] = item.slice(eq + 1);
  }
  return out;
}

function pick(flags, mapping = {}) {
  const out = {};
  for (const [apiName, flagName] of Object.entries(mapping)) {
    if (flags[flagName] !== undefined) out[apiName] = flags[flagName];
  }
  return out;
}

function help() {
  const lines = [
    "hiklink — 使用账号密码登录的 HikLink 命令行",
    "",
    "没有调用方 / agent 限制，也不会读取 HiWork 或系统钥匙串里的既有登录态。",
    "密码只用于当次登录请求，不写入配置。",
    "",
    "登录:",
    "  hiklink login --username <账号> [--password <密码>] [--network blue|red|test-blue|test-red|moa|moa-test]",
    "  hiklink logout",
    "  hiklink status",
    "",
    "已映射的接口:",
    "  hiklink im chat                在最近 100 个会话里按 --username 或 --groupname 筛选",
    "  hiklink im history             按 --groupname 或 --chat-no 看最近消息，--count 默认 20",
    "  hiklink meeting list           列出标题含「会议」的日历中的日程",
  ];
  for (const command of COMMANDS) {
    lines.push(`  hiklink ${command.name.padEnd(24)} ${command.help}`);
  }
  lines.push(
    "",
    "任意已登录请求:",
    "  hiklink api <GET|POST> <path> [--query k=v] [--field k=v] [--json '{}'] [--file <path>]",
    "",
    "通用参数: --base-url、--hikke-base-url、--query、--field、--json、--verbose",
    "配置文件只保存网络、base URL 和 accessToken。",
  );
  return lines.join("\n");
}

async function promptSecret(label) {
  if (!input.isTTY) throw new Error(`请通过参数或环境变量提供${label}`);
  output.write(`${label}: `);
  input.setRawMode(true);
  input.resume();
  input.setEncoding("utf8");
  let value = "";
  return new Promise((resolve, reject) => {
    const onData = (chunk) => {
      if (chunk === "\u0003") {
        input.setRawMode(false);
        reject(new Error("已取消"));
        return;
      }
      if (chunk === "\r" || chunk === "\n" || chunk === "\u0004") {
        input.setRawMode(false);
        input.pause();
        input.off("data", onData);
        output.write("\n");
        resolve(value);
        return;
      }
      if (chunk === "\u007f" || chunk === "\b") {
        value = value.slice(0, -1);
        return;
      }
      value += chunk;
    };
    input.on("data", onData);
  });
}

async function sendFileMessage(flags, config) {
  const token = requireToken(config);
  if (flags.image && (flags.file || flags.location)) throw new Error("图片与文件不能同时发送");
  const filePath = flags.image || flags.file || flags.location;
  const bytes = await readFile(filePath);
  const fileName = path.basename(filePath);
  let image;
  if (flags.image) {
    const {width, height, type} = imageSize(bytes);
    if (!["png", "jpg", "gif", "webp", "bmp"].includes(type) || !width || !height)
      throw new Error("请选择有效的 PNG、JPEG、GIF、WebP 或 BMP 图片");
    image = {
      imageOriginalHeight: height, imageOriginalWidth: width,
      aspectRatio: (width / height).toFixed(3), sendImageType: 1,
      imageSize: bytes.length,
    };
  }
  const form = new FormData();
  form.set("file", new Blob([bytes]), fileName);
  const uploaded = await requestApi({
    method: "POST",
    url: applyQuery(joinApi(resolveBaseUrl(config, flags), "/hiklinkcliapi/imfile/upload"), {
      flag: flags.flag || "BLUE",
    }),
    token,
    form,
  });
  if (isApiFailure(uploaded)) {
    printResult(uploaded);
    return 1;
  }
  const item = uploaded.payload?.data?.[0] ?? {};
  const fileId = item.name || item.fileId;
  if (!fileId) throw new Error("上传响应里没有文件 id");
  const sent = await requestApi({
    method: "POST",
    url: applyQuery(joinApi(resolveBaseUrl(config, flags), "/im/message/send"), {
      chatNo: flags["chat-no"],
      msgType: image ? "image" : "file",
      atWho: flags.at || "",
      fileId,
      flag: item.flag || "BLUE",
      content: JSON.stringify({
        name: item.originName || fileName,
        ...(image ? {...image, imageName: item.originName || fileName} : {}),
        size: bytes.length,
        flag: item.flag || "BLUE",
        fileId,
        fileid: fileId,
      }),
    }),
    token,
  });
  printResult(sent);
  return isApiFailure(sent) ? 1 : 0;
}

function messageText(content) {
  if (content == null) return "";
  const text = String(content);
  if (!text.startsWith("{")) return text;
  try {
    const parsed = JSON.parse(text);
    return parsed.name || parsed.text || parsed.title || text;
  } catch {
    return text;
  }
}

async function showChatHistory(flags, config) {
  const token = requireToken(config);
  const base = resolveBaseUrl(config, flags);
  let chatNo = flags["chat-no"];
  if (!chatNo) {
    const name = flags.groupname || flags.username;
    if (!name) throw new Error("缺少 --groupname、--username 或 --chat-no");
    const searched = await requestApi({
      method: "GET",
      url: applyQuery(joinApi(base, "/search/groupchat"), { q: name, page: 1, pageSize: 20 }),
      token,
    });
    const searchedRows = searched.payload?.data;
    const searchedHit = Array.isArray(searchedRows)
      ? searchedRows.find((item) => String(item.chatName || "").includes(name))
      : null;
    if (searchedHit?.chatNo) {
      chatNo = searchedHit.chatNo;
    } else {
      const listed = await requestApi({ method: "GET", url: joinApi(base, "/im/chat"), token });
      if (isApiFailure(listed) || !Array.isArray(listed.payload?.data)) {
        printResult(listed);
        return 1;
      }
      const hit = listed.payload.data.find((item) => String(item.chatName || "").includes(name));
      if (!hit) throw new Error(`找不到「${name}」。确认群名后重试，或直接传 --chat-no`);
      chatNo = hit.chatNo;
    }
  }
  const detail = await requestApi({
    method: "GET",
    url: joinApi(base, `/im/chat/${encodeURIComponent(chatNo)}`),
    token,
  });
  if (isApiFailure(detail)) {
    printResult(detail);
    return 1;
  }
  const latest = Number(detail.payload?.data?.msgCurrSeq || detail.payload?.data?.maxId || 0);
  const count = Math.min(100, Math.max(1, Number(flags.count || 20)));
  const begin = flags["begin-seq"] || Math.max(1, latest - count + 1);
  const end = flags["end-seq"] || latest;
  const messages = await requestApi({
    method: "GET",
    url: applyQuery(joinApi(base, "/im/messages"), { chatNo, beginSeqId: begin, endSeqId: end }),
    token,
  });
  if (isApiFailure(messages) || !Array.isArray(messages.payload?.data)) {
    printResult(messages);
    return 1;
  }
  const rows = messages.payload.data.map((item) => ({
    seqId: item.seqId,
    time: item.gmtCreated || item.sendTime || item.createTime || null,
    sender: item.senderName || item.senderUid || "",
    type: item.msgType,
    text: messageText(item.content),
  }));
  console.log(JSON.stringify({
    errcode: 0,
    chatNo,
    chatName: detail.payload?.data?.chatName || null,
    beginSeqId: begin,
    endSeqId: end,
    data: rows,
  }, null, 2));
  return 0;
}

async function filterChats(flags, config) {
  const token = requireToken(config);
  const url = applyQuery(joinApi(resolveBaseUrl(config, flags), "/im/chat"), {
    chatType: flags.type,
    lastChatTime: flags["last-chat-time"],
  });
  const result = await requestApi({ method: "GET", url, token });
  if (isApiFailure(result) || !Array.isArray(result.payload?.data)) {
    printResult(result);
    return isApiFailure(result) ? 1 : 0;
  }
  const username = flags.username;
  const groupname = flags.groupname;
  const fileHelper = flags["file-helper"];
  let rows = result.payload.data;
  if (fileHelper === "true") {
    rows = rows.filter((item) => item.chatType === "FILE_HELPER" || /文件传输助手/.test(item.chatName || ""));
  } else if (username) {
    rows = rows.filter((item) => String(item.chatName || "").includes(username) || String(item.chatBizNo || "").includes(username));
  } else if (groupname) {
    rows = rows.filter((item) => String(item.chatName || "").includes(groupname));
  }
  console.log(JSON.stringify({ ...result.payload, data: rows }, null, 2));
  return 0;
}

async function listMeetings(flags, config) {
  const token = requireToken(config);
  const base = resolveBaseUrl(config, flags);
  const sync = await requestApi({
    method: "POST",
    url: joinApi(base, "/calcore/calendar/sync"),
    token,
    json: {},
  });
  if (isApiFailure(sync)) {
    printResult(sync);
    return 1;
  }
  const calendars = sync.payload?.data?.syncList ?? [];
  const meetingNos = calendars
    .filter((item) => /会议/.test(String(item.title || "")))
    .map((item) => item.calendarNo)
    .filter(Boolean);
  if (meetingNos.length === 0) {
    console.log(JSON.stringify({ errcode: 0, errmsg: "ok", data: [] }));
    return 0;
  }
  const now = new Date();
  const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01 00:00:00`;
  const monthEndDate = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const monthEnd = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(monthEndDate).padStart(2, "0")} 23:59:59`;
  const start = flags.start || monthStart;
  const end = flags.end || monthEnd;
  const listed = await requestApi({
    method: "GET",
    url: applyQuery(joinApi(base, "/calcore/schedule/list"), {
      calendarNoList: meetingNos.join(","),
      startTime: start,
      endTime: end,
    }),
    token,
  });
  printResult(listed);
  return isApiFailure(listed) ? 1 : 0;
}

async function resolveActiveToken(config, flags = {}, recovery = {}) {
  let token = process.env.HIKLINK_TOKEN || config.accessToken;

  if (process.env.HIKLINK_AUTH_SCOPE === "moa") {
    if (!token) throw new Error("MOA 登录态已失效，请重新登录");
    return token;
  }
  // DSH owns password storage and renewal in its signed host process. Its CLI
  // subprocess must never read or recreate the official application's records.
  if (process.env.HIKLINK_AUTH_RECOVERY === "host") {
    if (!token || isTokenExpired(token)) throw new Error("HikLink 登录态已失效");
    return token;
  }

  // 1. Check if token is present and not expired
  if (token && !isTokenExpired(token)) {
    return token;
  }

  // 2. Token is missing or expired, attempt to auto-sync from system Credential Manager
  try {
    const username = flags.username || config.username || process.env.HIKLINK_USERNAME;
    const sysToken = await readSystemCredentialToken(username);
    if (sysToken && !isTokenExpired(sysToken)) {
      // Sync back to config.json
      await saveConfig({
        ...config,
        accessToken: sysToken,
        username: username || config.username,
      });
      return sysToken;
    }
  } catch {}

  // 3. Token expired and no valid sysToken, attempt silent auto-relogin using saved system credential password
  try {
    const username = flags.username || config.username || process.env.HIKLINK_USERNAME;
    const savedPassword = await readSystemCredentialPassword(username);
    if (savedPassword && !recovery.loginAttempted) {
      recovery.loginAttempted = true;
      if (flags.verbose === "true") console.error(`[HikLink] 检测到登录态已过期，正在使用本地系统凭据钥匙串中的密码静默续期认证: ${username}...`);
      await vendorLogin(username, savedPassword);
      const renewedToken = await readSystemCredentialToken(username);
      if (renewedToken && !isTokenExpired(renewedToken)) {
        await saveConfig({
          ...config,
          accessToken: renewedToken,
          username: username || config.username,
        });
        if (flags.verbose === "true") console.error("[HikLink] 静默续期成功，已同步新 Token。");
        return renewedToken;
      }
    }
  } catch (reloginErr) {
    if (flags.verbose === "true") console.error("[HikLink] 静默续期认证失败:", reloginErr.message);
  }

  // 4. Fallback to existing token if available
  if (token) return token;

  throw new Error("尚未登录或登录态已失效。请执行 hiklink login --username <账号>");
}

function requireToken(config) {
  const token = process.env.HIKLINK_TOKEN || config.accessToken;
  if (!token) throw new Error("尚未登录。请先执行 hiklink login --username <账号>");
  return token;
}

async function login(flags, config) {
  const username = flags.username || process.env.HIKLINK_USERNAME;
  if (!username) throw new Error("缺少 --username");
  const password =
    flags.password ||
    process.env.HIKLINK_PASSWORD ||
    (await promptSecret("密码"));
  const baseUrl = resolveBaseUrl(config, flags);

  // 优先通过内置安全认证引擎完成登录，规避前置 OpenResty 网关设备特征校验
  try {
    if (flags.verbose === "true") console.error(`正在通过内置安全引擎认证登录: ${username}...`);
    await vendorLogin(username, password);

    // 只有用户主动登录允许弹出系统凭据授权；后台恢复使用默认的非交互读取。
    const token = await readSystemCredentialToken(username, { interactive: true });
    if (token) {
      // The user just supplied this password. Do not read the old Keychain
      // password here: that would cause a second, unnecessary permission prompt.
      // 登录成功后同时持久化密码到本地系统凭据安全存储，以便后续 Token 到期时自动静默刷新
      await saveSystemCredentialPassword(username, password).catch(() => {});

      const file = await saveConfig({
        ...config,
        username,
        network: flags.network || config.network || "blue",
        baseUrl,
        hikkeBaseUrl: flags["hikke-base-url"] || config.hikkeBaseUrl,
        accessToken: token,
        authorizationPrefix: config.authorizationPrefix ?? "",
      });
      console.log(JSON.stringify({ errcode: 0, errmsg: "登录成功", username }, null, 2));
      console.error(`已保存登录态：${file}`);
      return 0;
    }
  } catch (vendorErr) {
    if (flags.verbose === "true") console.error("内置安全引擎登录失败，回退直连网关通道:", vendorErr.message);
    if (!flags["login-path"]) {
      throw vendorErr;
    }
  }

  // macOS must not fall back to sending an OA password to an unverified login
  // transport just because Keychain access was denied.
  if (process.platform === "darwin" && !flags["login-path"]) {
    throw new Error("认证程序已完成，但未取得系统钥匙串中的登录态。请允许本次钥匙串读取后重试。");
  }
  // 回退通道：直连网关登录通道
  const url = joinApi(baseUrl, flags["login-path"] || "/login/cli");
  const json = {
    username,
    password,
    ...pairs(flags.field),
  };
  if (flags.json) Object.assign(json, JSON.parse(flags.json));
  if (flags.verbose === "true") console.error(`POST ${url.href}`);
  const result = await requestApi({ method: "POST", url, json });
  return finishLogin(result, { config, flags, baseUrl, username });
}

async function finishLogin(result, context) {
  printResult(result);
  if (isApiFailure(result)) return 1;
  const token = findAccessToken(result.payload);
  if (!token) {
    console.error("响应里没有 accessToken/token，未保存登录态。");
    return 1;
  }
  const file = await saveConfig({
    ...context.config,
    username: context.username,
    network: context.flags.network || context.config.network || "blue",
    baseUrl: context.baseUrl,
    hikkeBaseUrl: context.flags["hikke-base-url"] || context.config.hikkeBaseUrl,
    accessToken: token,
    authorizationPrefix: context.config.authorizationPrefix ?? "",
  });
  console.error(`已保存登录态：${file}`);
  return 0;
}

function printResult(result) {
  if (result.bytes) {
    console.log(JSON.stringify({ status: result.status, bytes: result.bytes.length, filename: fromHeader }));
    return;
  }
  if (typeof result.payload === "string") console.log(result.payload);
  else console.log(JSON.stringify(result.payload, null, 2));
}

async function runCommand(command, flags, config) {
  const recovery = {};
  let token = await resolveActiveToken(config, flags, recovery);
  const base =
    command.host === "hikke"
      ? resolveHikkeBaseUrl(config, flags)
      : resolveBaseUrl(config, flags);
  let apiPath = command.path;
  if (command.suffix) {
    const value = flags[command.suffix];
    if (!value) throw new Error(`缺少 --${command.suffix}`);
    apiPath += encodeURIComponent(value);
    if (command.suffixTail) apiPath += command.suffixTail;
  }
  const prepared = command.prepare?.(flags) ?? {};
  const json = {
    ...pick(flags, command.body),
    ...pick(flags, command.fields),
    ...prepared.json,
    ...pairs(flags.field),
    ...(flags.json ? JSON.parse(flags.json) : {}),
  };
  const url = applyQuery(joinApi(base, apiPath), {
    ...pick(flags, command.query),
    ...prepared.query,
    ...(command.queryEncoded ? json : {}),
    ...pairs(flags.query),
  });
  const hasJson = command.body || command.fields || flags.field || flags.json || prepared.json;
  const urlencoded = command.formEncoded ? json : undefined;
  let form;
  if (command.file) {
    const filePath = flags[command.file] || flags.file || flags.location;
    if (!filePath && command.name !== "im send") {
      throw new Error(`缺少 --${command.file}`);
    }
    if (filePath) {
      const bytes = await readFile(filePath);
      const fileName = flags["file-name"] || path.basename(filePath);
      form = new FormData();
      form.set("file", new Blob([bytes]), fileName);
      form.set("fileName", fileName);
      if (command.name === "doc upload") form.set("size", String(bytes.length));
      for (const [key, value] of Object.entries(json)) {
        if (value !== undefined && key !== "fileName") form.set(key, String(value));
      }
    }
  }
  if (flags.verbose === "true") console.error(`${command.method} ${url.href}`);
  const expect = command.download ? "bytes" : "json";
  let result = await requestApi({
    method: command.method,
    url,
    token,
    authorizationPrefix: config.authorizationPrefix ?? "",
    json: form || urlencoded || command.queryEncoded ? undefined : hasJson && command.method !== "GET" ? json : undefined,
    urlencoded,
    form,
    expect: command.downloadUrl ? "json" : expect,
  });

  // 如果遇到 401 或 Token 过期，自动尝试从系统凭据管理器或保存的密码重新刷新 Token 并静默重试一次
  if (process.env.HIKLINK_AUTH_SCOPE !== "moa" && process.env.HIKLINK_AUTH_RECOVERY !== "host" && isTokenInvalidOrExpired(result)) {
    try {
      const username = flags.username || config.username || process.env.HIKLINK_USERNAME;
      let refreshedToken = await readSystemCredentialToken(username);
      if (!refreshedToken || refreshedToken === token || isTokenExpired(refreshedToken)) {
        const savedPassword = await readSystemCredentialPassword(username);
        if (savedPassword && !recovery.loginAttempted) {
          recovery.loginAttempted = true;
          if (flags.verbose === "true") console.error("[HikLink] 接口 401/失效，正在使用本地凭据钥匙串密码静默重登续期...");
          await vendorLogin(username, savedPassword);
          refreshedToken = await readSystemCredentialToken(username);
        }
      }
      if (refreshedToken && refreshedToken !== token && !isTokenExpired(refreshedToken)) {
        token = refreshedToken;
        await saveConfig({ ...config, accessToken: token, username });
        if (flags.verbose === "true") console.error("已获取最新有效 Token，正在自动重试请求...");
        result = await requestApi({
          method: command.method,
          url,
          token,
          authorizationPrefix: config.authorizationPrefix ?? "",
          json: form || urlencoded || command.queryEncoded ? undefined : hasJson && command.method !== "GET" ? json : undefined,
          urlencoded,
          form,
          expect: command.downloadUrl ? "json" : expect,
        });
      }
    } catch {}
  }
  if (command.downloadUrl && !isApiFailure(result)) {
    const attUrl = result.payload?.data?.attUrl;
    if (!attUrl) throw new Error("响应里没有 attUrl");
    const fileRes = await fetch(attUrl);
    if (!fileRes.ok) throw new Error(`下载失败：HTTP ${fileRes.status}`);
    const saved = flags.output || path.basename(flags["file-id"] || "download.bin");
    await writeFile(saved, await boundedBytes(fileRes));
    console.log(JSON.stringify({ saved: path.resolve(saved), bytes: (await readFile(saved)).length }));
    return 0;
  }
  if (command.download && result.bytes) {
    const fromHeader = filenameFromDisposition(result.contentDisposition);
    const outputPath =
      flags[command.download] ||
      (fromHeader ? path.basename(fromHeader) : undefined);
    if (!outputPath) throw new Error(`缺少 --${command.download}，响应里也没有 content-disposition 文件名`);
    await writeFile(outputPath, result.bytes);
    console.log(JSON.stringify({ saved: path.resolve(outputPath), bytes: result.bytes.length, filename: fromHeader }));
    return 0;
  }
  printResult(result);
  return isApiFailure(result) ? 1 : 0;
}

async function rawApi(flags, config, method, apiPath) {
  let token = await resolveActiveToken(config, flags);
  const base = apiPath.startsWith("/hikke")
    ? resolveHikkeBaseUrl(config, flags)
    : resolveBaseUrl(config, flags);
  const url = applyQuery(joinApi(base, apiPath), pairs(flags.query));
  let form;
  let json;
  if (flags.file) {
    const bytes = await readFile(flags.file);
    form = new FormData();
    form.set("file", new Blob([bytes]), path.basename(flags.file));
    for (const [key, value] of Object.entries(pairs(flags.field))) form.set(key, value);
  } else if (flags.json || flags.field) {
    json = { ...pairs(flags.field), ...(flags.json ? JSON.parse(flags.json) : {}) };
  }
  if (flags.verbose === "true") console.error(`${method} ${url.href}`);
  const result = await requestApi({
    method,
    url,
    token,
    authorizationPrefix: config.authorizationPrefix ?? "",
    json,
    form,
    expect: flags.output ? "bytes" : "json",
  });
  if (flags.output && result.bytes) {
    await writeFile(flags.output, result.bytes);
    console.log(JSON.stringify({ saved: path.resolve(flags.output), bytes: result.bytes.length, filename: fromHeader }));
    return 0;
  }
  printResult(result);
  return isApiFailure(result) ? 1 : 0;
}

export async function main(argv = process.argv.slice(2)) {
  const { positionals, flags } = parseArgs(argv);
  if (flags.help === "true" || positionals.length === 0 || positionals[0] === "help") {
    console.log(help());
    return 0;
  }
  const config = await loadConfig();
  const [group, action, extra] = positionals;
  if (group === "login") return login(flags, config);
  if (group === "logout") {
    const file = await saveConfig({ ...config, accessToken: undefined });
    console.log(`已清除 accessToken：${file}`);
    return 0;
  }
  if (group === "status") {
    console.log(
      JSON.stringify(
        {
          config: configPath(),
          username: config.username ?? null,
          network: config.network ?? "blue",
          baseUrl: resolveBaseUrl(config, flags),
          loggedIn: Boolean(config.accessToken || process.env.HIKLINK_TOKEN),
        },
        null,
        2,
      ),
    );
    return 0;
  }
  if (group === "api") {
    if (!action || !extra) throw new Error("用法: hiklink api <METHOD> <path>");
    return rawApi(flags, config, action.toUpperCase(), extra);
  }
  if (group === "im" && action === "send" && (flags.file || flags.location || flags.image)) {
    return sendFileMessage(flags, config);
  }
  if (group === "im" && action === "chat") return filterChats(flags, config);
  if (group === "im" && action === "history") return showChatHistory(flags, config);
  if (group === "meeting" && action === "list") return listMeetings(flags, config);
  const name = [group, action].filter(Boolean).join(" ");
  const command = COMMANDS.find((item) => item.name === name);
  if (!command) throw new Error(`未知命令 ${name}\n\n${help()}`);
  return runCommand(command, flags, config);
}
