import type { ApiError, ApiErrorCode } from "@rhizel/shared";
import { DrizzleQueryError } from "drizzle-orm";
import type { FastifyError, FastifyInstance } from "fastify";
import { hasZodFastifySchemaValidationErrors } from "fastify-type-provider-zod";
import { ZodError } from "zod";

/** Throw from a handler to send a typed API error. */
export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: ApiErrorCode,
    message: string,
    readonly issues?: unknown,
  ) {
    super(message);
  }
}

/** A 400 with the app's own message, e.g. a rule the schema can't check alone. */
export const invalid = (message: string, issues?: unknown) => new HttpError(400, "invalid_input", message, issues);

export class NotFoundError extends HttpError {
  constructor(message = "Not found") {
    super(404, "not_found", message);
  }
}

export class ConflictError extends HttpError {
  constructor(message: string) {
    super(409, "conflict", message);
  }
}

/** True when a query failed on this unique index (Postgres 23505), e.g. two requests racing past a pre-check. */
export function isUniqueViolation(err: unknown, constraint: string): boolean {
  const pg = (err instanceof DrizzleQueryError ? err.cause : err) as { code?: string; constraint_name?: string };
  return pg?.code === "23505" && pg.constraint_name === constraint;
}

/** True when a query failed because a row it points at is gone (Postgres 23503), e.g. deleted by a racing request. */
/** What a 23503 tells the grower: what it points at was removed by a request racing this one (a plant put back in its batch). */
export const GONE_MESSAGE = "What this was for has just been removed. Reload and try again.";

export function isForeignKeyViolation(err: unknown): boolean {
  const pg = (err instanceof DrizzleQueryError ? err.cause : err) as { code?: string };
  return pg?.code === "23503";
}

/** True when Postgres refused a string it can't store: a NUL in text (22021) or a lone surrogate in jsonb (22P05). */
export function isUnstorableText(err: unknown): boolean {
  const pg = (err instanceof DrizzleQueryError ? err.cause : err) as { code?: string } | undefined;
  return pg?.code === "22P05" || pg?.code === "22021";
}

/**
 * A Drizzle query error carries the query's parameters (in `params`, its message and its stack): new key hashes,
 * notes, anything the grower typed. Log the query and the database's own error, never the values.
 */
function loggable(err: unknown): unknown {
  if (!(err instanceof DrizzleQueryError)) return err;
  const pg = err.cause as { message?: string; code?: string; constraint_name?: string } | undefined;
  const safe = Object.assign(new Error(`Failed query: ${err.query}`), {
    ...(pg && { db: { message: pg.message, code: pg.code, constraint: pg.constraint_name } }),
  });
  safe.name = "DrizzleQueryError";
  const frames = (err.stack ?? "").split("\n").filter((l) => /^\s+at /.test(l));
  safe.stack = [`${safe.name}: ${safe.message}`, ...frames].join("\n");
  return safe;
}

const body = (code: ApiErrorCode, message: string, issues?: unknown): ApiError => ({
  error: issues === undefined ? { code, message } : { code, message, issues },
});

const CODE_BY_STATUS: Record<number, ApiErrorCode> = {
  400: "invalid_input",
  401: "unauthorized",
  403: "forbidden",
  404: "not_found",
  409: "conflict",
  429: "rate_limited",
};

export function registerErrorHandling(app: FastifyInstance): void {
  app.setNotFoundHandler((req, reply) => {
    reply.code(404).send(body("not_found", `No route for ${req.method} ${req.url.split("?")[0]}`));
  });

  app.setErrorHandler((err: FastifyError, req, reply) => {
    if (err instanceof HttpError) {
      return reply.code(err.statusCode).send(body(err.code, err.message, err.issues));
    }
    if (hasZodFastifySchemaValidationErrors(err)) {
      return reply.code(400).send(body("invalid_input", "Invalid input", err.validation));
    }
    if (err instanceof ZodError) {
      return reply.code(400).send(body("invalid_input", "Invalid input", err.issues));
    }
    if (isForeignKeyViolation(err)) {
      return reply.code(409).send(body("conflict", GONE_MESSAGE));
    }
    const status = err.statusCode ?? 500;
    if (status >= 400 && status < 500) {
      // Fastify's own client errors: malformed JSON, wrong content type, body too large, …
      return reply.code(status).send(body(CODE_BY_STATUS[status] ?? "invalid_input", err.message));
    }
    req.log.error({ err: loggable(err) }, "unhandled error");
    return reply.code(500).send(body("internal", "Internal server error"));
  });
}
