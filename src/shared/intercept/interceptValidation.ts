import { hasControlCharacters, isRecord } from "@shared/validation/guards";
import { z } from "zod";
import {
  createDefaultInterceptConfig,
  createDefaultInterceptRule,
  createEmptyInterceptSnapshot,
  INTERCEPT_DIRECTIONS,
  INTERCEPT_STATES,
  type InterceptConfig,
  type InterceptRule,
  type InterceptRuleInput,
  type InterceptSnapshot,
  MAX_INTERCEPT_DESCRIPTION_LENGTH,
  MAX_INTERCEPT_NAME_LENGTH,
  MAX_INTERCEPT_PATTERN_LENGTH,
  MAX_INTERCEPT_PATTERNS,
  MAX_INTERCEPT_RULES,
} from "./interceptTypes";

export type InterceptInputReadResult<T> = { ok: true; value: T } | { ok: false; error: string };

const DELIMITER = /[\n,]+/;
const RULE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const PROTOCOL_STATES = ["handshaking", "status", "login", "configuration", "play"] as const;

/** Split comma/newline-separated globs, trim blanks, and dedupe case-insensitively. */
export function splitInterceptPatterns(entries: readonly string[]): string[] {
  const patterns: string[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    for (const part of entry.split(DELIMITER)) {
      const pattern = part.trim();
      if (!pattern) continue;
      const key = pattern.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      patterns.push(pattern);
    }
  }
  return patterns;
}

const ruleNameSchema = z
  .string({ message: "Rule name is required." })
  .transform((value) => value.trim().replace(/\s+/g, " "))
  .pipe(
    z
      .string()
      .min(1, "Rule name is required.")
      .max(
        MAX_INTERCEPT_NAME_LENGTH,
        `Rule name must be at most ${MAX_INTERCEPT_NAME_LENGTH} characters.`,
      )
      .refine(
        (value) => !hasControlCharacters(value),
        "Rule name cannot contain control characters.",
      ),
  );

const ruleDescriptionSchema = z.preprocess(
  (value) => (value === undefined ? "" : value),
  z
    .string({ message: "Rule description must be text." })
    .transform((value) => value.trim())
    .pipe(
      z
        .string()
        .max(
          MAX_INTERCEPT_DESCRIPTION_LENGTH,
          `Rule description must be at most ${MAX_INTERCEPT_DESCRIPTION_LENGTH} characters.`,
        )
        .refine(
          (value) => !hasControlCharacters(value),
          "Rule description cannot contain control characters.",
        ),
    ),
);

const rulePatternsSchema = z
  .unknown()
  .transform((value, ctx) => {
    const entries = typeof value === "string" ? [value] : value;
    if (
      !Array.isArray(entries) ||
      !entries.every((entry): entry is string => typeof entry === "string")
    ) {
      ctx.addIssue({ code: "custom", message: "Packet patterns must be a list of globs." });
      return z.NEVER;
    }
    return splitInterceptPatterns(entries);
  })
  .pipe(
    z
      .array(
        z
          .string()
          .max(
            MAX_INTERCEPT_PATTERN_LENGTH,
            `Packet patterns must be at most ${MAX_INTERCEPT_PATTERN_LENGTH} characters.`,
          )
          .refine(
            (pattern) => !hasControlCharacters(pattern),
            "Packet patterns cannot contain control characters.",
          ),
      )
      .min(1, "Add at least one packet pattern, or use * to match every packet.")
      .max(
        MAX_INTERCEPT_PATTERNS,
        `Use at most ${MAX_INTERCEPT_PATTERNS} packet patterns per rule.`,
      ),
  );

const interceptRuleInputSchema = z.object({
  name: ruleNameSchema,
  description: ruleDescriptionSchema,
  enabled: z.boolean({ message: "Rule enabled state must be true or false." }),
  direction: z.enum(INTERCEPT_DIRECTIONS, {
    message: "Direction must be both, incoming, or outgoing.",
  }),
  state: z.enum(INTERCEPT_STATES, {
    message: "State must be any or a valid protocol state.",
  }),
  patterns: rulePatternsSchema,
});

const optionalTimestampSchema = z.preprocess(
  (value) => (typeof value === "number" && Number.isFinite(value) ? value : 0),
  z.number(),
);

const interceptRuleRecordSchema = interceptRuleInputSchema.extend({
  id: z.string().regex(RULE_ID_PATTERN),
  createdAt: optionalTimestampSchema,
  updatedAt: optionalTimestampSchema,
});

const interceptQueueItemSchema = z.object({
  id: z.string().min(1),
  status: z.enum(["paused", "queued"]).catch("queued"),
  version: z.string().catch(""),
  state: z.enum(PROTOCOL_STATES),
  direction: z.enum(["incoming", "outgoing"]),
  packetId: z.number().catch(0),
  name: z.string(),
  length: z.number().catch(0),
  timestamp: z.number().catch(0),
});

const firstIssueMessage = (error: z.ZodError): string =>
  error.issues[0]?.message ?? "Invalid intercept setting.";

/** Validate and normalize one untrusted pause-rule payload. */
export function readInterceptRuleInput(
  value: unknown,
): InterceptInputReadResult<InterceptRuleInput> {
  if (!isRecord(value)) return { ok: false, error: "Rule must be an object." };
  const parsed = interceptRuleInputSchema.safeParse(value);
  if (!parsed.success) return { ok: false, error: firstIssueMessage(parsed.error) };
  return { ok: true, value: parsed.data };
}

/** Validate one persisted rule record; returns null when malformed. */
export function readInterceptRuleRecord(value: unknown): InterceptRule | null {
  if (!isRecord(value)) return null;
  const parsed = interceptRuleRecordSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** Load persisted intercept settings defensively; malformed rules are skipped. */
export function sanitizeInterceptConfig(value: unknown): InterceptConfig {
  if (!isRecord(value)) return createDefaultInterceptConfig();

  let rules = [createDefaultInterceptRule()];
  if (Array.isArray(value.rules)) {
    rules = [];
    const seenIds = new Set<string>();
    for (const entry of value.rules) {
      const rule = readInterceptRuleRecord(entry);
      if (!rule || seenIds.has(rule.id)) continue;
      seenIds.add(rule.id);
      rules.push(rule);
      if (rules.length >= MAX_INTERCEPT_RULES) break;
    }
  }

  return {
    enabled: value.enabled === true,
    rules,
  };
}

/** Normalize a bootstrap or pushed intercept snapshot from another process. */
export function sanitizeInterceptSnapshot(value: unknown): InterceptSnapshot {
  if (!isRecord(value)) return createEmptyInterceptSnapshot();
  const queue = Array.isArray(value.queue)
    ? value.queue
        .map((entry) => interceptQueueItemSchema.safeParse(entry))
        .filter((result) => result.success)
        .map((result) => result.data)
    : [];
  const pausedId =
    typeof value.pausedId === "string" &&
    queue.some((item) => item.id === value.pausedId && item.status === "paused")
      ? value.pausedId
      : null;
  return { config: sanitizeInterceptConfig(value.config), queue, pausedId };
}
