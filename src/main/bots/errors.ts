export class BotError extends Error {
  constructor(
    readonly code: string,
    readonly title: string,
    message: string,
    readonly hint?: string,
    readonly context?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "BotError";
  }
}
