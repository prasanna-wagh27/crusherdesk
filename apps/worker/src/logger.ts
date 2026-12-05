import { type DiagEventName, sanitizeDiagData } from "@crusherdesk/shared";
import pino, { type Logger } from "pino";

export function createLogger(level: string, appVersion: string): Logger {
  return pino({
    level,
    base: { src: "worker", app_version: appVersion },
    messageKey: "evt",
    timestamp: () => `,"received_at":"${new Date().toISOString()}"`,
    formatters: { level: (label) => ({ lvl: label }) },
  });
}

export function logEvent(
  logger: Logger,
  level: "error" | "warn" | "info" | "debug",
  evt: DiagEventName,
  data: Record<string, unknown> = {},
): void {
  const { data: clean, dropped } = sanitizeDiagData(evt, data);
  logger[level]({ data: clean }, evt);
  if (dropped.length > 0) logger.warn({ data: { evt, keys: dropped } }, "log.dropped_key");
}
