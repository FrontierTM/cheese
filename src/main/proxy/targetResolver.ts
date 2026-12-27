import { resolveSrv as dnsResolveSrv } from "node:dns/promises";
import type { ConnectionSettings } from "@shared/contracts/models";
import { isValidIpv4, isValidPort, parseTargetAddress } from "@shared/validation/validation";
import pTimeout from "p-timeout";

export interface SrvRecord {
  name: string;
  port: number;
  priority: number;
  weight: number;
}

export type SrvResolver = (hostname: string) => Promise<SrvRecord[]>;

export type TargetResolutionSource = "explicit_port" | "srv" | "fallback";

export interface ResolvedTarget {
  host: string;
  port: number;
  source: TargetResolutionSource;
  /** The `_minecraft._tcp.<host>` name queried when `source` is `"srv"`. */
  srvName?: string;
}

export const SRV_LOOKUP_TIMEOUT_MS = 5000;

/**
 * Resolves the configured target into the endpoint ProxyServer dials.
 *
 * - `host:port` in targetHost wins and skips DNS.
 * - A literal IPv4 target without a port skips DNS and uses targetPort.
 * - A hostname without a port tries `_minecraft._tcp.<host>` through the OS
 *   resolver, choosing the lowest priority (then highest weight) record.
 * - An empty/failed/timed-out SRV lookup falls back to `<host>:<targetPort>`
 *   (targetPort defaults to 25565 in settings).
 */
export async function resolveTargetEndpoint(
  target: Pick<ConnectionSettings, "targetHost" | "targetPort">,
  resolveSrv: SrvResolver = dnsResolveSrv,
  timeoutMs = SRV_LOOKUP_TIMEOUT_MS,
): Promise<ResolvedTarget> {
  const parsed = parseTargetAddress(target.targetHost);
  if (!parsed.ok) {
    throw new Error(
      parsed.error === "invalid_port"
        ? "The target port must be between 1 and 65535."
        : "The target server address is invalid.",
    );
  }

  if (parsed.port !== undefined) {
    return { host: parsed.host, port: parsed.port, source: "explicit_port" };
  }

  const fallback: ResolvedTarget = {
    host: parsed.host,
    port: target.targetPort,
    source: "fallback",
  };
  if (!isValidIpv4(parsed.host)) {
    const srvName = `_minecraft._tcp.${parsed.host.replace(/\.$/, "")}`;
    try {
      const records = await pTimeout(resolveSrv(srvName), {
        milliseconds: timeoutMs,
        message: "SRV lookup timed out",
      });
      const selected = records
        .map((record) => ({
          ...record,
          name: record.name.replace(/\.$/, ""),
        }))
        .filter(
          (record) =>
            record.name.length > 0 &&
            Number.isFinite(record.priority) &&
            Number.isFinite(record.weight) &&
            isValidPort(record.port),
        )
        .sort(
          (left, right) =>
            left.priority - right.priority ||
            right.weight - left.weight ||
            left.name.localeCompare(right.name),
        )[0];
      if (selected) {
        return {
          host: selected.name,
          port: selected.port,
          source: "srv",
          srvName,
        };
      }
    } catch {
      // Missing/blocked/slow DNS must not prevent the fallback target from working.
    }
  }

  return fallback;
}
