import { MessageSquare } from "lucide-react";

export function Messages() {
  return (
    <section className="empty" aria-labelledby="messages-placeholder-title">
      <MessageSquare size={28} aria-hidden="true" />
      <h3 id="messages-placeholder-title">消息功能暂未开放</h3>
      <p>此页面仅作预留。</p>
    </section>
  );
}
