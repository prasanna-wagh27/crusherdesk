import { newId } from "@crusherdesk/shared";
import type { FastifyInstance } from "fastify";
import fp from "fastify-plugin";
import type { Logger } from "pino";
import { logEvent } from "../logger.ts";

declare module "fastify" {
  interface FastifyRequest {
    /** One id per user action, from the device's x-trace-id header (Tech Doc §26.3). */
    traceId: string;
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const requestContext = fp(
  async (app: FastifyInstance, opts: { log: Logger }) => {
    app.decorateRequest("traceId", "");

    app.addHook("onRequest", async (req, reply) => {
      const header = req.headers["x-trace-id"];
      req.traceId = typeof header === "string" && UUID_RE.test(header) ? header : newId();
      reply.header("x-trace-id", req.traceId);
      reply.header("x-request-id", req.id);
    });

    // One line per request with the route pattern, never the raw URL (query strings can
    // carry challan or vehicle numbers).
    app.addHook("onResponse", async (req, reply) => {
      logEvent(
        opts.log,
        "info",
        "infra.http.request",
        {
          method: req.method,
          route: req.routeOptions.url ?? "unmatched",
          status: reply.statusCode,
          dur_ms: Math.round(reply.elapsedTime),
        },
        { trace_id: req.traceId, request_id: req.id },
      );
    });
  },
  { name: "request-context" },
);
