import { useState } from "react";
import { ClipboardCopy, ListPlus, SquareTerminal } from "lucide-react";
import { api } from "./ui.js";
import { Modal } from "./modal.js";

const taskModes = {
  investigate: "只读调查与方案",
  test: "本地复测与验证",
  change: "修改工程并验证",
};
export interface GameBrief {
  action?: keyof typeof taskModes;
  projectId: string;
  gamePath: string;
  title: string;
  detail: string;
  acceptance: string[];
}

// The parent owns the DSH session. A private response port keeps the prompt
// and the result scoped to this action, even with several workbench frames.
function openDraft(projectId: string, gamePath: string, prompt: string) {
  return new Promise<void>((resolve, reject) => {
    const { port1, port2 } = new MessageChannel();
    const timeout = setTimeout(() => {
      port1.close();
      reject(Error("未收到 DSH 回执，请检查新会话列表或复制任务。"));
    }, 30_000);
    port1.onmessage = ({data}) => {
      clearTimeout(timeout);
      port1.close();
      if (data?.ok) resolve();
      else reject(Error(data?.error || "打开草稿失败。"));
    };
    window.parent.postMessage({type: "amr-test-work/game-draft", projectId, gamePath, prompt}, location.origin, [port2]);
  });
}

export function GameBriefModal({ brief, onClose, onTodos }: {
  brief: GameBrief;
  onClose: () => void;
  onTodos: () => void;
}) {
  const {projectId, gamePath} = brief;
  const [action, setAction] = useState(brief.action ?? "investigate");
  const [title, changeTitle] = useState(brief.title.slice(0, 120));
  const [detail, changeDetail] = useState(brief.detail);
  const [criteria, changeCriteria] = useState(brief.acceptance.join("\n"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const acceptance = criteria.split("\n").map(line => line.trim()).filter(Boolean);
  const embedded = window.parent !== window && new URLSearchParams(location.search).get("embedded") === "1";
  const submit = async (target: "copy" | "codex" | "todos") => {
    if (busy) return;
    setStatus(""); setError("");
    if (title.trim().length < 2 || detail.trim().length < 2 || detail.length > 4000 ||
        !acceptance.length || acceptance.length > 12 || acceptance.some(line => line.length > 500)) {
      setError("标题和目标至少各写 2 个字，目标最多 4000 字。验收条件填 1 至 12 行，每行最多 500 字。");
      return;
    }
    const prompt = [title.trim(), taskModes[action], "游戏工程 " + JSON.stringify(gamePath), detail.trim(),
      "验收条件", ...acceptance.map((a, i) => (i + 1) + ". " + a),
      "只处理该工程。发布、提审、上传、付费和修改凭据都需另行确认。"].join("\n");
    setBusy(true);
    try {
      if (target === "copy") {
        await navigator.clipboard.writeText(prompt);
        setStatus("已复制任务和验收条件。");
      } else if (target === "codex") {
        await openDraft(projectId, gamePath, prompt);
        onClose();
      } else {
        const result = await api<{created: boolean}>("game-studio/create-todo", {
          projectId, gamePath, action, title: title.trim(), detail: detail.trim(), acceptance,
        });
        if (result.created) onTodos();
        else setError("该工程已有同名待办，原内容已保留。请修改标题或查看待办。");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "操作未完成，请重试。");
    } finally { setBusy(false); }
  };
  return <Modal title="拟定开发任务" onClose={onClose}>
    <section className="modal-body brief-editor">
      <p>工程 <code>{gamePath}</code> · 对话草稿需手动发送，待办默认暂停自动推进。</p>
      <label>任务范围<select value={action} onChange={e=>setAction(e.target.value as keyof typeof taskModes)}>
        {Object.entries(taskModes).map(([key,label])=><option key={key} value={key}>{label}</option>)}
      </select></label>
      <label>任务标题<input maxLength={120} value={title} onChange={e=>changeTitle(e.target.value)} /></label>
      <label>目标与依据<textarea rows={6} maxLength={4000} value={detail} onChange={e=>changeDetail(e.target.value)} /></label>
      <label>验收条件（每行一条）<textarea rows={4} value={criteria} onChange={e=>changeCriteria(e.target.value)} /></label>
      {error && <p role="alert">{error}</p>}
      {status && <p role="status">{status}</p>}
      <div className="studio-buttons">
        <button disabled={busy} onClick={()=>void submit("copy")}><ClipboardCopy size={15}/>复制任务</button>
        <button disabled={busy} className={embedded ? "" : "primary"} onClick={()=>void submit("todos")}><ListPlus size={15}/>确认加入开发待办</button>
        {embedded && <button disabled={busy} className="primary" onClick={()=>void submit("codex")}><SquareTerminal size={15}/>打开 Codex 草稿</button>}
      </div>
    </section>
  </Modal>;
}
