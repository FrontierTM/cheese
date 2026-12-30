import type { McpServer } from "@modelcontextprotocol/server";
import {
  INTERCEPT_DIRECTIONS,
  INTERCEPT_STATES,
  type InterceptRuleInput,
  type InterceptSnapshot,
} from "@shared/intercept";
import { z } from "zod";
import type { AppService } from "@/main/app/AppService";
import {
  CheeseToolError,
  DESTRUCTIVE_ANNOTATIONS,
  READ_ONLY_ANNOTATIONS,
  registerJsonTool,
  unwrap,
  WRITE_ANNOTATIONS,
} from "./toolUtils";

const patternsSchema = z
  .union([z.array(z.string()), z.string()])
  .describe(
    'Case-insensitive packet-name globs (`*` matches any run, `?` one character), such as ["*chat*", "chat_command"]. A single comma/newline-separated string is also accepted.',
  );

const ruleInputSchema = z.object({
  name: z.string().describe("Pause rule name (up to 64 characters)."),
  description: z
    .string()
    .optional()
    .describe("Short description (up to 240 characters). New rules default to empty."),
  enabled: z
    .boolean()
    .optional()
    .describe(
      "Whether the rule pauses matching packets. New rules default to true; updates keep the current value when omitted.",
    ),
  direction: z
    .enum(INTERCEPT_DIRECTIONS)
    .describe("Packet direction to match: both, incoming (server to client), or outgoing."),
  state: z
    .enum(INTERCEPT_STATES)
    .describe("Protocol state to match: any, handshaking, status, login, configuration, or play."),
  patterns: patternsSchema,
});

const pausedIdDescription = "Paused packet id from get_intercept_snapshot (the queue head).";

function ruleNotFound(id: string): CheeseToolError {
  return new CheeseToolError({
    code: "intercept_rule_not_found",
    title: "Pause rule not found",
    message: `No intercept pause rule with id “${id}” exists.`,
    hint: "Call get_intercept_snapshot to see current pause rule ids.",
  });
}

/** Compact intercept counts for workspace overview responses. */
export function summarizeInterceptSnapshot(snapshot: InterceptSnapshot) {
  return {
    enabled: snapshot.config.enabled,
    rules: snapshot.config.rules.length,
    enabledRules: snapshot.config.rules.filter((rule) => rule.enabled).length,
    held: snapshot.queue.length,
    paused: snapshot.pausedId !== null,
    queued: Math.max(0, snapshot.queue.length - 1),
  };
}

export function registerInterceptTools(server: McpServer, backend: AppService): void {
  registerJsonTool(
    server,
    "get_intercept_snapshot",
    {
      title: "Get intercept configuration and queue",
      description:
        "Return the live interception snapshot: enabled state, pause rules, held packet metadata in queue order (the head is paused, the rest are queued), and the paused packet id. The shared queue intercepts proxied relay traffic and the active Mineflayer bot's incoming/outgoing packets. Intercepted packets are displayed in Monitor; only the paused head can be fetched, edited, resumed, or dropped.",
      inputSchema: z.object({}),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    () => backend.getInterceptSnapshot(),
  );

  registerJsonTool(
    server,
    "set_intercept_enabled",
    {
      title: "Turn packet interception on or off",
      description:
        "Enable or disable live packet interception for the active session (proxied relay traffic or a Mineflayer bot's incoming/outgoing packets). When enabled, every packet matching an enabled pause rule pauses and all later packets freeze behind it until resumed or dropped. Disabling interception immediately forwards all held packets unchanged. Use deliberately on an active session because matching traffic cannot continue until it is resolved.",
      inputSchema: z.object({
        enabled: z.boolean().describe("True to pause matching live packets, false to release all."),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    ({ enabled }) => unwrap(backend.setInterceptEnabled(enabled)),
  );

  registerJsonTool(
    server,
    "save_intercept_rule",
    {
      title: "Create or update an intercept pause rule",
      description:
        "Create or replace one pause rule that decides which proxied relay or bot packets interception freezes. Without originalId a new rule is created (enabled defaults to true); with originalId an existing rule is updated and omitted description/enabled keep their current values. Rules take effect immediately, including for already queued packets.",
      inputSchema: z.object({
        rule: ruleInputSchema,
        originalId: z
          .string()
          .nullable()
          .optional()
          .describe(
            "Existing pause rule id to update, or null/omitted to create a new rule. Use get_intercept_snapshot to list rule ids.",
          ),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    ({ rule, originalId }) => {
      const snapshot = backend.getInterceptSnapshot();
      const existing =
        originalId != null
          ? snapshot.config.rules.find((entry) => entry.id === originalId)
          : undefined;
      if (originalId != null && !existing) throw ruleNotFound(originalId);
      const input: InterceptRuleInput = {
        name: rule.name,
        description: rule.description ?? existing?.description ?? "",
        enabled: rule.enabled ?? existing?.enabled ?? true,
        direction: rule.direction,
        state: rule.state,
        patterns: Array.isArray(rule.patterns) ? rule.patterns : [rule.patterns],
      };
      return unwrap(backend.saveInterceptRule(input, originalId ?? null));
    },
  );

  registerJsonTool(
    server,
    "delete_intercept_rule",
    {
      title: "Delete an intercept pause rule",
      description:
        "Delete one intercept pause rule. Packets already held in the queue remain held; resolve them with resume_intercept_packet, drop_intercept_packet, or by disabling interception.",
      inputSchema: z.object({
        id: z.string().describe("Pause rule id from get_intercept_snapshot."),
      }),
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    ({ id }) => {
      const result = unwrap(backend.deleteInterceptRule(id));
      return {
        deleted: true,
        id,
        remaining: result.snapshot.config.rules.length,
        snapshot: result.snapshot,
      };
    },
  );

  registerJsonTool(
    server,
    "set_intercept_rule_enabled",
    {
      title: "Enable or disable an intercept pause rule",
      description:
        "Enable or disable one saved pause rule without deleting it. Disabled rules stop matching new packets and queued packets released later.",
      inputSchema: z.object({
        id: z.string().describe("Pause rule id from get_intercept_snapshot."),
        enabled: z.boolean(),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    ({ id, enabled }) => {
      const result = unwrap(backend.setInterceptRuleEnabled(id, enabled));
      return {
        rule: result.snapshot.config.rules.find((entry) => entry.id === id) ?? null,
        snapshot: result.snapshot,
      };
    },
  );

  registerJsonTool(
    server,
    "get_intercept_packet",
    {
      title: "Get the paused intercept packet",
      description:
        'Return the paused head packet\'s metadata, rawHex, and decoded data as editable JSON for proxied relay or bot traffic. JSON uses lossless $cheese tags for 64-bit integers ({"$cheese":"bigint","v":"123"}) and byte arrays ({"$cheese":"bytes","v":"0a0b"}). Queued packets behind the head are metadata-only in get_intercept_snapshot and cannot be fetched until they become the paused head.',
      inputSchema: z.object({ id: z.string().describe(pausedIdDescription) }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    ({ id }) => unwrap(backend.getInterceptPacket(id)),
  );

  registerJsonTool(
    server,
    "resume_intercept_packet",
    {
      title: "Resume (forward) the paused intercept packet",
      description:
        "Resume the paused head packet for proxied relay or bot traffic, optionally with edited JSON in dataJson; omit or null dataJson to forward/replay the original packet unchanged. JSON uses $cheese tags for BigInt/bytes; plain integer numbers/strings in former BigInt/Long fields and hex strings in former byte fields are coerced automatically. Edited dataJson is validated against the packet schema for its version, state, direction, and name (required/conditional fields, mapper values, bitfields, arrays, buffers, 64-bit integers) and normalized before encoding; invalid syntax is rejected with invalid_packet_syntax and leaves the packet paused. Set unsafe: true to bypass validation and field normalization for deliberate malformed-packet testing. Invalid JSON or a codec error leaves the packet paused and returns the error. Resuming forwards the packet to the proxy relay target, or delivers the re-encoded raw bytes/decoded event through the bot client path, then releases queued packets in order until the next rule match pauses.",
      inputSchema: z.object({
        id: z.string().describe(pausedIdDescription),
        dataJson: z
          .string()
          .nullable()
          .optional()
          .describe(
            "Complete edited packet JSON object as text, or null/omitted to forward the original bytes unchanged.",
          ),
        unsafe: z
          .boolean()
          .default(false)
          .describe(
            "Bypass packet syntax validation and field normalization for edited dataJson (default false). Use only for deliberate malformed-packet testing.",
          ),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    ({ id, dataJson, unsafe }) => {
      const result = unwrap(backend.forwardInterceptPacket(id, dataJson ?? null, unsafe));
      return {
        resumed: true,
        id,
        edited: dataJson != null,
        validated: dataJson != null && !unsafe,
        unsafe: dataJson != null && unsafe,
        snapshot: result.snapshot,
      };
    },
  );

  registerJsonTool(
    server,
    "drop_intercept_packet",
    {
      title: "Drop the paused intercept packet",
      description:
        "Discard the paused head packet without forwarding it (proxied relay or bot traffic), then release queued packets in order until the next rule match pauses. This permanently drops the packet from live traffic.",
      inputSchema: z.object({ id: z.string().describe(pausedIdDescription) }),
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    ({ id }) => {
      const result = unwrap(backend.dropInterceptPacket(id));
      return { dropped: true, id, snapshot: result.snapshot };
    },
  );
}
