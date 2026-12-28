import type { PacketDirection, ProtocolState } from "@shared/contracts/models";
import { compileGlobRegex } from "@shared/text/glob";
import QuickLRU from "quick-lru";
import type { InterceptConfig, InterceptRule } from "./interceptTypes";

export interface InterceptMatchSubject {
  direction: PacketDirection;
  state: ProtocolState;
  name: string;
}

const patternCache = new QuickLRU<string, RegExp | null>({ maxSize: 256 });

/** True when the packet name (including any `|channel` suffix) matches the glob. */
export function packetNameMatchesPattern(name: string, pattern: string): boolean {
  if (!pattern) return false;
  let regex = patternCache.get(pattern);
  if (regex === undefined) {
    regex = compileGlobRegex(pattern);
    patternCache.set(pattern, regex);
  }
  return regex?.test(name) ?? false;
}

/** True when one pause rule is enabled and matches the packet. */
export function ruleMatchesPacket(rule: InterceptRule, packet: InterceptMatchSubject): boolean {
  if (!rule.enabled) return false;
  if (rule.direction !== "both" && rule.direction !== packet.direction) return false;
  if (rule.state !== "any" && rule.state !== packet.state) return false;
  return rule.patterns.some((pattern) => packetNameMatchesPattern(packet.name, pattern));
}

/** True when interception is enabled and at least one rule matches the packet. */
export function interceptConfigMatchesPacket(
  config: InterceptConfig,
  packet: InterceptMatchSubject,
): boolean {
  return config.enabled && config.rules.some((rule) => ruleMatchesPacket(rule, packet));
}
