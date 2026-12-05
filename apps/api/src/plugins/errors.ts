import { AppError, type ErrorBody, type ErrorCode, UnsafeIntegerError } from "@crusherdesk/shared";
import type { FastifyError, FastifyInstance } from "fastify";
import fp from "fastify-plugin";
import { hasZodFastifySchemaValidationErrors } from "fastify-type-provider-zod";
import type { Logger } from "pino";
import { logEvent } from "../logger.ts";

const STATUS_CODE: Record<number, ErrorCode> = {
  401: "unauthorized",
  403: "forbidden",
  404: "not_found",
  429: "rate_limited",
};

function body(code: ErrorCode, details: Record<string, unknown> = {}): ErrorBody {
  return new AppError(code, details).toBody();
}

/**
 * Every error leaves the API as {code, message_key, details} (Tech Doc §15). Details hold
 * field paths and codes only; messages that might quote a value are never sent or logged.
 */
export const errorHandling = fp(
  async (app: FastifyInstance, opts: { log: Logger }) => {
    app.setNotFoundHandler(async (_req, reply) => reply.status(404).send(body("not_found")));

    app.setErrorHandler(async (error: FastifyError, req, reply) => {
      if (error instanceof AppError) {
        return reply.status(error.httpStatus).send(error.toBody());
      }
      // An amount or total past 2^53 is refused, never rounded (integer money, finding 13).
      if ((error as Error) instanceof UnsafeIntegerError) {
        return reply.status(400).send(body("validation", { keys: ["value_out_of_range"] }));
      }

      if (hasZodFastifySchemaValidationErrors(error)) {
        const fields = error.validation.map(
          (v) => `${error.validationContext ?? "request"}${v.instancePath || ""}`,
        );
        const keys = error.validation.map((v) => v.keyword);
        return reply.status(400).send(body("validation", { fields, keys }));
      }

      const status = error.statusCode ?? 500;
      if (status >= 400 && status < 500) {
        const code = STATUS_CODE[status] ?? "validation";
        return reply.status(status).send(body(code, error.code ? { reason: error.code } : {}));
      }

      logEvent(
        opts.log,
        "error",
        "infra.http.error",
        {
          route: req.routeOptions.url ?? "unmatched",
          status: 500,
          code: error.code ?? "unknown",
          error_class: error.name || "Error",
        },
        { trace_id: req.traceId, request_id: req.id },
      );
      return reply.status(500).send(body("internal"));
    });
  },
  { name: "error-handling", dependencies: ["request-context"] },
);
