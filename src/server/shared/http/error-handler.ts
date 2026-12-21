import type { ErrorRequestHandler } from "express";
import { HttpError, InternalError } from "../errors/index.js";

/**
 * Turn a typed `HttpError` into its status and the `{ error: code, ...details }` body.
 *
 * @remarks The body keeps `error` as the first key and as the code string, because the web
 * client reads `body.error` as a string. A board error puts its UI copy there and its variant in
 * `code`. The second assignment stops a `details` field named `error` from replacing the code
 * without moving the key.
 */
export const httpErrorHandler: ErrorRequestHandler = (err, _req, res, next) => {
  if (!(err instanceof HttpError) || res.headersSent) {
    next(err);
    return;
  }
  const body: Record<string, unknown> = { error: err.code, ...err.details };
  body.error = err.code;
  res.status(err.status).json(body);
};

/**
 * The first line of an error message.
 *
 * @remarks Never carries request text.
 */
export function firstLine(err: unknown): string {
  return err instanceof Error ? err.message.split("\n")[0] : "unknown error";
}

export async function orFail<T>(
  code: string,
  run: () => Promise<T> | T,
  label?: string,
): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof HttpError) throw err;
    if (label !== undefined) console.warn(label, firstLine(err));
    throw new InternalError(code);
  }
}
