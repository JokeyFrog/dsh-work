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
    const t = (key: string, ...args: any[]) => {
      const title = props.t(key, ...args);
      if (!metrics?.enabled) return title;
      if (key === "stats.dialog.usageTitle") {
        const u = metrics.usage, input = u && u.inputTokens + u.cacheReadTokens;
        return "Codex CLI · " + title + (input ? " · 缓存读取 " + Math.round(100 * u.cacheReadTokens / input) + "%" : "");
      }
      if (key !== "stats.dialog.title") return title;
      const timing = metrics.timing;
      const ms = (n: number) => (n / 1000).toFixed(1) + " 秒";
      return ["Codex CLI", title, timing?.firstTextMs != null && "首段文字 " + ms(timing.firstTextMs),
        timing?.firstToolMs != null && "首次工具 " + ms(timing.firstToolMs),
        timing?.finalAnswerMs != null && "最终答复 " + ms(timing.finalAnswerMs)].filter(Boolean).join(" · ");
    };
    return React.createElement(Native, { ...props, useProjection, ...(props.t ? { t } : {}) });
  }
  return function CodexMetrics(props: any) {
    return React.createElement(typeof props.useProjection === "function" ? WithMetrics : Native, props);
  };
}
