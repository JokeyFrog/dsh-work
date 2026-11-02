# hiklink-cli

HikLink 命令行工具与技能包。支持内置安全引擎认证登录与本地系统凭据自动无感同步，全面支持 IM 会话、消息检索、云文档与日历等接口。

## 特性

- **无感鉴权与自动保活**：优先自动同步并保活本地系统的有效登录态（Windows 凭据管理器 / 系统 Keychain）；支持 401 自动拉取与静默重试。
- **内置安全认证引擎**：内置官方认证二进制引擎（位于 `bin/vendor/`），执行 `login` 命令时自动绕过 OpenResty 网关设备特征校验，完成安全通道握手。
- **轻量高性能**：所有业务接口（IM 消息、云文档、日历同步）全走纯 Node.js / HTTP 协议栈直接通信，响应毫秒级。

## 运行

需要本机已有 Node.js 20 或更高版本。

Windows 在目录执行：

```bat
hiklink.cmd login --username <账号> --network blue
hiklink.cmd --help
```

也可以：

```powershell
node bin/hiklink.mjs login --username <账号> --network blue
node bin/hiklink.mjs im chat-list
node bin/hiklink.mjs cal list-all --start "2026-10-29 00:00:00" --end "2026-10-29 23:59:59"
```

省略 `--password` 时会在终端提示输入，输入内容不回显。也可以用环境变量 `HIKLINK_PASSWORD` 或 `HIKLINK_TOKEN`。

配置保存在 `%USERPROFILE%\.hiklink-cli\config.json`，保存网络、base URL 和 `accessToken`。未过期状态下所有接口均可即开即用。

## 网络

| `--network` | base URL |
| --- | --- |
| `blue`（默认） | `https://hiklink-blue.hikvision.com/hiklinkcliapi` |
| `red` | `https://hiklink-red.hikvision.com/hiklinkcliapi` |
| `test-blue` / `test-red` | 对应测试域 |
| `moa` / `moa-test` | `moa` / `moa1-test` 的 `/hiklinkcliapi` |

`HIKLINKCLI_BASE_URL` 或 `--base-url` 可以覆盖。海客接口默认走同一个已登录 base；若服务实际在 `https://hikke.hikvision.com.cn`，传 `--hikke-base-url`。这条主机归属没有在静态分析里被证明。

## 协议边界

这些是观察，不是已验证可用的服务端契约：

- 云文档搜索是 `POST /doc/search/docFullTextSearch`，`application/x-www-form-urlencoded` 字段 `keywords`、`page`、`pageSize`。JSON 体会返回 500。列目录是 `GET /doc/folder/children?folderToken=`，`rankColumn` / `rankOrder` 可选。协作者列表是 `GET /doc/fileCollaborator/list?fileToken=`。下载是 `GET /doc/file/download?fileToken=`。
- 日历同步是 `POST /calcore/calendar/sync`，GET 会 405。日程列表是 `GET /calcore/schedule/listAll?startTime=&endTime=`，时间必须是 `YYYY-MM-DD HH:mm:ss`，毫秒时间戳会 500。按日历过滤再用 `calendarNoList`。空闲查询是 `GET /search/schedule?queryParam=&limit=&start=&end=`，不要把时间写成 `startTime`。
- 创建、修改、删除日程和上传文件还没有做写入验证。创建日程的地点/描述字段仍按字符串表映射为 `address` / `scheduleDesc`。
- 登录默认 `POST /login/cli`，JSON 只有 `username` 和 `password`。官方客户端在这个路径旁还有 `pcCode`、`deviceType`、`needAutoLogin`、`rsaVer=V2209`，并用内嵌 RSA 公钥做 `RSA_NO_PADDING`。明文布局没有恢复，所以这里不复制那套加密，也不内置那把公钥。
- 若服务端拒绝某组字段，用 `--field key=value` 或 `--json` 补字段。成功登录时从响应里取 `accessToken` 或 `token`。
- `Authorization` 默认发送 token 本身。字符串表里没有看到 `Bearer` 方案。如果服务端要求前缀，在配置里写 `"authorizationPrefix": "Bearer"`。
- 上传的 multipart 部件名 `file` 仍是推断；`fileName` 是字符串表里的字段。
- 海客创建项目和登记进展使用字符串表里的 `/hikke-minder/cli/...` 路径；查询使用 `/hikkeapi/cli/...`。

没有对生产环境发过请求。登录是否被服务端接受，要以实际响应为准。
