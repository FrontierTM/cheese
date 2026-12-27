import {
  ImportJsonModal,
  type ImportJsonResult,
} from "@/renderer/components/ui/overlays/ImportJsonModal";
import { parseFiltersImport } from "@/renderer/lib/filters/filtersUi";
import { formatCount } from "@/renderer/lib/text/format";
import { useAppStore } from "@/renderer/store/appStore";

const IMPORT_MODES = [
  {
    value: "merge",
    label: "Merge with saved filters",
    description: "Keeps your saved filters and adds the imported ones.",
  },
  {
    value: "replace",
    label: "Replace all saved filters",
    description: "Clears the saved list first, then imports the pasted filters.",
  },
] as const;

type ImportMode = (typeof IMPORT_MODES)[number]["value"];

export interface ImportSummary {
  imported: number;
  skipped: string[];
}

export interface ImportFiltersModalProps {
  existingCount: number;
  onClose: () => void;
  onImported: (summary: ImportSummary) => void;
}

/** Paste-and-validate dialog for filters exported with Copy JSON. */
export function ImportFiltersModal({
  existingCount,
  onClose,
  onImported,
}: ImportFiltersModalProps) {
  const importFilters = useAppStore((state) => state.importFilters);

  const handleSubmit = async (text: string, mode: ImportMode): Promise<ImportJsonResult> => {
    const parsed = parseFiltersImport(text);
    if (!parsed.ok) return { ok: false, message: parsed.message };
    const result = await importFilters(parsed.rules, mode);
    if (!result.ok) return { ok: false, message: result.error.message };
    return { ok: true, ...result.data };
  };

  return (
    <ImportJsonModal
      idPrefix="import-filters"
      eyebrow="Filters"
      title="Import filters"
      description="Paste JSON exported from Cheese with Copy JSON or Export JSON. Nothing is applied until you choose Import."
      jsonLabel="Filters JSON"
      rows={8}
      placeholder={'{ "format": "cheese-filters@1", "filters": [ \u2026 ] }'}
      modes={IMPORT_MODES}
      existingCount={existingCount}
      replaceWarning={(count) => (
        <>
          Replaces all {formatCount(count)} saved {count === 1 ? "filter" : "filters"}. This
          can&apos;t be undone.
        </>
      )}
      onClose={onClose}
      onImported={onImported}
      onSubmit={handleSubmit}
      className="max-w-[560px]"
    />
  );
}
