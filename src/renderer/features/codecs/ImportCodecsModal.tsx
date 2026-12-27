import { CODEC_MANIFEST_EXAMPLE } from "@shared/codecs";
import {
  ImportJsonModal,
  type ImportJsonResult,
} from "@/renderer/components/ui/overlays/ImportJsonModal";
import { parseCodecsImport } from "@/renderer/lib/codecs/codecsUi";
import { formatCount } from "@/renderer/lib/text/format";
import { useAppStore } from "@/renderer/store/appStore";

const IMPORT_MODES = [
  {
    value: "merge",
    label: "Merge with custom codecs",
    description: "Keeps your custom codecs and adds or updates imported ones.",
  },
  {
    value: "replace",
    label: "Replace all custom codecs",
    description: "Clears custom codecs first, then imports the pasted manifest.",
  },
] as const;

type ImportMode = (typeof IMPORT_MODES)[number]["value"];

export interface CodecImportSummary {
  imported: number;
  skipped: string[];
}

export interface ImportCodecsModalProps {
  existingCount: number;
  onClose: () => void;
  onImported: (summary: CodecImportSummary) => void;
}

/** Paste-and-validate dialog for `cheese-codecs@1` manifests. */
export function ImportCodecsModal({ existingCount, onClose, onImported }: ImportCodecsModalProps) {
  const importCodecs = useAppStore((state) => state.importCodecs);

  const handleSubmit = async (text: string, mode: ImportMode): Promise<ImportJsonResult> => {
    const parsed = parseCodecsImport(text);
    if (!parsed.ok) return { ok: false, message: parsed.message };
    const result = await importCodecs(parsed.manifest, mode);
    if (!result.ok) return { ok: false, message: result.error.message };
    return { ok: true, ...result.data };
  };

  return (
    <ImportJsonModal
      idPrefix="import-codecs"
      eyebrow="Codecs"
      title="Import codecs"
      description={
        <>
          Paste a <span className="font-mono text-cream-dim">cheese-codecs@1</span> manifest. Codecs
          are declarative field layouts — no code is executed. Nothing is applied until you choose
          Import.
        </>
      }
      jsonLabel="Codecs JSON"
      rows={10}
      placeholder={'{ "format": "cheese-codecs@1", "codecs": [ \u2026 ] }'}
      example={{ label: "Insert example", text: CODEC_MANIFEST_EXAMPLE }}
      modes={IMPORT_MODES}
      existingCount={existingCount}
      replaceWarning={(count) => (
        <>
          Replaces all {formatCount(count)} custom {count === 1 ? "codec" : "codecs"}. Built-in
          codecs are never removed. This can&apos;t be undone.
        </>
      )}
      onClose={onClose}
      onImported={onImported}
      onSubmit={handleSubmit}
      className="max-w-[600px]"
    />
  );
}
