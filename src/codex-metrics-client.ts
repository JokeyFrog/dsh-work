/** Supply native pills and context meter with durable native-Codex measurements. */
export function codexMetricsComponent(React: any, Native: any) {
  function WithMetrics(props: any) {
    const metrics = props.useProjection("amrCodexMetrics");
    const useProjection = (key: string) => {
      const original = props.useProjection(key);
      if (!metrics?.enabled) return original;
      if (key === "sessionStats") return metrics.stats;
      if (key === "tokenUsage") return metrics.usage ? {
        uncachedInputTokens: metrics.usage.inputTokens, outputTokens: metrics.usage.outputTokens,
        cacheReadTokens: metrics.usage.cacheReadTokens, cacheWriteTokens: 0,
      } : undefined;
      if (key === "contextPressure") return metrics.context ?? undefined;
      if (key === "contextBreakdown") return undefined;
      return original;
    };
    const t = (key: string, ...args: any[]) => (metrics?.enabled && ["stats.dialog.title", "stats.dialog.usageTitle"].includes(key) ? "Codex CLI · " : "") + props.t(key, ...args);
    return React.createElement(Native, { ...props, useProjection, ...(props.t ? { t } : {}) });
  }
  return function CodexMetrics(props: any) {
    return React.createElement(typeof props.useProjection === "function" ? WithMetrics : Native, props);
  };
}
