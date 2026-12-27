import {
  CODEC_MANIFEST_EXAMPLE,
  CODEC_MANIFEST_FORMAT,
  type CodecCatalogEntry,
  MAX_CUSTOM_CODECS,
} from "@shared/codecs";
import { codecExportBaseName, codecsExportBaseName } from "@shared/contracts/exports";
import { Braces, Copy, Download, Plus, TriangleAlert, Upload, X } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { IconButton } from "@/renderer/components/ui/actions/IconButton";
import { PanelHeader } from "@/renderer/components/ui/layout/Card";
import { PageHeader } from "@/renderer/components/ui/layout/PageHeader";
import { CodecBuilderModal } from "@/renderer/features/codecs/builder/CodecBuilderModal";
import { STATS_CARD } from "@/renderer/features/monitor/stats/StatsUi";
import { ExportLocationDialog } from "@/renderer/features/transfer/ExportLocationDialog";
import { buildCodecsExport } from "@/renderer/lib/codecs/codecsUi";
import { useTextExport } from "@/renderer/lib/hooks/useTextExport";
import { copyToClipboard } from "@/renderer/lib/platform/clipboard";
import { formatCount } from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";
import { useAppStore } from "@/renderer/store/appStore";
import { CodecCard } from "./CodecCard";
import { CodecReferenceCard } from "./CodecReferenceCard";
import { ImportCodecsModal } from "./ImportCodecsModal";

/**
 * Codecs page: inspect built-in and custom declarative payload codecs, build
 * and edit custom codecs in a form modal, import or export `cheese-codecs@1`
 * manifests, and enable/disable or delete custom codecs.
 */
export function CodecsView() {
  const codecs = useAppStore((state) => state.codecs);
  const deleteCodec = useAppStore((state) => state.deleteCodec);
  const setCodecEnabled = useAppStore((state) => state.setCodecEnabled);
  const pushToast = useAppStore((state) => state.pushToast);
  const { exportTarget, setExportTarget, handleExportConfirm } = useTextExport();

  const [importOpen, setImportOpen] = useState(false);
  const [importReport, setImportReport] = useState<string[] | null>(null);
  const [pendingToggleIds, setPendingToggleIds] = useState<ReadonlySet<string>>(new Set());
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [builder, setBuilder] = useState<{ codec: CodecCatalogEntry | null } | null>(null);

  const builtins = useMemo(() => codecs.filter((codec) => codec.builtin), [codecs]);
  const customCodecs = useMemo(() => codecs.filter((codec) => !codec.builtin), [codecs]);
  const enabledCustom = customCodecs.filter((codec) => codec.enabled).length;
  const atCustomLimit = customCodecs.length >= MAX_CUSTOM_CODECS;

  const statsLine = `${formatCount(builtins.length)} built-in · ${formatCount(customCodecs.length)} custom · ${formatCount(enabledCustom)} custom enabled`;

  const handleCopyAll = async () => {
    const copied = await copyToClipboard(buildCodecsExport(codecs));
    if (copied) {
      pushToast({
        kind: "success",
        title: "Custom codecs copied as JSON",
        description: `${customCodecs.length} ${customCodecs.length === 1 ? "codec" : "codecs"} · ${CODEC_MANIFEST_FORMAT}`,
      });
      return;
    }
    pushToast({
      kind: "error",
      title: "Couldn't copy codecs",
      description: "Cheese couldn't write to the clipboard. Try again.",
    });
  };

  const handleCopyExample = async () => {
    const copied = await copyToClipboard(`${CODEC_MANIFEST_EXAMPLE}\n`);
    if (copied) {
      pushToast({
        kind: "success",
        title: "Codec example copied",
        description: `A starter manifest in ${CODEC_MANIFEST_FORMAT} format.`,
      });
      return;
    }
    pushToast({
      kind: "error",
      title: "Couldn't copy example",
      description: "Cheese couldn't write to the clipboard. Try again.",
    });
  };

  const handleExportAll = () => {
    if (customCodecs.length === 0) return;
    const baseName = codecsExportBaseName();
    setExportTarget({
      title: "Save codecs",
      description: `Export all ${formatCount(customCodecs.length)} custom ${customCodecs.length === 1 ? "codec" : "codecs"} as a ${CODEC_MANIFEST_FORMAT} JSON file.`,
      filename: `${baseName}.json`,
      baseName,
      extension: "json",
      content: buildCodecsExport(codecs),
      successTitle: `Exported ${formatCount(customCodecs.length)} custom ${customCodecs.length === 1 ? "codec" : "codecs"}`,
      successDetail: CODEC_MANIFEST_FORMAT,
      confirmLabel: "Export here",
    });
  };

  const handleExportOne = (codec: CodecCatalogEntry) => {
    if (codec.builtin || codec.source !== "custom") return;
    const baseName = codecExportBaseName(codec.id);
    setExportTarget({
      title: "Save codec",
      description: `Export "${codec.name}" as a ${CODEC_MANIFEST_FORMAT} JSON file you can import on another setup.`,
      filename: `${baseName}.json`,
      baseName,
      extension: "json",
      content: buildCodecsExport([codec]),
      successTitle: "Codec exported",
      successDetail: codec.name,
      confirmLabel: "Export here",
    });
  };

  const handleToggle = async (codec: CodecCatalogEntry, enabled: boolean) => {
    setPendingToggleIds((prev) => new Set(prev).add(codec.id));
    await setCodecEnabled(codec.id, enabled);
    setPendingToggleIds((prev) => {
      const next = new Set(prev);
      next.delete(codec.id);
      return next;
    });
  };

  const handleDelete = async (codec: CodecCatalogEntry) => {
    if (deletingId !== null) return;
    setDeletingId(codec.id);
    const result = await deleteCodec(codec.id);
    setDeletingId(null);
    if (result.ok) {
      pushToast({ kind: "success", title: "Codec deleted", description: codec.name });
      return;
    }
    pushToast({
      kind: "error",
      title: "Couldn't delete codec",
      description: result.error.message,
    });
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-3 p-3">
        <PageHeader
          sectionLabel="Codecs overview"
          icon={Braces}
          title="Mod codecs"
          meta={statsLine}
          description="Decode custom payload bodies by channel. Decoded fields appear in JSON, content search, and saved packets."
          actions={
            <>
              <Button
                variant="primary"
                size="sm"
                icon={<Plus className="size-3.5" aria-hidden="true" />}
                disabled={atCustomLimit}
                title={
                  atCustomLimit
                    ? `Custom codec limit of ${MAX_CUSTOM_CODECS} reached — delete one first`
                    : "Build a new custom codec"
                }
                onClick={() => setBuilder({ codec: null })}
              >
                New codec
              </Button>
              <Button
                variant="outline"
                size="sm"
                icon={<Upload className="size-3.5" aria-hidden="true" />}
                onClick={() => setImportOpen(true)}
              >
                Import codecs
              </Button>
              <Button
                variant="outline"
                size="sm"
                icon={<Copy className="size-3.5" aria-hidden="true" />}
                disabled={customCodecs.length === 0}
                onClick={() => void handleCopyAll()}
                title={
                  customCodecs.length === 0
                    ? "Import a custom codec before exporting"
                    : "Copy all custom codecs as a cheese-codecs@1 manifest"
                }
              >
                Copy JSON
              </Button>
              <Button
                variant="outline"
                size="sm"
                icon={<Download className="size-3.5" aria-hidden="true" />}
                disabled={customCodecs.length === 0}
                onClick={handleExportAll}
                title={
                  customCodecs.length === 0
                    ? "Import a custom codec before exporting"
                    : "Choose a location and export all custom codecs as JSON"
                }
              >
                Export JSON
              </Button>
              <Button
                variant="outline"
                size="sm"
                icon={<Copy className="size-3.5" aria-hidden="true" />}
                onClick={() => void handleCopyExample()}
              >
                Copy example
              </Button>
            </>
          }
        />

        {importReport ? (
          <section
            aria-label="Import report"
            className="flex items-start gap-2.5 rounded-lg border border-amber-400/25 bg-amber-400/[0.06] px-3.5 py-2.5 text-[11.5px] leading-relaxed text-amber-100/90"
          >
            <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-amber-300" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="font-medium text-amber-100">
                Some imported codecs were skipped ({importReport.length})
              </p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                {importReport.map((reason) => (
                  <li key={reason} className="break-words">
                    {reason}
                  </li>
                ))}
              </ul>
            </div>
            <IconButton
              label="Dismiss import report"
              title="Dismiss"
              icon={<X className="size-3.5" aria-hidden="true" />}
              onClick={() => setImportReport(null)}
              className="-mr-1 -mt-1 text-amber-200/80 hover:bg-amber-400/10 hover:text-amber-100"
            />
          </section>
        ) : null}

        <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_420px]">
          <div className="flex min-w-0 flex-col gap-3">
            <section aria-label="Custom codecs" className={cn(STATS_CARD, "flex min-w-0 flex-col")}>
              <PanelHeader
                icon={Braces}
                tone="sky"
                title="Custom codecs"
                badge={
                  <span className="inline-flex h-6 shrink-0 items-center rounded-full border border-line bg-surface-2 px-2 font-mono text-[10.5px] tabular-nums text-cream-dim">
                    {formatCount(customCodecs.length)} of {MAX_CUSTOM_CODECS} slots used
                  </span>
                }
                description="One custom codec can override a built-in codec for the same channel."
              />

              {customCodecs.length === 0 ? (
                <div className="flex flex-col items-center justify-center px-6 py-10 text-center">
                  <span
                    className="inline-flex size-11 items-center justify-center rounded-xl border border-line-strong/70 bg-surface-2 text-sky-300"
                    aria-hidden="true"
                  >
                    <Braces className="size-5" />
                  </span>
                  <h4 className="mt-3 text-[14px] font-semibold tracking-[-0.01em] text-cream">
                    No custom codecs yet
                  </h4>
                  <p className="mt-1 max-w-[430px] text-[12px] leading-relaxed text-cream-dim">
                    Build a codec field by field or import a declarative manifest that maps modded
                    payload channels to field layouts. Use the example as a starting point or copy
                    one from a server&apos;s mod developer.
                  </p>
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                    <Button
                      variant="primary"
                      size="sm"
                      icon={<Plus className="size-3.5" aria-hidden="true" />}
                      onClick={() => setBuilder({ codec: null })}
                    >
                      New codec
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      icon={<Upload className="size-3.5" aria-hidden="true" />}
                      onClick={() => setImportOpen(true)}
                    >
                      Import codecs
                    </Button>
                  </div>
                </div>
              ) : (
                <ul className="flex flex-col gap-2 p-3">
                  {customCodecs.map((codec) => (
                    <li key={codec.id}>
                      <CodecCard
                        codec={codec}
                        toggling={pendingToggleIds.has(codec.id)}
                        deleting={deletingId === codec.id}
                        onToggle={(enabled) => void handleToggle(codec, enabled)}
                        onEdit={() => setBuilder({ codec })}
                        onExport={() => handleExportOne(codec)}
                        onDelete={() => void handleDelete(codec)}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section
              aria-label="Built-in codecs"
              className={cn(STATS_CARD, "flex min-w-0 flex-col")}
            >
              <PanelHeader
                icon={Braces}
                title="Built-in codecs"
                badge={
                  <span className="inline-flex h-6 shrink-0 items-center rounded-full border border-line bg-surface-2 px-2 font-mono text-[10.5px] tabular-nums text-cream-dim">
                    {formatCount(builtins.length)} active
                  </span>
                }
                description="Shipped with Cheese using the same safe declarative field schema."
              />
              <ul className="flex flex-col gap-2 p-3">
                {builtins.map((codec) => (
                  <li key={codec.id}>
                    <CodecCard codec={codec} />
                  </li>
                ))}
              </ul>
            </section>
          </div>

          <CodecReferenceCard onCopyExample={() => void handleCopyExample()} />
        </div>

        <p className="px-1 pb-1 text-center text-[11px] leading-relaxed text-cream-faint">
          Codecs are declarative data decoders — Cheese never runs JavaScript from a manifest.
          Decoding is bounded and applies to newly captured payloads; forwarded bytes are never
          changed.
        </p>
      </div>

      {importOpen ? (
        <ImportCodecsModal
          existingCount={customCodecs.length}
          onClose={() => setImportOpen(false)}
          onImported={(summary) => {
            setImportOpen(false);
            setImportReport(summary.skipped.length > 0 ? summary.skipped : null);
            pushToast({
              kind: "success",
              title: `Imported ${formatCount(summary.imported)} ${summary.imported === 1 ? "codec" : "codecs"}`,
              description:
                summary.skipped.length > 0 ? `${summary.skipped.length} skipped` : undefined,
            });
          }}
        />
      ) : null}

      {builder ? (
        <CodecBuilderModal
          key={builder.codec?.id ?? "new-codec"}
          codec={builder.codec}
          onClose={() => setBuilder(null)}
          onSaved={({ codec, created }) => {
            setBuilder(null);
            pushToast({
              kind: "success",
              title: created ? "Codec created" : "Codec updated",
              description: codec.name,
            });
          }}
        />
      ) : null}

      {exportTarget ? (
        <ExportLocationDialog
          title={exportTarget.title}
          description={exportTarget.description}
          filename={exportTarget.filename}
          confirmLabel={exportTarget.confirmLabel}
          onClose={() => setExportTarget(null)}
          onConfirm={handleExportConfirm}
        />
      ) : null}
    </div>
  );
}
