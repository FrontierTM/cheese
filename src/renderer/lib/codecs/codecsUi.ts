import {
  CODEC_MANIFEST_FORMAT,
  type CodecCatalogEntry,
  type CodecFieldSpec,
  parseCodecManifestInput,
  stripCodecForExport,
} from "@shared/codecs";

/** Build a `cheese-codecs@1` export containing the custom codecs only. */
export function buildCodecsExport(codecs: readonly CodecCatalogEntry[]): string {
  return `${JSON.stringify(
    {
      format: CODEC_MANIFEST_FORMAT,
      exportedAt: new Date().toISOString(),
      codecs: codecs.filter((codec) => codec.source === "custom").map(stripCodecForExport),
    },
    null,
    2,
  )}\n`;
}

/** Client-side JSON/shape check; detailed field validation happens in main. */
export function parseCodecsImport(
  text: string,
): { ok: true; manifest: string } | { ok: false; message: string } {
  const trimmed = text.trim();
  if (!trimmed) return { ok: false, message: "Paste a codec manifest or the example first." };
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return {
      ok: false,
      message: "That is not valid JSON. Paste a codec manifest in cheese-codecs@1 format.",
    };
  }
  const shape = parseCodecManifestInput(parsed);
  if (!shape.ok) return { ok: false, message: shape.message };
  return { ok: true, manifest: trimmed };
}

/** Compact one-line field description for codec cards. */
export function describeCodecField(field: CodecFieldSpec, maxDepth = 2): string {
  const name = field.name ? `${field.name}: ` : "";
  switch (field.type) {
    case "array": {
      const count = typeof field.count === "number" ? field.count : (field.count ?? "varint");
      const item = field.of ? describeCodecField(field.of, Math.max(0, maxDepth - 1)) : "?";
      return `${name}array[${count}] of ${item}`;
    }
    case "struct": {
      const names = (field.fields ?? [])
        .slice(0, maxDepth > 0 ? 3 : 0)
        .map((entry) => entry.name ?? "?")
        .join(", ");
      const extra = (field.fields?.length ?? 0) > 3 ? ", …" : "";
      return `${name}struct { ${names}${extra} }`;
    }
    case "optional":
      return `${name}optional ${field.of ? describeCodecField(field.of, Math.max(0, maxDepth - 1)) : "?"}`;
    case "switch":
      return `${name}switch on ${field.on ?? "?"} (${Object.keys(field.cases ?? {}).length} cases)`;
    case "bytes":
      return `${name}bytes[${typeof field.count === "number" ? field.count : (field.count ?? "?")}]`;
    default:
      return `${name}${field.type}${field.endian === "le" ? " (le)" : ""}`;
  }
}
