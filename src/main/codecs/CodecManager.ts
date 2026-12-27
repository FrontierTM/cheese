import type { CustomPayloadDecodeInput, CustomPayloadDecodeOutcome } from "@shared/codecs";
import {
  type CodecCatalogEntry,
  MAX_CUSTOM_CODECS,
  parseCodecManifestInput,
  readCodecDefinition,
  type StoredCustomCodec,
} from "@shared/codecs";
import type { ActionResult } from "@shared/contracts/models";
import { fail, ok } from "@/main/actionResult";
import { CodecStore } from "@/main/storage/AppStorage";
import { CodecService, isBuiltinCodecId } from "./codecService";

/**
 * Owns persisted custom payload codecs and the live codec catalog. Custom
 * codecs are validated, stored, and swapped into the active decoder atomically.
 */
export class CodecManager {
  private readonly store: CodecStore;
  private readonly service: CodecService;
  private customCodecs: StoredCustomCodec[];

  constructor(
    dataDir: string,
    private readonly now: () => number,
  ) {
    this.store = new CodecStore(dataDir);
    this.customCodecs = this.store.list();
    this.service = new CodecService({ custom: this.customCodecs });
  }

  catalog(): CodecCatalogEntry[] {
    return this.service.catalog();
  }

  decode(input: CustomPayloadDecodeInput): CustomPayloadDecodeOutcome | null {
    return this.service.decode(input);
  }

  importCodecs(
    manifest: unknown,
    mode: unknown,
  ): ActionResult<{ codecs: CodecCatalogEntry[]; imported: number; skipped: string[] }> {
    if (mode !== "merge" && mode !== "replace") {
      return fail(
        "invalid_codec",
        "Invalid codec import",
        "Choose whether to merge or replace your custom codecs.",
      );
    }
    const parsed = parseCodecManifestInput(manifest);
    if (!parsed.ok) {
      return fail("invalid_codec", "Invalid codec manifest", parsed.message);
    }

    const working: StoredCustomCodec[] =
      mode === "replace" ? [] : structuredClone(this.customCodecs);
    const skipped: string[] = [];
    let imported = 0;
    const now = this.now();

    parsed.entries.forEach((raw, index) => {
      const label = `Item ${index + 1}`;
      const read = readCodecDefinition(raw);
      if (!read.ok) {
        skipped.push(`${label}: ${read.error}`);
        return;
      }
      const definition = read.codec;
      if (isBuiltinCodecId(definition.id)) {
        skipped.push(`${label} (“${definition.id}”): built-in codec ids are reserved.`);
        return;
      }
      const existingIndex = working.findIndex(
        (entry) => entry.id.toLowerCase() === definition.id.toLowerCase(),
      );
      if (existingIndex >= 0) {
        const existing = working[existingIndex]!;
        working[existingIndex] = {
          ...definition,
          enabled: existing.enabled,
          createdAt: existing.createdAt,
          updatedAt: now,
        };
        imported += 1;
        return;
      }
      if (working.length >= MAX_CUSTOM_CODECS) {
        skipped.push(
          `${label} (“${definition.name}”): codec limit of ${MAX_CUSTOM_CODECS} reached.`,
        );
        return;
      }
      working.push({ ...definition, enabled: true, createdAt: now, updatedAt: now });
      imported += 1;
    });

    if (imported === 0) {
      return fail(
        "no_valid_codecs",
        "No valid codecs to import",
        skipped[0] ?? "The manifest did not contain any valid codecs.",
        skipped.length > 1 ? `${skipped.length - 1} more item(s) were skipped.` : undefined,
      );
    }

    const persisted = this.persistCustomCodecs(working);
    if (!persisted.ok) return persisted;
    return ok({ codecs: persisted.data.codecs, imported, skipped });
  }

  saveCodec(
    input: unknown,
    originalId: unknown = null,
  ): ActionResult<{ codecs: CodecCatalogEntry[]; codec: CodecCatalogEntry }> {
    let sourceId: string | null = null;
    if (originalId !== undefined && originalId !== null) {
      if (typeof originalId !== "string" || !originalId.trim()) {
        return fail("invalid_codec", "Invalid codec", "The original codec identifier is invalid.");
      }
      sourceId = originalId.trim();
    }

    const read = readCodecDefinition(input);
    if (!read.ok) {
      return fail("invalid_codec", "Invalid codec", read.error);
    }
    const definition = read.codec;
    if (isBuiltinCodecId(definition.id)) {
      return fail(
        "codec_readonly",
        "Built-in codec",
        "Built-in codec ids are reserved. Choose another id for your custom codec.",
      );
    }

    const now = this.now();
    const targetId = definition.id.toLowerCase();
    const working = structuredClone(this.customCodecs);
    if (sourceId) {
      const index = working.findIndex((entry) => entry.id.toLowerCase() === sourceId.toLowerCase());
      if (index < 0) {
        return fail("codec_not_found", "Codec not found", "That custom codec no longer exists.");
      }
      const collision = working.some(
        (entry, entryIndex) => entryIndex !== index && entry.id.toLowerCase() === targetId,
      );
      if (collision) {
        return fail(
          "codec_exists",
          "Codec ID already exists",
          `A custom codec with the id “${definition.id}” already exists.`,
        );
      }
      const existing = working[index]!;
      working[index] = {
        ...definition,
        enabled: existing.enabled,
        createdAt: existing.createdAt,
        updatedAt: now,
      };
    } else {
      if (working.some((entry) => entry.id.toLowerCase() === targetId)) {
        return fail(
          "codec_exists",
          "Codec ID already exists",
          `A custom codec with the id “${definition.id}” already exists. Edit it instead.`,
        );
      }
      if (working.length >= MAX_CUSTOM_CODECS) {
        return fail(
          "codec_limit",
          "Codec limit reached",
          `Cheese supports up to ${MAX_CUSTOM_CODECS} custom codecs. Delete one before adding another.`,
        );
      }
      working.push({ ...definition, enabled: true, createdAt: now, updatedAt: now });
    }

    const persisted = this.persistCustomCodecs(working);
    if (!persisted.ok) return persisted;
    const codecs = persisted.data.codecs;
    const codec = codecs.find(
      (entry) => entry.source === "custom" && entry.id.toLowerCase() === targetId,
    );
    if (!codec) {
      return fail(
        "codec_save_failed",
        "Could not save codec",
        "The saved codec could not be read back.",
      );
    }
    return ok({ codecs, codec });
  }

  deleteCodec(id: unknown): ActionResult<{ codecs: CodecCatalogEntry[] }> {
    if (typeof id !== "string" || !id) {
      return fail("invalid_codec", "Invalid codec", "The codec identifier is invalid.");
    }
    if (isBuiltinCodecId(id)) {
      return fail(
        "codec_readonly",
        "Built-in codec",
        "Built-in codecs cannot be deleted. Import a custom codec for the same channel to override it.",
      );
    }
    const index = this.customCodecs.findIndex(
      (entry) => entry.id.toLowerCase() === id.toLowerCase(),
    );
    if (index < 0) {
      return fail("codec_not_found", "Codec not found", "That custom codec no longer exists.");
    }
    const next = this.customCodecs.filter((_, entryIndex) => entryIndex !== index);
    return this.persistCustomCodecs(next);
  }

  setCodecEnabled(id: unknown, enabled: unknown): ActionResult<{ codecs: CodecCatalogEntry[] }> {
    if (typeof id !== "string" || !id) {
      return fail("invalid_codec", "Invalid codec", "The codec identifier is invalid.");
    }
    if (typeof enabled !== "boolean") {
      return fail("invalid_codec", "Invalid codec", "The enabled state must be true or false.");
    }
    if (isBuiltinCodecId(id)) {
      return fail(
        "codec_readonly",
        "Built-in codec",
        "Built-in codecs are always active. Import a custom codec for the same channel to override one.",
      );
    }
    const index = this.customCodecs.findIndex(
      (entry) => entry.id.toLowerCase() === id.toLowerCase(),
    );
    if (index < 0) {
      return fail("codec_not_found", "Codec not found", "That custom codec no longer exists.");
    }
    const now = this.now();
    const next = this.customCodecs.map((entry, entryIndex) =>
      entryIndex === index ? { ...entry, enabled, updatedAt: now } : entry,
    );
    return this.persistCustomCodecs(next);
  }

  private persistCustomCodecs(
    next: StoredCustomCodec[],
  ): ActionResult<{ codecs: CodecCatalogEntry[] }> {
    let saved: StoredCustomCodec[];
    try {
      saved = this.store.saveAll(next);
    } catch (error) {
      return fail(
        "codec_save_failed",
        "Could not save codecs",
        "Cheese could not write your custom codecs to app data.",
        "Check that the app data folder is writable, then try again.",
        error instanceof Error ? error.message : String(error),
      );
    }
    this.customCodecs = saved;
    this.service.setCustom(saved);
    return ok({ codecs: this.service.catalog() });
  }
}
