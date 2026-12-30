import type { AppError } from "@shared/contracts/models";

/** Human-readable message for any thrown value. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Plain-text report used by the error dialog textarea and copy action. */
export function formatErrorReport(error: AppError): string {
  const lines: string[] = [`[${error.code}] ${error.title}`, "", error.message];
  if (error.hint) lines.push("", `Hint: ${error.hint}`);
  if (error.context) lines.push("", "Context:", error.context);
  return lines.join("\n");
}
