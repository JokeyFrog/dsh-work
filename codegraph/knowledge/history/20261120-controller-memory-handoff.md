# 2026-11-20 主控私有记忆和跨终端交接

用户要求在多台终端恢复同一账号的工作记忆、已整理内容和进度，同一时间只允许一个主控。操作入口确定在 DSH Work。工作台基线 3f3ac2d，记忆中心基线 83e4d7b。分支交付，保留共享环境及当前安装版本。

11 月 20 日 17:35（上海）通过指定 SSH 入口只读核实 hserver1 为 Linux x86_64。记忆中心 Helm 修订 84，Core、Hub、Proxy 和 Publisher 均为 1/1，应用镜像标签为 0.1.0-20261113-19481d3-dsh。统一入口 32125 返回 HTTP 200，独立智能测试平台 32083 返回 302。文件节点登记表的只读聚合显示一台启用的主节点处于 ready，五分钟内有健康观测，未登记备节点。

实现与使用方式见[当前契约](../../../docs/controller-handoff.md)。本地以两个独立 Work 数据目录、两个主控实例、合成 OA 身份、真实 PostgreSQL 和文件节点核对正常接管、项目映射、记忆文件、消息进度与中途分段恢复。中心回归覆盖两个候选争抢、跨账号读取、旧租约和迟到上传。工作台浏览器在 1920×1080 通过启动、查看记忆、停止。共享服务、真实 OA 双设备和真实模型业务对话未做写入联调。

复现时，在记忆中心 MemoryPanel 目录配置隔离的 FILE_SERVICE_TEST_DATABASE_URL 后执行 `node --import tsx tests/controller-handoff-server.ts`。该进程输出本机临时地址并创建独立测试 schema。在工作台设置 HANDOFF_TEST_PANEL 为该地址，再运行 `node --import tsx --test tests/controller-handoff.test.ts`。浏览器使用相同地址及 FIXTURE_CONTROLLER=1 启动项目测试服务，运行 tests/work_surface_browser.py 的 --controller-handoff-only。停止测试服务后清理隔离数据。

工作台构建及类型检查通过。配置上述地址后，工作台全量 1,214 项中 1,213 项通过，1 项已安装 DSH 编解码器检查按环境跳过。联调通过正式工作台 HTTP 客户端读取身份和快照；另外模拟续租请求一直无响应，验证旧端在本地有效期结束后取消原生回合、拒绝新输入。浏览器通过启动、查看和停止操作。
