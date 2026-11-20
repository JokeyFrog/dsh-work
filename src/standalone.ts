import { ControllerHandoff } from "./controller-handoff.js";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { Store } from "./store.js";
import { Hiklink } from "./hiklink.js";
import { Cloud } from "./cloud.js";
import { standaloneHost } from "./dsh.js";
import { Workbench } from "./workbench.js";
import { createHandler } from "./http.js";
const packageRoot = resolve(import.meta.dirname, "..");
const root = resolve(
  process.env.AMR_TEST_WORK_DATA_DIR ?? ".runtime/standalone",
);
const workbench = new Workbench(
  new Store(root),
  new Hiklink(resolve(root, "hiklink"), packageRoot),
  standaloneHost,
  new Cloud(root),
  packageRoot,
);
workbench.handoff = new ControllerHandoff(workbench);
await workbench.init();
workbench.handoff.observe();
const server = createServer(createHandler(workbench, packageRoot));
server.listen(Number(process.env.PORT ?? 4317), "127.0.0.1", () =>
  console.log(
    "amr-test-work: http://127.0.0.1:" +
      String(process.env.PORT ?? 4317) +
      "/amr-test-work/",
  ),
);
process.on("SIGTERM", () => {
  workbench.stop();
  server.close();
});
