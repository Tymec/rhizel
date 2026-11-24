import type { ApiError, ApiErrorCode } from "@rhizel/shared";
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
    const status = err.statusCode ?? 500;
    if (status >= 400 && status < 500) {
      // Fastify's own client errors: malformed JSON, wrong content type, body too large, …
      return reply.code(status).send(body(CODE_BY_STATUS[status] ?? "invalid_input", err.message));
    }
    req.log.error({ err }, "unhandled error");
    return reply.code(500).send(body("internal", "Internal server error"));
  });
}
