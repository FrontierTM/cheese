import {
  type CaptureExportFormat,
  type CaptureImportMode,
  type CaptureImportResult,
  summarizeMcprSessions,
} from "@shared/contracts/captureFiles";
import { captureExportBaseName, replayExportBaseName } from "@shared/contracts/exports";
import { Download, Upload } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { Modal } from "@/renderer/components/ui/overlays/Modal";
import { ModalHeader } from "@/renderer/components/ui/overlays/ModalHeader";
import { ExportLocationDialog } from "@/renderer/features/transfer/ExportLocationDialog";
import { formatCount } from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";
import { useAppStore } from "@/renderer/store/appStore";
import { CaptureExportPanel } from "./CaptureExportPanel";
import { CaptureImportPanel } from "./CaptureImportPanel";

type TransferTab = "export" | "import";

/**
 * Export/import dialog host. Mounted once at App level so an import can switch
 * the main stage to Monitor while the result report stays open.
 */
export function CaptureTransferModalHost() {
  const tab = useAppStore((state) => state.captureTransferTab);
  if (!tab) return null;
  return <CaptureTransferModal key={tab} initialTab={tab} />;
}

function CaptureTransferModal({ initialTab }: { initialTab: TransferTab }) {
  const packets = useAppStore((state) => state.packets);
  const closeCaptureTransfer = useAppStore((state) => state.closeCaptureTransfer);
  const exportCapture = useAppStore((state) => state.exportCapture);
  const pickCaptureFile = useAppStore((state) => state.pickCaptureFile);
  const importCapture = useAppStore((state) => state.importCapture);
  const pushToast = useAppStore((state) => state.pushToast);

  const [tab, setTab] = useState<TransferTab>(initialTab);
  const [format, setFormat] = useState<CaptureExportFormat>("cheese");
  const [selectedSessionId, setSelectedSessionId] = useState<number | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [locationOpen, setLocationOpen] = useState(false);

  const [importMode, setImportMode] = useState<CaptureImportMode>("append");
  const [pickedFile, setPickedFile] = useState<{ path: string; filename: string } | null>(null);
  const [picking, setPicking] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<CaptureImportResult | null>(null);

  const busy = exporting || importing || picking;
  const sessions = useMemo(() => summarizeMcprSessions(packets), [packets]);
  const bestSession = useMemo(
    () => sessions.find((session) => session.recordablePackets > 0) ?? null,
    [sessions],
  );
  const selectedSession =
    sessions.find(
      (session) => session.sessionId === selectedSessionId && session.recordablePackets > 0,
    ) ?? bestSession;
  const metadataOnlyCount = useMemo(
    () => packets.filter((packet) => packet.metadataOnly === true).length,
    [packets],
  );

  const requestClose = () => {
    if (exporting || importing || picking) return;
    closeCaptureTransfer();
  };

  const switchTab = (next: TransferTab) => {
    if (busy || next === tab) return;
    setTab(next);
    setExportError(null);
    setImportError(null);
    setImportResult(null);
    setPickedFile(null);
  };

  const openExportLocation = () => {
    if (exporting) return;
    if (format === "mcpr" && !selectedSession) {
      const message =
        "No session has clientbound login, configuration, or play packets with retained payloads yet.";
      setExportError(message);
      return;
    }
    setExportError(null);
    setLocationOpen(true);
  };

  const handleExport = async (directory: string | undefined): Promise<string | null> => {
    if (exporting) return "Another export is already running.";
    if (format === "mcpr" && !selectedSession) {
      return "No session has clientbound login, configuration, or play packets with retained payloads yet.";
    }
    setExportError(null);
    setExporting(true);
    const result = await exportCapture({
      format,
      ...(format === "mcpr" && selectedSession ? { sessionId: selectedSession.sessionId } : {}),
      ...(directory ? { directory } : {}),
    });
    setExporting(false);
    if (result.ok) {
      closeCaptureTransfer();
      return null;
    }
    setExportError(result.error.message);
    return result.error.message;
  };

  const exportLocationDescription =
    format === "cheese"
      ? `Export all ${formatCount(packets.length)} captured ${packets.length === 1 ? "packet" : "packets"} as a lossless Cheese archive.`
      : `Export session ${selectedSession?.sessionId ?? "?"} (Java ${selectedSession?.version ?? "?"}) as a clientbound ReplayMod replay.`;
  const exportLocationFilename =
    format === "cheese"
      ? `${captureExportBaseName()}.cheese`
      : `${replayExportBaseName(selectedSession?.version ?? "java")}.mcpr`;

  const handlePickFile = async () => {
    if (picking) return;
    setImportError(null);
    setPicking(true);
    const result = await pickCaptureFile();
    setPicking(false);
    if (!result.ok) {
      setImportError(result.error.message);
      return;
    }
    if (!result.data.path) return;
    setImportResult(null);
    setPickedFile({
      path: result.data.path,
      filename: result.data.filename ?? result.data.path,
    });
  };

  const handleImport = async () => {
    if (importing || !pickedFile) return;
    setImportError(null);
    setImporting(true);
    const result = await importCapture({ path: pickedFile.path, mode: importMode });
    setImporting(false);
    if (!result.ok) {
      setImportError(result.error.message);
      return;
    }
    const data = result.data;
    setImportResult(data);
    const formatLabel = data.format === "cheese" ? "Cheese capture" : "ReplayMod replay";
    pushToast({
      kind: "success",
      title: `Imported ${formatCount(data.importedPackets)} ${data.importedPackets === 1 ? "packet" : "packets"}`,
      description: [
        formatLabel,
        `${data.sessionCount} ${data.sessionCount === 1 ? "session" : "sessions"}`,
        data.scope === "clientbound" ? "clientbound only" : null,
        data.replacedPackets > 0 ? `replaced ${formatCount(data.replacedPackets)}` : null,
        data.warnings.length > 0
          ? `${data.warnings.length} warning${data.warnings.length === 1 ? "" : "s"}`
          : null,
      ]
        .filter(Boolean)
        .join(" · "),
    });
  };

  const canExport =
    packets.length > 0 && (format === "cheese" || selectedSession !== null) && !exporting;
  const exportDisabledReason =
    packets.length === 0
      ? "Capture a few packets first."
      : format === "mcpr" && !selectedSession
        ? "No ReplayMod-compatible packets in this capture."
        : undefined;

  const footer = importResult ? (
    <div className="flex items-center justify-end gap-2">
      <Button variant="primary" size="sm" onClick={requestClose}>
        Done
      </Button>
    </div>
  ) : tab === "export" ? (
    <div className="flex items-center justify-end gap-2">
      <Button variant="outline" size="sm" onClick={requestClose} disabled={exporting}>
        Cancel
      </Button>
      <Button
        variant="primary"
        size="sm"
        loading={exporting}
        disabled={!canExport}
        title={exportDisabledReason}
        icon={<Download className="size-3.5" aria-hidden="true" />}
        onClick={openExportLocation}
        className="min-w-[124px]"
      >
        {exporting ? "Exporting…" : "Export"}
      </Button>
    </div>
  ) : (
    <div className="flex items-center justify-end gap-2">
      <Button variant="outline" size="sm" onClick={requestClose} disabled={importing || picking}>
        Cancel
      </Button>
      <Button
        variant="primary"
        size="sm"
        loading={importing}
        disabled={!pickedFile || picking}
        title={!pickedFile ? "Choose a capture file first" : undefined}
        icon={<Upload className="size-3.5" aria-hidden="true" />}
        onClick={() => void handleImport()}
        className="min-w-[124px]"
      >
        {importing ? "Importing…" : "Import"}
      </Button>
    </div>
  );

  return (
    <>
      <Modal
        open
        onClose={requestClose}
        labelledBy="capture-transfer-title"
        describedBy="capture-transfer-description"
        className="max-w-[620px]"
      >
        <div className="relative overflow-hidden">
          <ModalHeader
            eyebrow="Capture files"
            title="Export & import"
            titleId="capture-transfer-title"
            description="Save the whole capture to reopen later, share a ReplayMod replay, or load either file into the packet workbench."
            descriptionId="capture-transfer-description"
            closeLabel="Close capture files dialog"
            onClose={requestClose}
            closeDisabled={exporting || importing || picking}
          />

          <div className="px-5 pt-3 sm:px-6">
            <div
              role="tablist"
              aria-label="Capture file actions"
              className="inline-flex h-9 items-center gap-0.5 rounded-lg border border-line bg-ink/55 p-0.5"
            >
              {(
                [
                  { value: "export", label: "Export", icon: Download },
                  { value: "import", label: "Import", icon: Upload },
                ] as const
              ).map((entry) => {
                const active = tab === entry.value;
                const Icon = entry.icon;
                return (
                  <button
                    key={entry.value}
                    type="button"
                    role="tab"
                    id={`capture-transfer-tab-${entry.value}`}
                    aria-selected={active}
                    aria-controls="capture-transfer-panel"
                    disabled={busy}
                    onClick={() => switchTab(entry.value)}
                    className={cn(
                      "inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-[12.5px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-cheese/50 disabled:pointer-events-none disabled:opacity-50",
                      active
                        ? "bg-surface-4 text-cream shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
                        : "text-cream-dim hover:bg-white/[0.04] hover:text-cream",
                    )}
                  >
                    <Icon
                      className={cn("size-3.5", active ? "text-cheese-soft" : "text-cream-faint")}
                      aria-hidden="true"
                    />
                    {entry.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div
            id="capture-transfer-panel"
            role="tabpanel"
            aria-labelledby={`capture-transfer-tab-${tab}`}
            className="flex flex-col gap-3.5 px-5 pb-5 pt-4 sm:px-6 sm:pb-6"
          >
            {tab === "export" ? (
              <CaptureExportPanel
                format={format}
                sessions={sessions}
                selectedSession={selectedSession}
                packetCount={packets.length}
                metadataOnlyCount={metadataOnlyCount}
                exportError={exportError}
                onFormatChange={(next) => {
                  setFormat(next);
                  setExportError(null);
                }}
                onSessionChange={(next) => {
                  setSelectedSessionId(next);
                  setExportError(null);
                }}
                onClearError={() => setExportError(null)}
              />
            ) : (
              <CaptureImportPanel
                importMode={importMode}
                picking={picking}
                pickedFile={pickedFile}
                importError={importError}
                importResult={importResult}
                packetCount={packets.length}
                onModeChange={(next) => {
                  setImportMode(next);
                  setImportError(null);
                }}
                onPickFile={() => void handlePickFile()}
                onClearError={() => setImportError(null)}
              />
            )}

            <div className="mt-1 border-t border-line/70 pt-3.5">{footer}</div>
          </div>
        </div>
      </Modal>
      {locationOpen ? (
        <ExportLocationDialog
          title={format === "cheese" ? "Save capture" : "Save ReplayMod replay"}
          description={exportLocationDescription}
          filename={exportLocationFilename}
          confirmLabel="Export here"
          onClose={() => setLocationOpen(false)}
          onConfirm={handleExport}
        />
      ) : null}
    </>
  );
}
