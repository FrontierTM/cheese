import type {
  CaptureDetailLevel,
  CaptureDetailLevels,
  FilterAlertHit,
  FilterRule,
  PacketSummary,
} from "@shared/contracts/models";
import { detailLevelFor } from "@shared/filters/captureDetail";
import { evaluateSummaryQuery, type ParsedSearchQuery, type QueryEvalPlan } from "@shared/search";
import { packetMatchesPlan, type SearchablePacket } from "@/main/capture/search/searchEngine";
import type { CaptureRecordInput } from "@/main/proxy/ProxySession";

const ALERT_FLUSH_MS = 220;
const IGNORED_NOTIFY_MS = 200;
const DESKTOP_NOTIFY_MIN_INTERVAL_MS = 2500;

export interface CompiledFilterRule {
  rule: FilterRule;
  parsed: ParsedSearchQuery;
  plan: QueryEvalPlan;
  metadataOnly: boolean;
}

export interface FilterCaptureCounters {
  ignoredPackets: number;
  ignoredBytes: number;
  skippedPackets: number;
  skippedBytes: number;
}

interface PendingAlert {
  count: number;
  samples: string[];
  latestPacketId: number | null;
}

export interface FilterCaptureRuntimeOptions {
  now: () => number;
  getDetailLevels: () => CaptureDetailLevels;
  getIgnoreRules: () => readonly CompiledFilterRule[];
  getAlertRules: () => readonly CompiledFilterRule[];
  findRule: (id: string) => FilterRule | undefined;
  storePacket: (record: CaptureRecordInput, metadataOnly: boolean) => PacketSummary;
  onPacketStored?: (
    record: CaptureRecordInput,
    summary: PacketSummary,
    detailLevel: CaptureDetailLevel,
  ) => void;
  notifyDesktop?: (notification: { title: string; body: string }) => void;
  emitAlerts: (alerts: FilterAlertHit[]) => void;
  emitIgnored: (counters: FilterCaptureCounters) => void;
}

/**
 * Capture-time filter behavior: detail-level skips, capture exclusions,
 * aggregated alert batches, desktop-notification throttling, and counters.
 */
export class FilterCaptureRuntime {
  private ignoredPackets = 0;
  private ignoredBytes = 0;
  private skippedPackets = 0;
  private skippedBytes = 0;
  private ignoredTimer?: ReturnType<typeof setTimeout>;
  private alertTimer?: ReturnType<typeof setTimeout>;
  private readonly pendingAlerts = new Map<string, PendingAlert>();
  private readonly desktopNotifiedAt = new Map<string, number>();

  constructor(private readonly options: FilterCaptureRuntimeOptions) {}

  get counters(): FilterCaptureCounters {
    return {
      ignoredPackets: this.ignoredPackets,
      ignoredBytes: this.ignoredBytes,
      skippedPackets: this.skippedPackets,
      skippedBytes: this.skippedBytes,
    };
  }

  /** Drop queued alerts/notification timestamps for rules that were removed or disabled. */
  prune(alertRuleIds: ReadonlySet<string>, filterIds: ReadonlySet<string>): void {
    for (const id of [...this.pendingAlerts.keys()]) {
      if (!alertRuleIds.has(id)) this.pendingAlerts.delete(id);
    }
    for (const id of [...this.desktopNotifiedAt.keys()]) {
      if (!filterIds.has(id)) this.desktopNotifiedAt.delete(id);
    }
  }

  resetCapturePolicyState(): void {
    this.cancelPendingAlerts();
    if (
      this.ignoredPackets > 0 ||
      this.ignoredBytes > 0 ||
      this.skippedPackets > 0 ||
      this.skippedBytes > 0
    ) {
      this.ignoredPackets = 0;
      this.ignoredBytes = 0;
      this.skippedPackets = 0;
      this.skippedBytes = 0;
      this.emitIgnoredNow();
    }
  }

  dispose(): void {
    this.cancelPendingAlerts();
    if (this.ignoredTimer) {
      clearTimeout(this.ignoredTimer);
      this.ignoredTimer = undefined;
    }
  }

  handleCapturedRecord(record: CaptureRecordInput): void {
    const detailLevel = detailLevelFor(
      this.options.getDetailLevels(),
      record.state,
      record.direction,
    );
    if (detailLevel === "off") {
      this.skippedPackets += 1;
      this.skippedBytes += record.raw.length;
      this.scheduleIgnoredEmit();
      return;
    }

    const pseudo: SearchablePacket = {
      id: 0,
      sessionId: record.sessionId,
      direction: record.direction,
      state: record.state,
      version: record.version,
      packetId: record.packetId,
      name: record.name,
      ...(record.channel ? { channel: record.channel } : {}),
      ...(record.codec ? { codec: record.codec } : {}),
      provenance: record.provenance ?? { kind: "relayed" },
      ...(record.validity ? { validity: record.validity } : {}),
      ...(record.diagnostic ? { diagnostic: record.diagnostic } : {}),
      length: record.raw.length,
      timestamp: record.timestamp,
      raw: record.raw,
      data: record.data,
    };

    for (const entry of this.options.getIgnoreRules()) {
      if (this.ruleMatchesRecord(entry, pseudo)) {
        this.ignoredPackets += 1;
        this.ignoredBytes += record.raw.length;
        this.scheduleIgnoredEmit();
        return;
      }
    }

    const summary = this.options.storePacket(record, detailLevel === "metadata");
    pseudo.id = summary.id;
    this.options.onPacketStored?.(record, summary, detailLevel);

    const alertRules = this.options.getAlertRules();
    if (alertRules.length === 0) return;
    for (const entry of alertRules) {
      if (!this.ruleMatchesRecord(entry, pseudo)) continue;
      const { rule } = entry;
      let pending = this.pendingAlerts.get(rule.id);
      if (!pending) {
        pending = { count: 0, samples: [], latestPacketId: summary.id };
        this.pendingAlerts.set(rule.id, pending);
      }
      pending.count += 1;
      pending.latestPacketId = summary.id;
      if (pending.samples.length < 3 && !pending.samples.includes(record.name)) {
        pending.samples.push(record.name);
      }
      this.scheduleAlertFlush();
    }
  }

  private ruleMatchesRecord(entry: CompiledFilterRule, record: SearchablePacket): boolean {
    if (entry.metadataOnly) return evaluateSummaryQuery(entry.parsed, record);
    return packetMatchesPlan(record, entry.plan);
  }

  private scheduleAlertFlush(): void {
    if (this.alertTimer) return;
    this.alertTimer = setTimeout(() => {
      this.alertTimer = undefined;
      this.flushAlerts();
    }, ALERT_FLUSH_MS);
    (this.alertTimer as { unref?: () => void }).unref?.();
  }

  private flushAlerts(): void {
    if (this.pendingAlerts.size === 0) return;
    const hits: FilterAlertHit[] = [];
    for (const [filterId, pending] of this.pendingAlerts) {
      const current = this.options.findRule(filterId);
      if (current?.enabled !== true || current.actions.alert === "off") continue;
      hits.push({
        filterId,
        name: current.name,
        color: current.color,
        alert: current.actions.alert,
        count: pending.count,
        samples: pending.samples,
        latestPacketId: pending.latestPacketId,
        timestamp: this.options.now(),
      });
      if (current.actions.alert === "desktop") this.notifyDesktopAlert(current, pending);
    }
    this.pendingAlerts.clear();
    if (hits.length > 0) this.options.emitAlerts(hits);
  }

  private notifyDesktopAlert(rule: FilterRule, pending: PendingAlert): void {
    const notify = this.options.notifyDesktop;
    if (!notify) return;
    const now = this.options.now();
    const last = this.desktopNotifiedAt.get(rule.id) ?? Number.NEGATIVE_INFINITY;
    if (now - last < DESKTOP_NOTIFY_MIN_INTERVAL_MS) return;
    this.desktopNotifiedAt.set(rule.id, now);
    const count = pending.count;
    const names = pending.samples.join(", ");
    try {
      notify({
        title: `Cheese filter \u00b7 ${rule.name}`,
        body: `${count} new ${count === 1 ? "packet matches" : "packets match"}${names ? ` \u2014 ${names}` : ""}`,
      });
    } catch {
      // Desktop notifications are best-effort; the in-app alert is still emitted.
    }
  }

  private scheduleIgnoredEmit(): void {
    if (this.ignoredTimer) return;
    this.ignoredTimer = setTimeout(() => {
      this.ignoredTimer = undefined;
      this.options.emitIgnored(this.counters);
    }, IGNORED_NOTIFY_MS);
    (this.ignoredTimer as { unref?: () => void }).unref?.();
  }

  private emitIgnoredNow(): void {
    if (this.ignoredTimer) {
      clearTimeout(this.ignoredTimer);
      this.ignoredTimer = undefined;
    }
    this.options.emitIgnored(this.counters);
  }

  private cancelPendingAlerts(): void {
    if (this.alertTimer) {
      clearTimeout(this.alertTimer);
      this.alertTimer = undefined;
    }
    this.pendingAlerts.clear();
  }
}
