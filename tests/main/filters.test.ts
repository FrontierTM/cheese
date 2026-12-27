import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import type { FilterRule } from "@shared/contracts/models";
import {
  MAX_FILTERS,
  MAX_RECENT_SEARCHES,
  normalizeRecentSearches,
  readFilterRuleInput,
  stripRuleForExport,
  validateFilterActions,
  validateFilterQuery,
  validateFilterRule,
} from "@shared/filters/filters";
import { AppService, type OutboundMessage } from "@/main/app/AppService";
import {
  delay,
  makeTempDir,
  makeFilterRuleInput as ruleInput,
  waitUntil,
} from "../support/helpers";
import { registerTestResources, startBackendProxy } from "../support/testResources";

const { cleanups, openBackends } = registerTestResources();

function setupApp() {
  const root = makeTempDir("filters");
  cleanups.push(root);
  const dataDir = join(root, "data");
  const downloadsDir = join(root, "downloads");
  const outbound: OutboundMessage[] = [];
  const desktop: Array<{ title: string; body: string }> = [];
  const service = new AppService({
    dataDir,
    downloadsDir,
    emit: (message) => outbound.push(message),
    now: () => 1_700_000_000_000,
    notifyDesktop: (notification) => desktop.push(notification),
    joinServerFactory: () => ({
      join(_token, _profile, _serverId, _secret, _publicKey, callback) {
        callback(null);
      },
    }),
  });
  return { root, dataDir, downloadsDir, outbound, desktop, service };
}

describe("shared filter validation", () => {
  test("reads and normalizes rule payloads", () => {
    const parsed = readFilterRuleInput({
      name: "  Chat   noise ",
      description: "  chats  ",
      query: "  packet:*chat* ",
      color: "mint",
      enabled: true,
      actions: { highlight: true, alert: "desktop", capture: "keep" },
    });
    expect(parsed).toEqual({
      name: "Chat noise",
      description: "chats",
      query: "packet:*chat*",
      color: "mint",
      enabled: true,
      actions: { highlight: true, alert: "desktop", capture: "keep" },
    });
    expect(readFilterRuleInput(null)).toBeNull();
    expect(readFilterRuleInput({ ...parsed, color: "purple" })).toBeNull();
    expect(
      readFilterRuleInput({
        ...parsed,
        actions: { highlight: true, alert: "sound", capture: "keep" },
      }),
    ).toBeNull();
    expect(
      readFilterRuleInput({
        ...parsed,
        actions: { highlight: true, alert: "off", capture: "block" },
      }),
    ).toBeNull();
    expect(readFilterRuleInput({ ...parsed, enabled: "yes" })).toBeNull();
  });

  test("validates query, actions, names, and capture restrictions", () => {
    expect(validateFilterQuery("packet:map_chunk")).toBeUndefined();
    expect(validateFilterQuery("   ")).toBe("Enter a query for this filter.");
    expect(validateFilterQuery("packet:")).toBe("Add a value after packet:.");
    expect(validateFilterQuery("pakcet:x")).toContain("Did you mean “packet:”?");
    expect(validateFilterQuery("dir:sideways")).toContain("Unknown direction");

    const contentRule = ruleInput({
      query: "strings:Welcome",
      actions: { highlight: false, alert: "off", capture: "ignore" },
    });
    expect(validateFilterActions(contentRule.actions, contentRule.query)).toContain(
      "metadata-only",
    );
    expect(
      validateFilterActions({ ...contentRule.actions, capture: "keep" }, contentRule.query),
    ).toBeUndefined();
    expect(
      validateFilterActions({ highlight: true, alert: "off", capture: "ignore" }, "in:hex Welcome"),
    ).toContain("metadata-only");
    expect(
      validateFilterActions(
        { highlight: true, alert: "off", capture: "ignore" },
        "in:meta packet:x",
      ),
    ).toBeUndefined();
    expect(
      validateFilterActions({ highlight: true, alert: "off", capture: "ignore" }, "in:hex"),
    ).toContain("metadata-only");
    expect(
      validateFilterActions({ highlight: true, alert: "off", capture: "ignore" }, "in:meta"),
    ).toContain("packet condition");

    const existing: FilterRule[] = [
      {
        ...ruleInput({ name: "Chat" }),
        id: "a",
        createdAt: 1,
        updatedAt: 1,
      },
    ];
    expect(validateFilterRule(ruleInput({ name: "" }), existing).name).toBe(
      "Give this filter a name.",
    );
    expect(validateFilterRule(ruleInput({ name: "cHaT" }), existing).name).toBe(
      "A filter with this name already exists.",
    );
    expect(validateFilterRule(ruleInput({ name: "CHAT" }), existing, "a").name).toBeUndefined();
    expect(validateFilterRule(ruleInput({ name: "x".repeat(60) }), existing).name).toContain(
      "under 48",
    );
    expect(
      validateFilterRule(ruleInput({ description: "x".repeat(200) }), existing).description,
    ).toContain("under 160");
    const badActions = validateFilterRule(contentRule, existing);
    expect(badActions.actions).toContain("metadata-only");
    expect(badActions.query).toBeUndefined();
  });

  test("normalizes recent searches and strips export metadata", () => {
    expect(normalizeRecentSearches("nope")).toBeNull();
    expect(normalizeRecentSearches([1, 2])).toBeNull();
    expect(
      normalizeRecentSearches([
        "  map_chunk ",
        "map_chunk",
        "",
        "   ",
        "dir:in",
        "a".repeat(3000),
        ...Array.from({ length: 10 }, (_, index) => `q${index}`),
      ]),
    ).toEqual(["map_chunk", "dir:in", "q0", "q1", "q2", "q3", "q4", "q5"]);
    expect(normalizeRecentSearches(["x"])?.length).toBeLessThanOrEqual(MAX_RECENT_SEARCHES);
    expect(
      normalizeRecentSearches(["q1", "q2", "q3", "q4", "q5", "q6", "q7", "q8", 123]),
    ).toBeNull();

    const rule: FilterRule = {
      ...ruleInput(),
      id: "id-1",
      createdAt: 1,
      updatedAt: 2,
    };
    expect(stripRuleForExport(rule)).toEqual(ruleInput());
    expect("id" in stripRuleForExport(rule)).toBe(false);
  });
});

describe("AppService saved filters, import/export, and recents", () => {
  test("creates, validates, updates, toggles, deletes, and persists filters", () => {
    const { service, dataDir } = setupApp();
    const bootstrap = service.getBootstrap();
    expect(bootstrap.filters).toEqual([]);
    expect(bootstrap.recentSearches).toEqual([]);

    const created = service.createFilter(ruleInput());
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const chat = created.data.filter;
    expect(chat.id.length).toBeGreaterThan(0);
    expect(chat).toMatchObject(ruleInput());
    expect(chat.createdAt).toBe(1_700_000_000_000);
    expect(created.data.filters).toHaveLength(1);

    const duplicate = service.createFilter(ruleInput({ name: "chat" }));
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) {
      expect(duplicate.error.code).toBe("invalid_filter");
      expect(duplicate.error.message).toBe("A filter with this name already exists.");
    }

    const badQuery = service.createFilter(ruleInput({ name: "Broken", query: "pakcet:x" }));
    expect(badQuery.ok).toBe(false);
    if (!badQuery.ok) expect(badQuery.error.message).toContain("Did you mean “packet:”?");

    const ignoreWithContent = service.createFilter(
      ruleInput({
        name: "Bad ignore",
        query: "strings:hi",
        actions: { highlight: false, alert: "off", capture: "ignore" },
      }),
    );
    expect(ignoreWithContent.ok).toBe(false);
    if (!ignoreWithContent.ok) expect(ignoreWithContent.error.message).toContain("metadata-only");

    const malformed = service.createFilter({ nope: true });
    expect(malformed.ok).toBe(false);
    if (!malformed.ok) expect(malformed.error.code).toBe("invalid_filter");

    const updated = service.updateFilter(chat.id, {
      ...ruleInput({
        name: "Chat & commands",
        description: "All chat traffic",
        query: "packet:*chat* OR packet:command",
        color: "mint",
        actions: { highlight: true, alert: "toast", capture: "keep" },
      }),
    });
    expect(updated.ok).toBe(true);
    if (updated.ok) {
      expect(updated.data.filter).toMatchObject({
        id: chat.id,
        name: "Chat & commands",
        description: "All chat traffic",
        color: "mint",
        actions: { highlight: true, alert: "toast", capture: "keep" },
        createdAt: chat.createdAt,
      });
    }

    const missingUpdate = service.updateFilter("nope", ruleInput({ name: "Other" }));
    expect(missingUpdate.ok).toBe(false);
    if (!missingUpdate.ok) expect(missingUpdate.error.code).toBe("filter_not_found");

    const second = service.createFilter(ruleInput({ name: "Big packets", query: "size:>16kb" }));
    expect(second.ok).toBe(true);
    if (!second.ok) return;

    const disabled = service.setFilterEnabled(second.data.filter.id, false);
    expect(disabled.ok).toBe(true);
    if (disabled.ok) {
      expect(disabled.data.filters.find((rule) => rule.id === second.data.filter.id)?.enabled).toBe(
        false,
      );
    }
    const badEnabled = service.setFilterEnabled(second.data.filter.id, "yes");
    expect(badEnabled.ok).toBe(false);

    // Reload from disk.
    const reloaded = new AppService({
      dataDir,
      downloadsDir: join(dataDir, "..", "downloads"),
      emit: () => undefined,
    });
    const persisted = reloaded.getBootstrap().filters;
    expect(persisted.map((rule) => rule.name)).toEqual(["Chat & commands", "Big packets"]);
    expect(persisted[0]?.actions.alert).toBe("toast");
    expect(persisted[1]?.enabled).toBe(false);

    const removed = service.deleteFilter(chat.id);
    expect(removed.ok).toBe(true);
    if (removed.ok) expect(removed.data.filters.map((rule) => rule.name)).toEqual(["Big packets"]);
    const missingDelete = service.deleteFilter("nope");
    expect(missingDelete.ok).toBe(false);
    if (!missingDelete.ok) expect(missingDelete.error.code).toBe("filter_not_found");
  });

  test("enforces the saved filter limit", () => {
    const { service } = setupApp();
    for (let index = 0; index < MAX_FILTERS; index += 1) {
      const result = service.createFilter(
        ruleInput({ name: `Rule ${index}`, query: `packet:p${index}` }),
      );
      expect(result.ok).toBe(true);
    }
    const overflow = service.createFilter(ruleInput({ name: "Overflow", query: "packet:x" }));
    expect(overflow.ok).toBe(false);
    if (!overflow.ok) expect(overflow.error.code).toBe("filter_limit");
  });

  test("imports rules in merge and replace modes and reports skipped items", () => {
    const { service } = setupApp();
    const initial = service.createFilter(ruleInput({ name: "Chat" }));
    expect(initial.ok).toBe(true);

    const merged = service.importFilters(
      [
        ruleInput({ name: "Chat" }),
        ruleInput({ name: "Big packets", query: "size:>16kb", color: "cheese" }),
        { bad: true },
        ruleInput({ name: "Big packets", query: "size:>1kb" }),
        ruleInput({
          name: "Broken capture",
          query: "json:foo",
          actions: { highlight: false, alert: "off", capture: "ignore" },
        }),
      ],
      "merge",
    );
    expect(merged.ok).toBe(true);
    if (merged.ok) {
      expect(merged.data.imported).toBe(1);
      expect(merged.data.filters.map((rule) => rule.name)).toEqual(["Chat", "Big packets"]);
      expect(merged.data.skipped).toHaveLength(4);
      expect(merged.data.skipped[0]).toContain("already exists");
      expect(merged.data.skipped[1]).toContain("invalid filter data");
      expect(merged.data.skipped[2]).toContain("already exists");
      expect(merged.data.skipped[3]).toContain("metadata-only");
    }

    const nothingValid = service.importFilters([{ bad: true }], "merge");
    expect(nothingValid.ok).toBe(false);
    if (!nothingValid.ok) expect(nothingValid.error.code).toBe("no_valid_filters");

    const empty = service.importFilters([], "merge");
    expect(empty.ok).toBe(false);
    const badMode = service.importFilters([ruleInput()], "append");
    expect(badMode.ok).toBe(false);
    const badShape = service.importFilters("nope", "merge");
    expect(badShape.ok).toBe(false);

    const replaced = service.importFilters(
      [ruleInput({ name: "Only rule", query: "dir:out", enabled: false })],
      "replace",
    );
    expect(replaced.ok).toBe(true);
    if (replaced.ok) {
      expect(replaced.data.imported).toBe(1);
      expect(replaced.data.filters.map((rule) => rule.name)).toEqual(["Only rule"]);
      expect(replaced.data.filters[0]?.enabled).toBe(false);
    }
  });

  test("saves normalized recent searches and persists them", () => {
    const { service, dataDir } = setupApp();
    const saved = service.saveRecentSearches([
      "  packet:map_chunk ",
      "packet:map_chunk",
      "",
      "dir:in",
      "q1",
      "q2",
      "q3",
      "q4",
      "q5",
      "q6",
      "q7",
      "q8",
    ]);
    expect(saved.ok).toBe(true);
    if (saved.ok) {
      expect(saved.data.recentSearches).toEqual([
        "packet:map_chunk",
        "dir:in",
        "q1",
        "q2",
        "q3",
        "q4",
        "q5",
        "q6",
      ]);
    }
    const invalid = service.saveRecentSearches("not-a-list");
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.error.code).toBe("invalid_filter");

    const reloaded = new AppService({
      dataDir,
      downloadsDir: join(dataDir, "..", "downloads"),
      emit: () => undefined,
    });
    expect(reloaded.getBootstrap().recentSearches[0]).toBe("packet:map_chunk");
    expect(reloaded.getBootstrap().recentSearches).toHaveLength(8);
  });
});

describe("AppService search, exclusions, and alerts over a live loopback capture", () => {
  test("ignores matching packets, fires aggregated alerts, and serves search RPCs", async () => {
    const { service, outbound, desktop } = setupApp();
    const account = service.addOfflineAccount("Tester");
    expect(account.ok).toBe(true);

    const ignoreRule = service.createFilter(
      ruleInput({
        name: "Drop keep-alives",
        query: "packet:keep_alive",
        color: "teal",
        actions: { highlight: false, alert: "off", capture: "ignore" },
      }),
    );
    expect(ignoreRule.ok).toBe(true);
    const toastRule = service.createFilter(
      ruleInput({
        name: "Keep-alive watcher",
        query: "packet:keep_alive",
        color: "cheese",
        actions: { highlight: true, alert: "toast", capture: "keep" },
      }),
    );
    expect(toastRule.ok).toBe(true);
    const desktopRule = service.createFilter(
      ruleInput({
        name: "Magic number",
        query: "json:7777",
        color: "amber",
        actions: { highlight: false, alert: "desktop", capture: "keep" },
      }),
    );
    expect(desktopRule.ok).toBe(true);
    if (!ignoreRule.ok || !toastRule.ok || !desktopRule.ok) return;
    const ignoreId = ignoreRule.data.filter.id;
    const toastId = toastRule.data.filter.id;
    const desktopId = desktopRule.data.filter.id;

    const { client, serverClient } = await startBackendProxy({ service, openBackends });
    const remote = serverClient as unknown as { write(name: string, data: unknown): void };

    await waitUntil(
      () => outbound.some((message) => message.type === "packetsAdded"),
      6000,
      "initial capture batch",
    );
    await delay(350);
    const capturesBefore = service.getBootstrap().packets.length;
    expect(capturesBefore).toBeGreaterThan(0);
    expect(service.getBootstrap().packets.some((packet) => packet.name === "keep_alive")).toBe(
      false,
    );

    // 1) Ignored keep_alive: skipped before storage, no alert, counters emitted.
    remote.write("keep_alive", { keepAliveId: 4321n });
    await waitUntil(
      () =>
        outbound.some(
          (message) => message.type === "filterIgnored" && message.payload.ignoredPackets >= 1,
        ),
      6000,
      "filterIgnored message",
    );
    await delay(350);
    expect(service.getBootstrap().packets).toHaveLength(capturesBefore);
    expect(service.getBootstrap().packets.some((packet) => packet.name === "keep_alive")).toBe(
      false,
    );
    expect(outbound.some((message) => message.type === "filterAlerts")).toBe(false);

    const beforeEval = service.evaluateFilters();
    expect(beforeEval.ok).toBe(true);
    if (beforeEval.ok) {
      expect(beforeEval.data.ignoredPackets).toBe(1);
      expect(beforeEval.data.ignoredBytes).toBeGreaterThan(0);
      expect(beforeEval.data.results.find((entry) => entry.id === ignoreId)?.packetIds).toEqual([]);
      expect(beforeEval.data.results.find((entry) => entry.id === toastId)?.packetIds).toEqual([]);
      expect(beforeEval.data.results.find((entry) => entry.id === desktopId)?.packetIds).toEqual(
        [],
      );
    }

    // 2) Disable the exclusion, send a matching keep_alive: captured, alerts fire, desktop notified.
    const disabled = service.setFilterEnabled(ignoreId, false);
    expect(disabled.ok).toBe(true);
    remote.write("keep_alive", { keepAliveId: 7777n });
    await waitUntil(
      () =>
        outbound.some(
          (message) =>
            message.type === "filterAlerts" &&
            message.payload.alerts.some((alert) => alert.filterId === toastId) &&
            message.payload.alerts.some((alert) => alert.filterId === desktopId),
        ),
      6000,
      "filterAlerts message",
    );
    await waitUntil(
      () =>
        outbound.some(
          (message) =>
            message.type === "packetsAdded" &&
            message.payload.packets.some((packet) => packet.name === "keep_alive"),
        ),
      6000,
      "captured keep_alive",
    );

    const alerts = outbound
      .filter((message) => message.type === "filterAlerts")
      .flatMap((message) => (message.type === "filterAlerts" ? message.payload.alerts : []));
    const toastHit = alerts.find((alert) => alert.filterId === toastId);
    expect(toastHit).toMatchObject({
      name: "Keep-alive watcher",
      color: "cheese",
      alert: "toast",
      count: 1,
      samples: ["keep_alive"],
    });
    const desktopHit = alerts.find((alert) => alert.filterId === desktopId);
    expect(desktopHit).toMatchObject({
      name: "Magic number",
      color: "amber",
      alert: "desktop",
      count: 1,
      samples: ["keep_alive"],
    });
    expect(desktop).toHaveLength(1);
    expect(desktop[0]?.title).toBe("Cheese filter · Magic number");
    expect(desktop[0]?.body).toContain("1 new packet matches — keep_alive");

    const keepAlive = service.getBootstrap().packets.find((packet) => packet.name === "keep_alive");
    expect(keepAlive).toBeDefined();
    if (!keepAlive) return;
    expect(toastHit?.latestPacketId).toBe(keepAlive.id);
    const detail = service.getPacketDetail(keepAlive.id);
    expect(detail.ok).toBe(true);
    const rawHex = detail.ok ? (detail.data.detail?.preview.rawHex ?? "") : "";
    expect(rawHex.length).toBeGreaterThan(0);

    // 3) searchPackets: content match, metadata match, and invalid query.
    const contentSearch = service.searchPackets("json:7777");
    expect(contentSearch.ok).toBe(true);
    if (contentSearch.ok) {
      expect(contentSearch.data.query).toBe("json:7777");
      const hit = contentSearch.data.matches.find((match) => match.id === keepAlive.id);
      expect(hit?.views).toEqual(["json"]);
      expect(hit?.counts.json).toBeGreaterThanOrEqual(1);
    }
    const metaSearch = service.searchPackets("  packet:keep_alive  ");
    expect(metaSearch.ok).toBe(true);
    if (metaSearch.ok) {
      expect(metaSearch.data.query).toBe("packet:keep_alive");
      expect(metaSearch.data.matches).toEqual([
        { id: keepAlive.id, views: [], counts: { strings: 0, json: 0, hex: 0 } },
      ]);
    }
    const invalidSearch = service.searchPackets("packet:/[/");
    expect(invalidSearch.ok).toBe(false);
    if (!invalidSearch.ok) expect(invalidSearch.error.code).toBe("invalid_query");
    const nonStringSearch = service.searchPackets(42);
    expect(nonStringSearch.ok).toBe(false);

    // 4) getPacketMatches: JSON paths + hex ranges; errors for missing packet/bad query.
    const jsonMatches = service.getPacketMatches(keepAlive.id, "json:7777");
    expect(jsonMatches.ok).toBe(true);
    if (jsonMatches.ok) {
      expect(jsonMatches.data.id).toBe(keepAlive.id);
      expect(jsonMatches.data.query).toBe("json:7777");
      expect(jsonMatches.data.json.length).toBeGreaterThanOrEqual(1);
      expect(jsonMatches.data.json[0]?.part).toBeDefined();
      expect(jsonMatches.data.counts.json).toBe(jsonMatches.data.json.length);
      expect(jsonMatches.data.counts.hex).toBe(0);
    }
    const hexQuery = `hex:${rawHex.slice(0, 2)}`;
    const hexMatches = service.getPacketMatches(keepAlive.id, hexQuery);
    expect(hexMatches.ok).toBe(true);
    if (hexMatches.ok) {
      expect(hexMatches.data.hex[0]).toEqual({ start: 0, end: 1 });
      expect(hexMatches.data.counts.hex).toBeGreaterThanOrEqual(1);
    }
    const missingMatches = service.getPacketMatches(999_999, "json:7777");
    expect(missingMatches.ok).toBe(false);
    if (!missingMatches.ok) expect(missingMatches.error.code).toBe("packet_not_found");
    const invalidMatches = service.getPacketMatches(keepAlive.id, "packet:/[/");
    expect(invalidMatches.ok).toBe(false);
    if (!invalidMatches.ok) expect(invalidMatches.error.code).toBe("invalid_query");
    const badId = service.getPacketMatches("nope", "json:7777");
    expect(badId.ok).toBe(false);
    if (!badId.ok) expect(badId.error.code).toBe("invalid_packet");

    // 5) evaluateFilters includes the newly captured packet for all rules.
    const afterEval = service.evaluateFilters();
    expect(afterEval.ok).toBe(true);
    if (afterEval.ok) {
      const toToast = afterEval.data.results.find((entry) => entry.id === toastId);
      expect(toToast?.packetIds).toContain(keepAlive.id);
      const toDesktop = afterEval.data.results.find((entry) => entry.id === desktopId);
      expect(toDesktop?.packetIds).toContain(keepAlive.id);
      expect(toDesktop?.contentMatches).toBeGreaterThanOrEqual(1);
      const ignoredRule = afterEval.data.results.find((entry) => entry.id === ignoreId);
      expect(ignoredRule?.packetIds).toContain(keepAlive.id);
      expect(afterEval.data.ignoredPackets).toBe(1);
    }

    // 6) Clearing the capture resets ignored counters and cancels queued alerts.
    const cleared = service.clearPackets();
    expect(cleared.ok).toBe(true);
    await waitUntil(
      () =>
        outbound.some(
          (message) => message.type === "filterIgnored" && message.payload.ignoredPackets === 0,
        ),
      3000,
      "ignored counters reset",
    );
    const emptyEval = service.evaluateFilters();
    expect(emptyEval.ok).toBe(true);
    if (emptyEval.ok) {
      expect(emptyEval.data.ignoredPackets).toBe(0);
      expect(emptyEval.data.ignoredBytes).toBe(0);
      expect(emptyEval.data.results.every((entry) => entry.packetIds.length === 0)).toBe(true);
    }

    client.end();
    await service.stopListening();
    await service.dispose();
  });
});
