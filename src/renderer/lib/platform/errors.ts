import type { AppError } from "@shared/contracts/models";

/** Plain-text report used by the error dialog textarea and copy action. */
export function formatErrorReport(error: AppError): string {
  const lines: string[] = [`[${error.code}] ${error.title}`, "", error.message];
  if (error.hint) lines.push("", `Hint: ${error.hint}`);
  if (error.context) lines.push("", "Context:", error.context);
  return lines.join("\n");
}
