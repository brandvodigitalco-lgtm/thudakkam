import { randomUUID } from "node:crypto";

import multipart from "@fastify/multipart";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";

import { authenticate } from "./auth/authenticate.js";
import { AppError, notAuthenticated, ValidationError } from "./core/errors.js";
import { pickLanguage, translate, type Language } from "./core/i18n.js";
import { hit } from "./core/rateLimit.js";
import { clientIp } from "./core/request.js";
import { getSetting } from "./core/settings.js";
import { pool } from "./db/pool.js";

export const API_PREFIX = "/api/v1/";

/** Paths that keep working in maintenance mode (same list as the Django backend). */
const MAINTENANCE_ALLOWED = ["auth/", "admin/", "reference/", "cms/", "i18n/", "payments/webhooks/"].map((p) => API_PREFIX + p);

const API_CSP = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
const SAFE_REQUEST_ID = /^[A-Za-z0-9-]{8,64}$/;

export interface Result<T = unknown> {
  data?: T;
  message?: string;
  status?: number;
  meta?: Record<string, unknown>;
  /** Message parameters for `%(name)s` placeholders. */
  params?: Record<string, string | number>;
}

type Auth = "required" | "optional" | "none";

export interface RouteOptions {
  /** Extra per-scope limit (DRF ScopedRateThrottle), e.g. sign-in endpoints: 20 a minute. */
  scope?: "auth";
  /** No per-client throttle (signed provider webhooks, like Django's throttle_classes = []). */
  unthrottled?: boolean;
}

/** Requests per minute (same defaults as the Django backend's DRF throttles). */
const RATES = {
  anon: Number(process.env.THROTTLE_ANON_PER_MIN ?? 60),
  user: Number(process.env.THROTTLE_USER_PER_MIN ?? 240),
  auth: Number(process.env.THROTTLE_AUTH_PER_MIN ?? 20),
};

async function throttle(request: FastifyRequest, scope?: "auth"): Promise<void> {
  const ident = request.user ? `user:${request.user.id}` : `ip:${request.clientIp ?? "unknown"}`;
  const error = { message: "Request was throttled. Please try again later.", code: "rate_limited" };
  await hit(`throttle:${request.user ? "user" : "anon"}:${ident}`, request.user ? RATES.user : RATES.anon, 60, error);
  if (scope) await hit(`throttle:${scope}:${ident}`, RATES[scope], 60, error);
}
type Handler = (request: FastifyRequest, reply: FastifyReply) => Promise<Result | void>;

function errorBody(lang: Language, error: AppError) {
  let details: Record<string, unknown> = error.details;
  if (error instanceof ValidationError) {
    details = Object.fromEntries(Object.entries(error.fields).map(([field, messages]) => [field, messages.map((m) => translate(lang, m))]));
  }
  return { success: false, message: translate(lang, error.message, error.params), error: { code: error.code, details } };
}

export function buildApp(): FastifyInstance {
  const app = Fastify({
    logger: process.env.VITEST ? false : { level: process.env.LOG_LEVEL ?? "info", redact: ["req.headers.authorization", "req.headers.cookie"] },
    bodyLimit: 12 * 1024 * 1024,
    trustProxy: false, // the client IP is worked out from NUM_PROXIES instead
  });

  // Multipart only for photo and document uploads: one file, small form fields, size-capped.
  void app.register(multipart, { limits: { fileSize: 12 * 1024 * 1024, files: 1, fields: 10, parts: 11, fieldSize: 10_000 } });

  app.decorateRequest("lang", "en");
  app.decorateRequest("clientIp", null);
  app.decorateRequest("requestId", "");
  app.decorateRequest("user", null);

  app.addHook("onRequest", async (request, reply) => {
    request.lang = pickLanguage(request.headers["accept-language"]);
    request.clientIp = clientIp(request.raw.socket.remoteAddress, request.headers["x-forwarded-for"] as string | undefined);
    const incoming = String(request.headers["x-request-id"] ?? "");
    request.requestId = SAFE_REQUEST_ID.test(incoming) ? incoming : randomUUID().replace(/-/g, "");
    reply.header("X-Request-ID", request.requestId);
    reply.header("Content-Security-Policy", API_CSP);
    reply.header("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
    reply.header("Cross-Origin-Opener-Policy", "same-origin");
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("Referrer-Policy", "same-origin");
    reply.header("X-Frame-Options", "DENY");
    if (request.url.startsWith("/api/")) reply.header("Cache-Control", "no-store");
    if (process.env.NODE_ENV === "production") reply.header("Strict-Transport-Security", "max-age=31536000; includeSubDomains");

    const path = request.url.split("?")[0] ?? "";
    if (path.startsWith(API_PREFIX) && !MAINTENANCE_ALLOWED.some((p) => path.startsWith(p)) && (await getSetting("platform.maintenance_mode"))) {
      const custom = await getSetting(request.lang === "ml" ? "platform.maintenance_message_ml" : "platform.maintenance_message_en");
      const message = custom || translate(request.lang, "THUDAKKAM is undergoing maintenance. Please try again soon.");
      return reply.code(503).header("Retry-After", "600").send({ success: false, message, error: { code: "maintenance", details: {} } });
    }
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof AppError) {
      if (error.retryAfter) reply.header("Retry-After", String(error.retryAfter));
      return reply.code(error.status).send(errorBody(request.lang, error));
    }
    const status = (error as { statusCode?: number }).statusCode;
    if (status === 413) return reply.code(413).send(errorBody(request.lang, new AppError("The file is too large.", "file_too_large", 413)));
    if (status && status >= 400 && status < 500) {
      // Malformed JSON, unsupported media type and similar client errors.
      const code = status === 415 ? "unsupported_media_type" : "parse_error";
      return reply.code(status).send(errorBody(request.lang, new AppError("The request could not be completed.", code, status)));
    }
    request.log.error({ err: error }, "unhandled error");
    return reply.code(500).send(errorBody(request.lang, new AppError("Something went wrong. Please try again.", "server_error", 500)));
  });

  app.setNotFoundHandler((request, reply) => reply.code(404).send(errorBody(request.lang, new AppError("Not found.", "not_found", 404))));

  app.get("/healthz", async () => ({ status: "ok" }));
  app.get("/readyz", async (_request, reply) => {
    try {
      await pool.query("SELECT 1");
      return { status: "ok" };
    } catch {
      return reply.code(503).send({ status: "unavailable" });
    }
  });
  return app;
}

const registered = new WeakMap<FastifyInstance, Map<string, Set<string>>>();
const METHODS = ["GET", "POST", "PATCH", "PUT", "DELETE"] as const;

/**
 * Answer 405 `method_not_allowed` (as Django REST framework does) for known endpoints called with
 * a method they do not support. Call once, after every module has registered its routes.
 */
export function addMethodNotAllowed(app: FastifyInstance): void {
  for (const [url, methods] of registered.get(app) ?? []) {
    const missing = METHODS.filter((method) => !methods.has(method));
    if (!missing.length) continue;
    app.route({
      method: missing,
      url,
      handler: async (request, reply) =>
        reply.code(405).send(errorBody(request.lang, new AppError('Method "%(method)s" not allowed.', "method_not_allowed", 405, undefined, { method: request.method }))),
    });
  }
}

/** Register an /api/v1/ endpoint that answers in the standard envelope. */
export function route(
  app: FastifyInstance,
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
  path: string,
  auth: Auth,
  handler: Handler,
  options: RouteOptions = {},
): void {
  if (!registered.has(app)) registered.set(app, new Map());
  const paths = registered.get(app)!;
  if (!paths.has(API_PREFIX + path)) paths.set(API_PREFIX + path, new Set());
  paths.get(API_PREFIX + path)!.add(method);
  app.route({
    method,
    url: API_PREFIX + path,
    handler: async (request, reply) => {
      if (auth !== "none") {
        request.user = await authenticate(request);
        if (auth === "required" && !request.user) throw notAuthenticated();
      }
      if (!options.unthrottled) await throttle(request, options.scope);
      const result = await handler(request, reply);
      if (reply.sent) return reply;
      const body: Record<string, unknown> = {
        success: true,
        message: result?.message ? translate(request.lang, result.message, result.params) : "",
        data: result?.data ?? null,
      };
      if (result?.meta) body.meta = result.meta;
      return reply.code(result?.status ?? 200).send(body);
    },
  });
}
