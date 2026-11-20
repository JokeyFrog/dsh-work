import type { ControllerCheckpoint } from "../../src/controller-checkpoint.js";

export function controllerBrowserMemory(): ControllerCheckpoint {
  return {
    version: 1, owner: "fixture", since: 0, readImages: {}, completedInputs: [], styleProcessed: [],
    preferences: "## 汇报习惯\n\n- 先记录测试结论。\n- 单列待确认的问题。",
    memories: Array.from({ length: 11 }, (_, i) => ({ fact: "回归习惯 " + (i + 1), messageIds: [] })),
    projects: Array.from({ length: 8 }, (_, i) => ({
      id: String(i), key: JSON.stringify(["local", String(i)]), name: "设备回归项目 " + (i + 1),
      memory: "## 验证范围\n\n- 断线重连\n- 日志归档",
    })),
    rounds: Array.from({ length: 11038 }, (_, i) => ({
      sourceId: "row-" + i, time: Date.UTC(2026, 9, 1) + i * 60000, chatId: "test", todoIds: [],
      summary: "设备回归记录 " + i + (i === 17 ? " · 边界样本" : "") + "\n\n" + "核对了设备状态和恢复日志。".repeat(18),
    })),
    triaged: Array.from({ length: 3094 }, (_, i) => String(i)),
    partial: { offset: 3, total: 8, summary: "", entries: [], updatedAt: 0 },
  };
}
