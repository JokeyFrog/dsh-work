// The payload keeps the original message identity for outbox retries and history cursors.
export const controllerRecordType = "plugin:amr-test-work/controller-record";

export function controllerRecordMessage(event: any) {
  if (event.type !== controllerRecordType || event.ignorable !== true) return;
  const message = event.data;
  if (message?.role === "user" && message.source?.kind === "user" &&
      typeof message.id === "string" && message.id.startsWith("amr-record:") &&
      message.source.rpcId === message.id && Array.isArray(message.content) &&
      message.content.length === 1 && message.content[0]?.type === "text" &&
      typeof message.content[0].text === "string") return message;
}

// The workbench's display and archive readers share the legacy message projection.
// This adapter never writes a user message to the native model surface.
export function controllerDisplayEvent(event: any) {
  return controllerRecordMessage(event) ? { ...event, type: "user/message", surfaceOp: "append" } : event;
}

export function installControllerRecordChat(registry: any) {
  registry.register({
    kind: "amr-controller-record", target: "chat",
    match: { [controllerRecordType]: (event: any) =>
      controllerRecordMessage(event) ? { id: String(event.seq), role: "start", exclusive: true } : null },
    start: (_context: any, { event }: any) => ({
      kind: "user", messageId: event.data.id, seq: event.seq, time: event.time,
      content: event.data.content, source: event.data.source,
    }),
    update: (context: any) => context.state,
    buildViewNode: (context: any) => ({
      key: context.key, id: context.id, target: "chat", kind: "user", data: context.state,
      anchorSeq: context.state.seq, location: context.start.location, visibility: "visible", groupTree: "input",
    }),
  });
}
