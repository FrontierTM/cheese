import type { ExportTextExtension } from "@shared/contracts/exports";

/**
 * Session-scoped memory of the last folder chosen in the export-location
 * popup. Empty string means the default Downloads/Cheese location.
 */
let preferredExportDirectory = "";

/** Prepared text export shown in the shared location popup. */
export interface TextExportTarget {
  /** Short action title, e.g. "Save filters". */
  title: string;
  description: string;
  filename: string;
  baseName: string;
  extension: ExportTextExtension;
  content: string;
  successTitle: string;
  successDetail?: string;
  /** Label for the confirm button; defaults to the dialog's "Export here". */
  confirmLabel?: string;
}

export function getPreferredExportDirectory(): string {
  return preferredExportDirectory;
}

export function setPreferredExportDirectory(directory: string | null | undefined): void {
  preferredExportDirectory = directory?.trim() ?? "";
}
