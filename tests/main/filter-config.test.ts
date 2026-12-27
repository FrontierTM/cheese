import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { FilterProfile } from "@shared/contracts/models";
import {
  countNonDefaultCaptureDetailLevels,
  createDefaultCaptureDetailLevels,
  detailLevelFor,
  readCaptureDetailLevels,
  sanitizeCaptureDetailLevels,
  withCaptureDetailLevel,
} from "@shared/filters/captureDetail";
import { sanitizeFilterFileState, validateFilterFileShape } from "@shared/filters/filterConfig";
import {
  MAX_FILTER_PROFILES,
  readFilterProfileInput,
  uniqueProfileName,
  validateFilterProfileInput,
} from "@shared/filters/filterProfiles";
import { sanitizeFilterRules } from "@shared/filters/filters";
import { AppService, type OutboundMessage } from "@/main/app/AppService";
import { METADATA_ONLY_ROW_PREVIEW } from "@/main/capture/preview/formatters";
import {
  delay,
  makeTempDir,
  makeFilterRuleInput as ruleInput,
  waitUntil,
} from "../support/helpers";
import { registerTestResources, startBackendProxy } from "../support/testResources";

const { cleanups, openBackends } = registerTestResources();

function setupApp(options: { configWatchIntervalMs?: number } = {}) {
  const root = makeTempDir("filter-config");
  cleanups.push(root);
  const dataDir = join(root, "data");
  const downloadsDir = join(root, "downloads");
  const outbound: OutboundMessage[] = [];
  const service = new AppService({
    dataDir,
    downloadsDir,
    emit: (message) => outbound.push(message),
    now: () => 1_700_000_000_000,
    configWatchIntervalMs: options.configWatchIntervalMs ?? 0,
    joinServerFactory: () => ({
      join(_token, _profile, _serverId, _secret, _publicKey, callback) {
        callback(null);
      },
    }),
  });
  return { root, dataDir, downloadsDir, outbound, service };
}

describe("shared capture detail level helpers", () => {
  test("defaults, sanitizes, validates, and updates per-state direction cells", () => {
    const defaults = createDefaultCaptureDetailLevels();
    expect(detailLevelFor(defaults, "play", "incoming")).toBe("full");
    expect(detailLevelFor(defaults, "login", "outgoing")).toBe("full");
    expect(countNonDefaultCaptureDetailLevels(defaults)).toBe(0);

    const sanitized = sanitizeCaptureDetailLevels({
      play: { incoming: "metadata", outgoing: "not-a-level" },
      login: "nope",
      status: { incoming: "off" },
    });
    expect(sanitized.play).toEqual({ incoming: "metadata", outgoing: "full" });
    expect(sanitized.status).toEqual({ incoming: "off", outgoing: "full" });
    expect(sanitized.login).toEqual({ incoming: "full", outgoing: "full" });
    expect(sanitizeCaptureDetailLevels(null)).toEqual(defaults);

    const metadataIn = withCaptureDetailLevel(defaults, "play", "incoming", "metadata");
    expect(metadataIn.play.incoming).toBe("metadata");
    expect(defaults.play.incoming).toBe("full");
    expect(countNonDefaultCaptureDetailLevels(metadataIn)).toBe(1);

    const read = readCaptureDetailLevels({ play: { incoming: "off" } });
    expect(read?.play).toEqual({ incoming: "off", outgoing: "full" });
    expect(read?.handshaking).toEqual({ incoming: "full", outgoing: "full" });
    expect(readCaptureDetailLevels({ play: { incoming: "loud" } })).toBeNull();
    expect(readCaptureDetailLevels({ play: "off" })).toBeNull();
    expect(readCaptureDetailLevels("nope")).toBeNull();
  });
});

describe("shared filter profile helpers", () => {
  test("normalizes profile inputs, validates names, and generates unique duplicates", () => {
    expect(readFilterProfileInput({ name: "  PvP   triage ", description: "  fast  " })).toEqual({
      name: "PvP triage",
      description: "fast",
    });
    expect(readFilterProfileInput({ name: "Empty" })).toEqual({
      name: "Empty",
      description: "",
    });
    expect(readFilterProfileInput(null)).toBeNull();
    expect(readFilterProfileInput({ name: 3 })).toBeNull();
    expect(readFilterProfileInput({ name: "x", description: 3 })).toBeNull();

    const now = 1_700_000_000_000;
    const defaults = createDefaultCaptureDetailLevels();
    const profile: FilterProfile = {
      id: "p1",
      name: "PvP",
      description: "",
      filters: [],
      hiddenPacketTypes: {},
      detailLevels: defaults,
      createdAt: now,
      updatedAt: now,
    };
    expect(validateFilterProfileInput({ name: "", description: "" }, [profile]).name).toBe(
      "Give this profile a name.",
    );
    expect(validateFilterProfileInput({ name: "pvp", description: "" }, [profile]).name).toBe(
      "A profile with this name already exists.",
    );
    expect(
      validateFilterProfileInput({ name: "PVP", description: "" }, [profile], "p1").name,
    ).toBeUndefined();
    expect(
      validateFilterProfileInput({ name: "x".repeat(60), description: "" }, [profile]).name,
    ).toContain("under 48");
    expect(
      validateFilterProfileInput({ name: "Foo", description: "x".repeat(200) }, [profile])
        .description,
    ).toContain("under 160");
    expect(uniqueProfileName("PvP", [profile])).toBe("PvP copy");
    expect(uniqueProfileName("PvP", [profile, { ...profile, id: "p2", name: "PvP copy" }])).toBe(
      "PvP copy 2",
    );
  });

  test("sanitizes persisted rules, profiles, and filter file snapshots", () => {
    const rules = sanitizeFilterRules([
      {
        id: "r1",
        ...ruleInput({ name: "Chat" }),
        createdAt: 1,
        updatedAt: 2,
      },
      {
        id: "r1",
        ...ruleInput({ name: "Duplicate id" }),
        createdAt: 1,
        updatedAt: 2,
      },
      {
        id: "r2",
        ...ruleInput({ name: "chat" }),
        createdAt: 1,
        updatedAt: 2,
      },
      {
        id: "r3",
        ...ruleInput({ name: "Bad query", query: "pakcet:x" }),
        createdAt: 1,
        updatedAt: 2,
      },
      {
        id: "r4",
        ...ruleInput({
          name: "Bad capture",
          query: "json:x",
          actions: { highlight: false, alert: "off", capture: "ignore" },
        }),
        createdAt: 1,
        updatedAt: 2,
      },
      "nope",
    ]);
    expect(rules.map((rule) => rule.name)).toEqual(["Chat"]);

    const now = 1_700_000_000_000;
    const rawProfile = {
      id: "p1",
      name: "PvP",
      description: "fast",
      filters: [{ id: "r1", ...ruleInput({ name: "Profile chat" }), createdAt: 1, updatedAt: 2 }],
      hiddenPacketTypes: {
        "1.20.4": [{ name: "keep_alive", state: "play", direction: "incoming" }],
        "9.9.9": [{ name: "map_chunk", state: "play", direction: "incoming" }],
      },
      detailLevels: { play: { incoming: "metadata" } },
      createdAt: now,
      updatedAt: now,
    };
    const snapshot = sanitizeFilterFileState(
      {
        filters: [{ id: "top", ...ruleInput({ name: "Top rule" }), createdAt: 1, updatedAt: 2 }],
        recentSearches: ["  packet:keep_alive ", "packet:keep_alive", ""],
        hiddenPacketTypes: {
          "1.20.4": [{ name: "map_chunk", state: "play", direction: "incoming" }],
        },
        detailLevels: { play: { incoming: "off" } },
        profiles: [
          rawProfile,
          { ...rawProfile, id: "p1", name: "Duplicate id" },
          { ...rawProfile, id: "p2", name: "pvp" },
          { ...rawProfile, id: "p3", name: "" },
          { bad: true },
        ],
        activeProfileId: "p1",
      },
      ["1.20.4"],
    );
    expect(snapshot.filters.map((rule) => rule.name)).toEqual(["Top rule"]);
    expect(snapshot.recentSearches).toEqual(["packet:keep_alive"]);
    expect(snapshot.hiddenPacketTypes["9.9.9"]).toBeUndefined();
    expect(snapshot.detailLevels.play.incoming).toBe("off");
    expect(snapshot.profiles).toHaveLength(1);
    expect(snapshot.activeProfileId).toBe("p1");
    // The active profile mirrors the top-level live working configuration.
    expect(snapshot.profiles[0]?.filters.map((rule) => rule.name)).toEqual(["Top rule"]);
    expect(snapshot.profiles[0]?.hiddenPacketTypes["1.20.4"]?.[0]?.name).toBe("map_chunk");
    expect(snapshot.profiles[0]?.detailLevels.play.incoming).toBe("off");
    expect(snapshot.profiles[0]?.detailLevels.play.outgoing).toBe("full");
    expect(sanitizeFilterFileState({ activeProfileId: "missing" }).activeProfileId).toBeNull();
    expect(validateFilterFileShape({ filters: "nope" })).toContain('"filters" must be an array.');
    expect(validateFilterFileShape({ profiles: {} })).toContain('"profiles" must be an array.');
    expect(validateFilterFileShape({ activeProfileId: 3 })).toContain("activeProfileId");
    expect(validateFilterFileShape([])).toContain("JSON object");
    expect(
      validateFilterFileShape({ filters: [], profiles: [], activeProfileId: null }),
    ).toBeNull();
  });
});

describe("AppService filter profiles", () => {
  test("creates, syncs, applies, duplicates, renames, overwrites, deletes, and persists profiles", () => {
    const { service, dataDir, downloadsDir } = setupApp();
    expect(service.createFilter(ruleInput({ name: "Chat" })).ok).toBe(true);
    expect(
      service.setHiddenPacketTypes("1.20.4", [
        { name: "keep_alive", state: "play", direction: "incoming" },
      ]).ok,
    ).toBe(true);
    const metadataIn = withCaptureDetailLevel(
      createDefaultCaptureDetailLevels(),
      "play",
      "incoming",
      "metadata",
    );
    expect(service.setCaptureDetailLevels(metadataIn).ok).toBe(true);

    const pvp = service.createFilterProfile({ name: "  PvP   triage ", description: " fast " });
    expect(pvp.ok).toBe(true);
    if (!pvp.ok) return;
    expect(pvp.data.profile).toMatchObject({ name: "PvP triage", description: "fast" });
    expect(pvp.data.activeProfileId).toBe(pvp.data.profile.id);
    expect(pvp.data.profile.filters.map((rule) => rule.name)).toEqual(["Chat"]);
    expect(pvp.data.profile.hiddenPacketTypes["1.20.4"]).toHaveLength(1);
    expect(pvp.data.profile.detailLevels.play.incoming).toBe("metadata");
    const pvpId = pvp.data.profile.id;

    // Live edits update the active profile automatically.
    expect(service.createFilter(ruleInput({ name: "Big", query: "size:>16kb" })).ok).toBe(true);
    expect(
      service
        .getBootstrap()
        .profiles.find((profile) => profile.id === pvpId)
        ?.filters.map((rule) => rule.name),
    ).toEqual(["Chat", "Big"]);

    // Create a second profile (snapshot of current), then edit live while it is active.
    const quiet = service.createFilterProfile({ name: "Quiet", description: "" });
    expect(quiet.ok).toBe(true);
    if (!quiet.ok) return;
    const quietId = quiet.data.profile.id;
    expect(service.clearHiddenPacketTypes().ok).toBe(true);
    expect(service.setCaptureDetailLevels(createDefaultCaptureDetailLevels()).ok).toBe(true);
    const quietProfile = service.getBootstrap().profiles.find((profile) => profile.id === quietId);
    expect(quietProfile?.hiddenPacketTypes).toEqual({});
    expect(quietProfile?.detailLevels.play.incoming).toBe("full");
    // PvP stayed frozen while inactive.
    const frozenPvp = service.getBootstrap().profiles.find((profile) => profile.id === pvpId);
    expect(frozenPvp?.detailLevels.play.incoming).toBe("metadata");
    expect(frozenPvp?.hiddenPacketTypes["1.20.4"]).toHaveLength(1);

    const activated = service.activateFilterProfile(pvpId);
    expect(activated.ok).toBe(true);
    if (!activated.ok) return;
    expect(activated.data.activeProfileId).toBe(pvpId);
    expect(activated.data.filters.map((rule) => rule.name)).toEqual(["Chat", "Big"]);
    expect(activated.data.hiddenPacketTypes["1.20.4"]).toHaveLength(1);
    expect(activated.data.detailLevels.play.incoming).toBe("metadata");

    // Overwrite an inactive profile with the current working configuration.
    const overwritten = service.overwriteFilterProfile(quietId);
    expect(overwritten.ok).toBe(true);
    if (!overwritten.ok) return;
    expect(overwritten.data.profile.detailLevels.play.incoming).toBe("metadata");
    expect(overwritten.data.profile.hiddenPacketTypes["1.20.4"]).toHaveLength(1);

    const duplicate = service.duplicateFilterProfile(pvpId);
    expect(duplicate.ok).toBe(true);
    if (!duplicate.ok) return;
    expect(duplicate.data.profile.name).toBe("PvP triage copy");
    expect(duplicate.data.activeProfileId).toBe(pvpId);
    const duplicateId = duplicate.data.profile.id;

    const duplicateName = service.duplicateFilterProfile(pvpId);
    expect(duplicateName.ok).toBe(true);
    if (duplicateName.ok) expect(duplicateName.data.profile.name).toBe("PvP triage copy 2");
    const copy2Id = duplicateName.ok ? duplicateName.data.profile.id : "";

    const renamed = service.updateFilterProfile(duplicateId, {
      name: "Renamed profile",
      description: "renamed",
    });
    expect(renamed.ok).toBe(true);
    if (renamed.ok) {
      expect(renamed.data.profile).toMatchObject({
        id: duplicateId,
        name: "Renamed profile",
        description: "renamed",
      });
    }
    const conflict = service.updateFilterProfile(duplicateId, {
      name: "Quiet",
      description: "",
    });
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) expect(conflict.error.code).toBe("invalid_profile");
    const missingUpdate = service.updateFilterProfile("missing", {
      name: "Nope",
      description: "",
    });
    expect(missingUpdate.ok).toBe(false);
    if (!missingUpdate.ok) expect(missingUpdate.error.code).toBe("profile_not_found");

    // Persist and reload.
    const reloaded = new AppService({
      dataDir,
      downloadsDir,
      emit: () => undefined,
      configWatchIntervalMs: 0,
    });
    const bootstrap = reloaded.getBootstrap();
    expect(bootstrap.activeProfileId).toBe(pvpId);
    expect(bootstrap.profiles.map((profile) => profile.name)).toEqual([
      "PvP triage",
      "Quiet",
      "Renamed profile",
      "PvP triage copy 2",
    ]);
    expect(bootstrap.detailLevels.play.incoming).toBe("metadata");
    expect(bootstrap.hiddenPacketTypes["1.20.4"]).toHaveLength(1);

    // Delete an inactive profile, then the active one (live state stays intact).
    expect(service.deleteFilterProfile(copy2Id).ok).toBe(true);
    const deletedActive = service.deleteFilterProfile(pvpId);
    expect(deletedActive.ok).toBe(true);
    if (deletedActive.ok) expect(deletedActive.data.activeProfileId).toBeNull();
    expect(service.getBootstrap().filters.map((rule) => rule.name)).toEqual(["Chat", "Big"]);
    expect(service.getBootstrap().activeProfileId).toBeNull();
    const missingDelete = service.deleteFilterProfile(pvpId);
    expect(missingDelete.ok).toBe(false);
    if (!missingDelete.ok) expect(missingDelete.error.code).toBe("profile_not_found");
  });

  test("validates profile input and enforces the profile limit", () => {
    const { service } = setupApp();
    const malformed = service.createFilterProfile({ name: 3 });
    expect(malformed.ok).toBe(false);
    if (!malformed.ok) expect(malformed.error.code).toBe("invalid_profile");
    const blank = service.createFilterProfile({ name: "   ", description: "" });
    expect(blank.ok).toBe(false);
    if (!blank.ok) expect(blank.error.code).toBe("invalid_profile");

    for (let index = 0; index < MAX_FILTER_PROFILES; index += 1) {
      const result = service.createFilterProfile({
        name: `Profile ${index}`,
        description: "",
      });
      expect(result.ok).toBe(true);
    }
    const overflow = service.createFilterProfile({ name: "Overflow", description: "" });
    expect(overflow.ok).toBe(false);
    if (!overflow.ok) expect(overflow.error.code).toBe("profile_limit");
    const duplicate = service.duplicateFilterProfile(
      service.getBootstrap().profiles[0]?.id ?? "missing",
    );
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) expect(duplicate.error.code).toBe("profile_limit");

    const duplicateName = service.createFilterProfile({ name: "profile 0", description: "" });
    expect(duplicateName.ok).toBe(false);
    if (!duplicateName.ok) expect(duplicateName.error.code).toBe("invalid_profile");

    const missingActivate = service.activateFilterProfile("missing");
    expect(missingActivate.ok).toBe(false);
    if (!missingActivate.ok) expect(missingActivate.error.code).toBe("profile_not_found");
    const missingOverwrite = service.overwriteFilterProfile("missing");
    expect(missingOverwrite.ok).toBe(false);
    if (!missingOverwrite.ok) expect(missingOverwrite.error.code).toBe("profile_not_found");
  });
});

describe("AppService capture detail levels over live loopback", () => {
  test("captures metadata-only packets without payloads and skips off-level traffic", async () => {
    const { service, outbound } = setupApp();
    expect(service.addOfflineAccount("Tester").ok).toBe(true);
    const metadataIn = withCaptureDetailLevel(
      createDefaultCaptureDetailLevels(),
      "play",
      "incoming",
      "metadata",
    );
    const setMetadata = service.setCaptureDetailLevels(metadataIn);
    expect(setMetadata.ok).toBe(true);
    const invalid = service.setCaptureDetailLevels({ play: { incoming: "narration" } });
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.error.code).toBe("invalid_detail_levels");

    const { client, serverClient } = await startBackendProxy({ service, openBackends });
    const remote = serverClient as unknown as {
      write(name: string, data: unknown): void;
      end(): void;
    };

    remote.write("keep_alive", { keepAliveId: 4321n });
    await waitUntil(
      () =>
        service
          .getBootstrap()
          .packets.some((packet) => packet.name === "keep_alive" && packet.metadataOnly === true),
      6000,
      "metadata-only keep_alive",
    );
    const metadataPacket = service
      .getBootstrap()
      .packets.find((packet) => packet.name === "keep_alive" && packet.metadataOnly === true);
    expect(metadataPacket).toBeDefined();
    if (!metadataPacket) return;
    expect(metadataPacket.length).toBeGreaterThan(0);

    const detail = service.getPacketDetail(metadataPacket.id);
    expect(detail.ok).toBe(true);
    if (detail.ok) {
      expect(detail.data.detail?.metadataOnly).toBe(true);
      expect(detail.data.detail?.preview.rawHex).toBe("");
      expect(detail.data.detail?.preview.json).toBe("");
      expect(detail.data.detail?.validation).toBeUndefined();
    }
    const fullJson = service.getPacketFullJson(metadataPacket.id);
    expect(fullJson.ok).toBe(false);
    if (!fullJson.ok) expect(fullJson.error.code).toBe("packet_payload_unavailable");
    const fullHex = service.getPacketFullHex(metadataPacket.id);
    expect(fullHex.ok).toBe(false);
    if (!fullHex.ok) expect(fullHex.error.code).toBe("packet_payload_unavailable");
    const save = await service.savePacket(metadataPacket.id);
    expect(save.ok).toBe(false);
    if (!save.ok) expect(save.error.code).toBe("packet_payload_unavailable");
    const resend = service.resendPacket(metadataPacket.id);
    expect(resend.ok).toBe(false);
    if (!resend.ok) expect(resend.error.code).toBe("packet_payload_unavailable");
    const fieldMap = service.getPacketFieldMap(metadataPacket.id);
    expect(fieldMap.ok).toBe(true);
    if (fieldMap.ok) expect(fieldMap.data.fieldMap).toBeNull();
    const previews = service.getPacketPreviews([metadataPacket.id]);
    expect(previews.ok).toBe(true);
    if (previews.ok) {
      expect(previews.data.previews[0]?.dataPreview).toBe(METADATA_ONLY_ROW_PREVIEW);
    }

    const metadataContentSearch = service.searchPackets("json:4321");
    expect(metadataContentSearch.ok).toBe(true);
    if (metadataContentSearch.ok) {
      expect(metadataContentSearch.data.matches).toEqual([]);
    }
    const metadataSearch = service.searchPackets("metadata-only");
    expect(metadataSearch.ok).toBe(true);
    if (metadataSearch.ok) {
      expect(metadataSearch.data.matches.some((match) => match.id === metadataPacket.id)).toBe(
        true,
      );
    }
    const matches = service.getPacketMatches(metadataPacket.id, "json:4321");
    expect(matches.ok).toBe(true);
    if (matches.ok) {
      expect(matches.data.counts).toEqual({ strings: 0, json: 0, hex: 0 });
      expect(matches.data.json).toEqual([]);
    }

    // Switching to Skip drops new play incoming traffic and counts skipped packets.
    const skipIn = withCaptureDetailLevel(
      createDefaultCaptureDetailLevels(),
      "play",
      "incoming",
      "off",
    );
    expect(service.setCaptureDetailLevels(skipIn).ok).toBe(true);
    const keepAliveCountBefore = service
      .getBootstrap()
      .packets.filter((packet) => packet.name === "keep_alive").length;
    remote.write("keep_alive", { keepAliveId: 7777n });
    await waitUntil(
      () =>
        outbound.some(
          (message) => message.type === "filterIgnored" && message.payload.skippedPackets >= 1,
        ),
      6000,
      "skipped counter update",
    );
    await delay(120);
    expect(
      service.getBootstrap().packets.filter((packet) => packet.name === "keep_alive").length,
    ).toBe(keepAliveCountBefore);
    const evaluated = service.evaluateFilters();
    expect(evaluated.ok).toBe(true);
    if (evaluated.ok) {
      expect(evaluated.data.skippedPackets).toBeGreaterThanOrEqual(1);
      expect(evaluated.data.skippedBytes).toBeGreaterThan(0);
    }

    // Restoring Full detail captures payloads again.
    expect(service.setCaptureDetailLevels(createDefaultCaptureDetailLevels()).ok).toBe(true);
    remote.write("keep_alive", { keepAliveId: 9999n });
    await waitUntil(
      () =>
        service
          .getBootstrap()
          .packets.some((packet) => packet.name === "keep_alive" && !packet.metadataOnly),
      6000,
      "full-detail keep_alive",
    );
    const fullPacket = service
      .getBootstrap()
      .packets.find((packet) => packet.name === "keep_alive" && !packet.metadataOnly);
    expect(fullPacket).toBeDefined();
    if (!fullPacket) return;
    const fullDetail = service.getPacketDetail(fullPacket.id);
    expect(fullDetail.ok).toBe(true);
    if (fullDetail.ok) {
      expect(fullDetail.data.detail?.preview.rawHex.length).toBeGreaterThan(0);
      expect(fullDetail.data.detail?.preview.json).toContain("9999");
    }
    const fullSearch = service.searchPackets("json:9999");
    expect(fullSearch.ok).toBe(true);
    if (fullSearch.ok) {
      expect(fullSearch.data.matches.some((match) => match.id === fullPacket.id)).toBe(true);
    }

    // Clearing resets both ignored and skipped counters.
    expect(service.clearPackets().ok).toBe(true);
    await waitUntil(
      () =>
        outbound.some(
          (message) =>
            message.type === "filterIgnored" &&
            message.payload.ignoredPackets === 0 &&
            message.payload.skippedPackets === 0,
        ),
      3000,
      "counters reset",
    );

    client.end();
    remote.end();
    await service.stopListening();
    await service.dispose();
  });
});

describe("AppService filters.json hot reload", () => {
  test("applies external edits, reports invalid JSON without losing state, and recovers", async () => {
    const { service, dataDir, outbound } = setupApp({ configWatchIntervalMs: 15 });
    const created = service.createFilter(ruleInput({ name: "Initial" }));
    expect(created.ok).toBe(true);
    const initialRuleId = created.ok ? created.data.filter.id : "";

    // Self-writes must not trigger a reload notification.
    await delay(90);
    expect(outbound.some((message) => message.type === "filterConfigReloaded")).toBe(false);
    expect(outbound.some((message) => message.type === "filterConfigReloadError")).toBe(false);

    const defaults = createDefaultCaptureDetailLevels();
    const externalFile = {
      filters: [
        {
          id: "ext-1",
          name: "External rule",
          description: "from disk",
          query: "packet:chat_message",
          color: "mint",
          enabled: true,
          actions: { highlight: true, alert: "toast", capture: "keep" },
          createdAt: 10,
          updatedAt: 20,
        },
      ],
      recentSearches: ["packet:chat_message"],
      hiddenPacketTypes: {
        "1.20.4": [{ name: "keep_alive", state: "play", direction: "incoming" }],
      },
      detailLevels: { ...defaults, play: { incoming: "off", outgoing: "full" } },
      profiles: [
        {
          id: "prof-ext",
          name: "External profile",
          description: "loaded from disk",
          filters: [],
          hiddenPacketTypes: {},
          detailLevels: defaults,
          createdAt: 1,
          updatedAt: 2,
        },
      ],
      activeProfileId: "prof-ext",
    };
    writeFileSync(join(dataDir, "filters.json"), JSON.stringify(externalFile, null, 2), "utf8");
    await waitUntil(
      () => outbound.some((message) => message.type === "filterConfigReloaded"),
      4000,
      "filterConfigReloaded message",
    );
    const reloaded = outbound.find((message) => message.type === "filterConfigReloaded");
    expect(reloaded?.type).toBe("filterConfigReloaded");
    if (reloaded?.type === "filterConfigReloaded") {
      expect(reloaded.payload.filters.map((rule) => rule.name)).toEqual(["External rule"]);
      expect(reloaded.payload.recentSearches).toEqual(["packet:chat_message"]);
      expect(reloaded.payload.detailLevels.play.incoming).toBe("off");
      expect(reloaded.payload.hiddenPacketTypes["1.20.4"]).toHaveLength(1);
      expect(reloaded.payload.profiles).toHaveLength(1);
      expect(reloaded.payload.profiles[0]?.filters.map((rule) => rule.name)).toEqual([
        "External rule",
      ]);
      expect(reloaded.payload.activeProfileId).toBe("prof-ext");
    }
    const afterReload = service.getBootstrap();
    expect(afterReload.filters).toHaveLength(1);
    expect(afterReload.filters[0]?.id).toBe("ext-1");
    expect(afterReload.filters.some((rule) => rule.id === initialRuleId)).toBe(false);
    expect(afterReload.detailLevels.play.incoming).toBe("off");
    expect(afterReload.hiddenPacketTypes["1.20.4"]).toHaveLength(1);
    expect(afterReload.profiles[0]?.name).toBe("External profile");
    expect(afterReload.activeProfileId).toBe("prof-ext");
    const evaluated = service.evaluateFilters();
    expect(evaluated.ok).toBe(true);
    if (evaluated.ok) {
      expect(evaluated.data.results.map((result) => result.id)).toEqual(["ext-1"]);
    }

    // Invalid JSON or wrong top-level field shapes keep the last good state and report once.
    writeFileSync(join(dataDir, "filters.json"), "{ not json", "utf8");
    await waitUntil(
      () => outbound.some((message) => message.type === "filterConfigReloadError"),
      4000,
      "filterConfigReloadError message",
    );
    const errorMessage = outbound.find((message) => message.type === "filterConfigReloadError");
    expect(errorMessage?.type).toBe("filterConfigReloadError");
    if (errorMessage?.type === "filterConfigReloadError") {
      expect(errorMessage.payload.message).toContain("not valid JSON");
    }
    expect(service.getBootstrap().filters.map((rule) => rule.id)).toEqual(["ext-1"]);
    expect(service.getBootstrap().detailLevels.play.incoming).toBe("off");

    const errorsBefore = outbound.filter(
      (message) => message.type === "filterConfigReloadError",
    ).length;
    await delay(80);
    expect(outbound.filter((message) => message.type === "filterConfigReloadError").length).toBe(
      errorsBefore,
    );

    // A valid edit recovers and applies again.
    const recovered = {
      ...externalFile,
      filters: [
        {
          ...externalFile.filters[0],
          id: "ext-2",
          name: "Recovered rule",
        },
      ],
    };
    writeFileSync(join(dataDir, "filters.json"), JSON.stringify(recovered, null, 2), "utf8");
    await waitUntil(
      () => outbound.filter((message) => message.type === "filterConfigReloaded").length >= 2,
      4000,
      "second filterConfigReloaded message",
    );
    expect(service.getBootstrap().filters.map((rule) => rule.name)).toEqual(["Recovered rule"]);
    expect(service.getBootstrap().filters[0]?.id).toBe("ext-2");

    await service.dispose();
  });
});
