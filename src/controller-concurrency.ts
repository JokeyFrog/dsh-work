export const DEFAULT_CONTROLLER_CONCURRENCY = 1;
export const MAX_CONTROLLER_CONCURRENCY = 2;

export function controllerConcurrency(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1
    ? Math.min(value, MAX_CONTROLLER_CONCURRENCY)
    : DEFAULT_CONTROLLER_CONCURRENCY;
}
