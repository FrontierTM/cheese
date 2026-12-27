import type { ActionResult } from "@shared/contracts/models";

export function ok<T>(data: T): ActionResult<T> {
  return { ok: true, data };
}

export function fail<T>(
  code: string,
  title: string,
  message: string,
  hint?: string,
  context?: string,
): ActionResult<T> {
  return { ok: false, error: { code, title, message, hint, context } };
}
