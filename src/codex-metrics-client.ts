/** Supply native pills and context meter with durable native-Codex measurements. */
export function codexMetricsComponent(React: any, Native: any) {
  function WithMetrics(props: any) {
    const metrics = props.useProjection("amrCodexMetrics");
    const useProjection = (key: string, select?: (value: any) => any) => {
      const original = props.useProjection(key);
      let value = original;
      if (!metrics?.enabled) return select ? select(value) : value;
      if (key === "sessionStats") value = metrics.stats;
      else if (key === "tokenUsage") value = metrics.usage ? {
        uncachedInputTokens: metrics.usage.inputTokens, outputTokens: metrics.usage.outputTokens,
        cacheReadTokens: metrics.usage.cacheReadTokens, cacheWriteTokens: 0,
      } : undefined;
      else if (key === "contextPressure") value = metrics.context ?? undefined;
      else if (key === "contextBreakdown") value = undefined;
      return select ? select(value) : value;
    };
    const t = (key: string, ...args: any[]) => (metrics?.enabled && ["stats.dialog.title", "stats.dialog.usageTitle"].includes(key) ? "Codex CLI · " : "") + props.t(key, ...args);
    return React.createElement(Native, { ...props, useProjection, ...(props.t ? { t } : {}) });
  }
  return function CodexMetrics(props: any) {
    return React.createElement(typeof props.useProjection === "function" ? WithMetrics : Native, props);
  };
}
