import { randomUUID } from "node:crypto";
import type { ActionResult } from "@shared/contracts/models";
import {
  type InterceptConfig,
  type InterceptPausedPacket,
  type InterceptRule,
  type InterceptSnapshot,
  MAX_INTERCEPT_RULES,
  readInterceptRuleInput,
} from "@shared/intercept";
import { fail, ok } from "@/main/actionResult";
import { type SerializePacketInput, serializePacket } from "@/main/protocol/packetSerialize";
import type {
  PacketGateDecision,
  PacketGateInput,
} from "@/main/proxy/controllers/proxySessionTypes";
import { InterceptStore } from "@/main/storage/AppStorage";
import { InterceptBroker } from "./InterceptBroker";

const DEFAULT_NOTIFY_DELAY_MS = 16;

export interface InterceptServiceOptions {
  dataDir: string;
  now: () => number;
  onChanged: (snapshot: InterceptSnapshot) => void;
  /** Test seam for packet re-encoding; defaults to the protocol serializer. */
  encodePacket?: (input: SerializePacketInput) => Buffer;
  /** Coalescing window for snapshot broadcasts; 0 emits synchronously. */
  notifyDelayMs?: number;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function parseRuleId(value: unknown): { ok: true; id: string | null } | { ok: false } {
  if (value === undefined || value === null) return { ok: true, id: null };
  if (typeof value !== "string" || !value.trim()) return { ok: false };
  return { ok: true, id: value.trim() };
}

function ruleNotFound(): ActionResult<never> {
  return fail(
    "intercept_rule_not_found",
    "Pause rule not found",
    "That pause rule no longer exists.",
  );
}

function invalidRuleId(): ActionResult<never> {
  return fail(
    "invalid_intercept_rule",
    "Invalid pause rule",
    "The pause rule identifier is invalid.",
  );
}

function invalidPacketId(): ActionResult<never> {
  return fail("intercept_packet_not_found", "Packet is not paused", "The packet id is invalid.");
}

/**
 * Application service for packet interception: persistence, rule CRUD,
 * interactive packet resolution, and the shared gate called by the proxy relay
 * and Mineflayer bot sessions.
 */
export class InterceptService {
  private readonly store: InterceptStore;
  private readonly broker: InterceptBroker;
  private readonly notifyDelayMs: number;
  private config: InterceptConfig;
  private emitTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  constructor(private readonly options: InterceptServiceOptions) {
    this.store = new InterceptStore(options.dataDir);
    this.config = this.store.load();
    this.notifyDelayMs = options.notifyDelayMs ?? DEFAULT_NOTIFY_DELAY_MS;
    this.broker = new InterceptBroker({
      config: this.config,
      encodePacket: options.encodePacket ?? serializePacket,
      onChanged: () => this.scheduleEmit(),
    });
  }

  snapshot(): InterceptSnapshot {
    return this.broker.snapshot();
  }

  gate(input: PacketGateInput): PacketGateDecision | Promise<PacketGateDecision> {
    return this.broker.gate(input);
  }

  setEnabled(enabled: unknown): ActionResult<{ snapshot: InterceptSnapshot }> {
    if (typeof enabled !== "boolean") {
      return fail(
        "invalid_intercept",
        "Invalid intercept setting",
        "Intercept enabled state must be true or false.",
      );
    }
    return this.persist({ ...this.config, enabled });
  }

  saveRule(
    input: unknown,
    originalId: unknown = null,
  ): ActionResult<{ rule: InterceptRule; snapshot: InterceptSnapshot }> {
    const source = parseRuleId(originalId);
    if (!source.ok) {
      return fail(
        "invalid_intercept_rule",
        "Invalid pause rule",
        "The original rule identifier is invalid.",
      );
    }

    const read = readInterceptRuleInput(input);
    if (!read.ok) {
      return fail("invalid_intercept_rule", "Invalid pause rule", read.error);
    }

    const now = this.options.now();
    const working = structuredClone(this.config.rules);
    let savedId: string;

    if (source.id) {
      const index = working.findIndex((rule) => rule.id === source.id);
      if (index < 0) return ruleNotFound();
      const existing = working[index]!;
      working[index] = {
        ...read.value,
        id: existing.id,
        createdAt: existing.createdAt,
        updatedAt: now,
      };
      savedId = existing.id;
    } else {
      if (working.length >= MAX_INTERCEPT_RULES) {
        return fail(
          "intercept_rule_limit",
          "Pause rule limit reached",
          `Cheese supports up to ${MAX_INTERCEPT_RULES} pause rules. Delete one before adding another.`,
        );
      }
      savedId = `rule-${randomUUID()}`;
      working.push({
        ...read.value,
        id: savedId,
        createdAt: now,
        updatedAt: now,
      });
    }

    const persisted = this.persist({ ...this.config, rules: working });
    if (!persisted.ok) return persisted;
    const rule = this.config.rules.find((entry) => entry.id === savedId);
    if (!rule) {
      return fail(
        "intercept_save_failed",
        "Could not save pause rule",
        "The saved rule could not be read back.",
      );
    }
    return ok({ rule: structuredClone(rule), snapshot: this.snapshot() });
  }

  deleteRule(id: unknown): ActionResult<{ snapshot: InterceptSnapshot }> {
    const parsed = parseRuleId(id);
    if (!parsed.ok || !parsed.id) return invalidRuleId();
    if (!this.config.rules.some((rule) => rule.id === parsed.id)) return ruleNotFound();
    return this.persist({
      ...this.config,
      rules: this.config.rules.filter((rule) => rule.id !== parsed.id),
    });
  }

  setRuleEnabled(id: unknown, enabled: unknown): ActionResult<{ snapshot: InterceptSnapshot }> {
    const parsed = parseRuleId(id);
    if (!parsed.ok || !parsed.id) return invalidRuleId();
    if (typeof enabled !== "boolean") {
      return fail(
        "invalid_intercept_rule",
        "Invalid pause rule",
        "The rule enabled state must be true or false.",
      );
    }
    const existing = this.config.rules.find((rule) => rule.id === parsed.id);
    if (!existing) return ruleNotFound();
    if (existing.enabled === enabled) return ok({ snapshot: this.snapshot() });
    const now = this.options.now();
    return this.persist({
      ...this.config,
      rules: this.config.rules.map((rule) =>
        rule.id === parsed.id ? { ...rule, enabled, updatedAt: now } : rule,
      ),
    });
  }

  getPausedPacket(id: unknown): ActionResult<{ packet: InterceptPausedPacket }> {
    const packet = typeof id === "string" ? this.broker.getPausedPacket(id) : null;
    if (!packet) {
      return fail(
        "intercept_packet_not_found",
        "Packet is not paused",
        "That packet is no longer waiting for review. Forward the current paused packet first.",
      );
    }
    return ok({ packet });
  }

  forwardPacket(
    id: unknown,
    dataJson?: unknown,
    unsafe = false,
  ): ActionResult<{ snapshot: InterceptSnapshot }> {
    if (typeof id !== "string" || !id.trim()) return invalidPacketId();
    if (dataJson !== undefined && dataJson !== null && typeof dataJson !== "string") {
      return fail(
        "invalid_intercept_packet",
        "Could not forward packet",
        "Packet data must be JSON text.",
      );
    }
    const result = this.broker.forward(
      id.trim(),
      typeof dataJson === "string" ? dataJson : null,
      unsafe,
    );
    if (!result.ok) {
      if (result.code === "invalid_packet_syntax") {
        return fail(
          "invalid_packet_syntax",
          "Invalid packet syntax",
          result.error,
          "Fix the packet data and try again, or pass unsafe to bypass validation. The packet is still paused.",
        );
      }
      return fail(
        "intercept_forward_failed",
        "Could not forward packet",
        result.error,
        "Fix the packet data and try again. The packet is still paused.",
      );
    }
    return ok({ snapshot: this.snapshot() });
  }

  dropPacket(id: unknown): ActionResult<{ snapshot: InterceptSnapshot }> {
    if (typeof id !== "string" || !id.trim()) return invalidPacketId();
    const result = this.broker.drop(id.trim());
    if (!result.ok) {
      return fail("intercept_drop_failed", "Could not drop packet", result.error);
    }
    return ok({ snapshot: this.snapshot() });
  }

  /** Session closed: drop held packets and release every forwarding promise. */
  sessionEnded(): void {
    this.broker.reset();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.emitTimer) clearTimeout(this.emitTimer);
    this.emitTimer = null;
    this.broker.dispose();
  }

  private persist(next: InterceptConfig): ActionResult<{ snapshot: InterceptSnapshot }> {
    let saved: InterceptConfig;
    try {
      saved = this.store.save(next);
    } catch (error) {
      return fail(
        "intercept_save_failed",
        "Could not save intercept settings",
        "Cheese could not write intercept settings to app data.",
        "Check that the app data folder is writable, then try again.",
        errorMessage(error),
      );
    }
    this.config = saved;
    this.broker.setConfig(saved);
    return ok({ snapshot: this.snapshot() });
  }

  private scheduleEmit(): void {
    if (this.disposed) return;
    if (this.notifyDelayMs <= 0) {
      this.emitNow();
      return;
    }
    if (this.emitTimer) return;
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null;
      this.emitNow();
    }, this.notifyDelayMs);
    this.emitTimer.unref?.();
  }

  private emitNow(): void {
    if (this.disposed) return;
    try {
      this.options.onChanged(this.snapshot());
    } catch {
      // Renderer notifications are best-effort and must never break packet flow.
    }
  }
}
