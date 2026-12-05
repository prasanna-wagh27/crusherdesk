import { type DiagEventName, LOG_DENY_KEYS, sanitizeDiagData } from "@crusherdesk/shared";
import pino, { type Logger } from "pino";

/**
 * pino disk logs follow the same technical-only rule as diag_logs (Tech Doc §22, §26.2):
 * every line is a catalogue event with allow-listed data. Write through logEvent, never
 * logger.info(object) with record values.
 */
export function createLogger(
  opts: { level: string; service: string; appVersion: string; pretty?: boolean },
  destination?: pino.DestinationStream,
): Logger {
  const options: pino.LoggerOptions = {
    level: opts.level,
    base: { src: opts.service, app_version: opts.appVersion },
    messageKey: "evt",
    timestamp: () => `,"received_at":"${new Date().toISOString()}"`,
    formatters: { level: (label) => ({ lvl: label }) },
    // Second guard behind the allow-list: credential-shaped keys anywhere near a request.
    redact: {
      paths: LOG_DENY_KEYS.flatMap((k) => [
        `req.headers["${k}"]`,
        `req.body["${k}"]`,
        `headers["${k}"]`,
        `body["${k}"]`,
      ]),
      censor: "[redacted]",
    },
    ...(opts.pretty ? { transport: { target: "pino-pretty", options: { messageKey: "evt" } } } : {}),
  };
  return destination ? pino(options, destination) : pino(options);
}

export interface LogContext {
  trace_id?: string;
  request_id?: string;
  account_id?: string;
  plant_id?: string;
  user_id?: string;
  device_id?: string;
  op_id?: string;
}

type Level = "error" | "warn" | "info" | "debug";

export function logEvent(
  logger: Logger,
  level: Level,
  evt: DiagEventName,
  data: Record<string, unknown> = {},
  ctx: LogContext = {},
): void {
  const { data: clean, dropped } = sanitizeDiagData(evt, data);
  logger[level]({ ...ctx, data: clean }, evt);
  if (dropped.length > 0) {
    logger.warn({ ...ctx, data: { evt, keys: dropped } }, "log.dropped_key");
  }
}
