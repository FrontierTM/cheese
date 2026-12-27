import { useState } from "react";
import type { TextExportTarget } from "@/renderer/lib/platform/exportLocation";
import { useAppStore } from "@/renderer/store/appStore";

/**
 * Shared state and confirm handler for the export-location popup used by
 * filters, codecs, and stats text exports.
 */
export function useTextExport() {
  const pushToast = useAppStore((state) => state.pushToast);
  const writeExportFile = useAppStore((state) => state.writeExportFile);
  const [exportTarget, setExportTarget] = useState<TextExportTarget | null>(null);

  const handleExportConfirm = async (directory: string | undefined): Promise<string | null> => {
    if (!exportTarget) return "Nothing is ready to export.";
    const target = exportTarget;
    const result = await writeExportFile({
      baseName: target.baseName,
      extension: target.extension,
      content: target.content,
      ...(directory ? { directory } : {}),
    });
    if (!result.ok) return result.error.message;
    pushToast({
      kind: "success",
      title: target.successTitle,
      description: [target.successDetail, `Saved to ${result.data.path}`]
        .filter(Boolean)
        .join(" · "),
    });
    return null;
  };

  return { exportTarget, setExportTarget, handleExportConfirm };
}
