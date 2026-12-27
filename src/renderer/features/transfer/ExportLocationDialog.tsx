import { readExportDirectoryField } from "@shared/contracts/exports";
import { CircleAlert, Download, FolderOpen } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { Input } from "@/renderer/components/ui/forms/Input";
import { Modal } from "@/renderer/components/ui/overlays/Modal";
import { ModalHeader } from "@/renderer/components/ui/overlays/ModalHeader";
import {
  getPreferredExportDirectory,
  setPreferredExportDirectory,
} from "@/renderer/lib/platform/exportLocation";
import { useAppStore } from "@/renderer/store/appStore";

export interface ExportLocationDialogProps {
  /** Short action title, e.g. "Save capture" or "Export filter". */
  title: string;
  /** What will be written and where it goes. */
  description: string;
  /** Filename or filename pattern shown before confirming. */
  filename: string;
  confirmLabel?: string;
  onClose: () => void;
  /**
   * Called with the chosen absolute folder, or `undefined` for the default
   * Downloads/Cheese folder. Return an error message to keep the popup open,
   * or `null` when the export succeeded.
   */
  onConfirm: (directory: string | undefined) => Promise<string | null>;
}

/**
 * In-app save-location popup shared by every export. Electrobun has no native
 * save dialog, so this lets the user pick or type a folder, then writes the
 * file from main with the same collision-safe naming rules.
 */
export function ExportLocationDialog({
  title,
  description,
  filename,
  confirmLabel = "Export here",
  onClose,
  onConfirm,
}: ExportLocationDialogProps) {
  const pickExportDirectory = useAppStore((state) => state.pickExportDirectory);
  const folderRef = useRef<HTMLInputElement | null>(null);
  const [directory, setDirectory] = useState(() => getPreferredExportDirectory());
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = picking || saving;
  const hasCustomDirectory = directory.trim().length > 0;

  const requestClose = () => {
    if (busy) return;
    onClose();
  };

  const handleBrowse = async () => {
    if (busy) return;
    setError(null);
    setPicking(true);
    const parsed = readExportDirectoryField(directory);
    const result = await pickExportDirectory(
      parsed.ok ? (parsed.directory ?? undefined) : undefined,
    );
    setPicking(false);
    if (!result.ok) {
      setError(result.error.message);
      return;
    }
    if (!result.data.path) return;
    setDirectory(result.data.path);
    setError(null);
  };

  const handleConfirm = async () => {
    if (busy) return;
    const parsed = readExportDirectoryField(directory);
    if (!parsed.ok) {
      setError(parsed.message);
      folderRef.current?.focus();
      return;
    }
    setError(null);
    setSaving(true);
    const failure = await onConfirm(parsed.directory ?? undefined);
    if (failure) {
      setError(failure);
      setSaving(false);
      return;
    }
    setPreferredExportDirectory(parsed.directory);
    onClose();
  };

  return (
    <Modal
      open
      onClose={requestClose}
      labelledBy="export-location-title"
      describedBy="export-location-description"
      initialFocusRef={folderRef}
      layer="top"
      className="max-w-[540px]"
    >
      <div className="relative overflow-hidden">
        <ModalHeader
          eyebrow="Export location"
          title={title}
          titleId="export-location-title"
          description={description}
          descriptionId="export-location-description"
          closeLabel="Close export location dialog"
          onClose={requestClose}
          closeDisabled={busy}
        />

        <div className="flex flex-col gap-3.5 px-5 pb-5 pt-4 sm:px-6 sm:pb-6">
          <div className="flex min-w-0 flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="export-location-folder"
                className="text-[12px] font-medium leading-none text-cream-dim"
              >
                Save to folder
              </label>
              {hasCustomDirectory ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setDirectory("");
                    setError(null);
                    folderRef.current?.focus();
                  }}
                  className="rounded-sm text-[11px] font-medium text-cheese-soft outline-none hover:text-cream focus-visible:ring-2 focus-visible:ring-cheese/50 disabled:pointer-events-none disabled:opacity-50"
                >
                  Use default (Downloads/Cheese)
                </button>
              ) : null}
            </div>

            <div className="flex min-w-0 items-center gap-2">
              <Input
                ref={folderRef}
                id="export-location-folder"
                type="text"
                value={directory}
                maxLength={4096}
                placeholder="Downloads/Cheese (default)"
                autoComplete="off"
                spellCheck={false}
                disabled={busy}
                invalid={Boolean(error)}
                aria-describedby={error ? "export-location-error" : "export-location-folder-hint"}
                onValueChange={(value) => {
                  setDirectory(value);
                  if (error) setError(null);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void handleConfirm();
                  }
                }}
                className="h-9 font-mono text-[12px]"
              />
              <Button
                variant="outline"
                size="sm"
                loading={picking}
                disabled={saving}
                icon={<FolderOpen className="size-3.5" aria-hidden="true" />}
                onClick={() => void handleBrowse()}
                title="Choose a folder with the system folder picker"
                className="h-9"
              >
                {picking ? "Choosing…" : "Browse…"}
              </Button>
            </div>

            <p
              id="export-location-folder-hint"
              className="text-[11.5px] leading-snug text-cream-faint"
            >
              Leave blank to use <span className="font-mono">Downloads/Cheese</span>, or choose any
              folder. Cheese creates the folder if it doesn&apos;t exist.
            </p>
          </div>

          <div className="rounded-lg border border-line/80 bg-surface-2/40 px-3.5 py-2.5">
            <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-cream-faint">
              File
            </p>
            <p
              title={filename}
              className="mt-1 truncate font-mono text-[12px] leading-snug text-cream"
            >
              {filename}
            </p>
            <p className="mt-1 text-[11px] leading-snug text-cream-faint">
              If that file already exists, Cheese adds <span className="font-mono">-2</span>,{" "}
              <span className="font-mono">-3</span>, and so on instead of overwriting it.
            </p>
          </div>

          {error ? (
            <p
              id="export-location-error"
              role="alert"
              className="flex items-start gap-1.5 text-[11.5px] leading-snug text-rose-300"
            >
              <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-words">{error}</span>
            </p>
          ) : null}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-line/70 bg-surface-2/30 px-5 py-3.5 sm:px-6">
          <Button variant="outline" size="sm" onClick={requestClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            loading={saving}
            disabled={picking}
            icon={<Download className="size-3.5" aria-hidden="true" />}
            onClick={() => void handleConfirm()}
            className="min-w-[124px]"
          >
            {saving ? "Saving…" : confirmLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
