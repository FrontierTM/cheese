import type {
  ByteRange,
  ContentView,
  JsonMatch,
  JsonPathSegment,
  PacketDetail,
  PacketFieldMap,
} from "@shared/contracts/models";
import { type ByteFieldLocation, formatHexOffset } from "@shared/protocol/fieldMap";
import { Check, CircleAlert, Copy, Link, LinkOff, TriangleAlert, X } from "lucide-react";
import { useMemo, useState } from "react";
import { HexCodeView } from "@/renderer/components/ui/viewers/hex/HexCodeView";
import {
  type JsonTreeLinkedField,
  JsonTreeView,
} from "@/renderer/components/ui/viewers/json/JsonTreeView";
import { StringsCodeView } from "@/renderer/components/ui/viewers/StringsCodeView";
import { useCopyFeedback } from "@/renderer/lib/hooks/useCopyFeedback";
import { cn } from "@/renderer/lib/ui/cn";
import { useAppStore } from "@/renderer/store/appStore";
import type { FieldLink, FieldMapStatus } from "./usePacketFieldLink";

export type PreviewTab = "hex" | "json" | "strings";

const PANE_BUTTON =
  "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg border px-2 text-[11.5px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-cheese/50 disabled:pointer-events-none disabled:opacity-40";
const PANE_BUTTON_NEUTRAL =
  "border-line/80 bg-surface-2/60 text-cream-dim hover:border-line-strong hover:bg-surface-2 hover:text-cream";

function PreviewEmpty({ text, compact = false }: { text: string; compact?: boolean }) {
  return (
    <div
      className={cn(
        "flex min-h-0 flex-1 flex-col items-center justify-center px-6 text-center",
        !compact && "border-t border-line/60",
      )}
    >
      <p className="text-[13px] text-cream-dim">{text}</p>
    </div>
  );
}

function FieldLinkChip({
  link,
  fieldMapStatus,
  onClearLink,
}: {
  link: FieldLink | null;
  fieldMapStatus: FieldMapStatus;
  onClearLink: () => void;
}) {
  if (link) {
    const length = link.range.end - link.range.start;
    return (
      <span
        title={`${link.label} · bytes ${formatHexOffset(link.range.start)}–${formatHexOffset(
          link.range.end - 1,
        )} (${length} ${length === 1 ? "byte" : "bytes"})`}
        className={cn(
          "inline-flex h-6 min-w-0 items-center gap-1.5 rounded-md border px-1.5 font-mono text-[10.5px]",
          link.pinned
            ? "border-sky-400/35 bg-sky-400/10 text-sky-100"
            : "border-line bg-surface-2/70 text-cream-dim",
        )}
      >
        <Link className="size-3 shrink-0 text-sky-300" aria-hidden="true" />
        <span className="truncate text-[11px] font-medium">{link.label}</span>
        <span className="hidden shrink-0 text-[10px] text-cream-faint sm:inline">
          {formatHexOffset(link.range.start)}–{formatHexOffset(link.range.end - 1)}
        </span>
        {link.pinned ? (
          <button
            type="button"
            onClick={onClearLink}
            aria-label="Clear linked field"
            title="Clear linked field"
            className="inline-flex size-4 shrink-0 items-center justify-center rounded text-cream-dim outline-none transition-colors hover:bg-white/[0.08] hover:text-cream focus-visible:ring-2 focus-visible:ring-cheese/50"
          >
            <X className="size-3" aria-hidden="true" />
          </button>
        ) : null}
      </span>
    );
  }
  if (fieldMapStatus === "loading") {
    return (
      <span className="hidden truncate text-[10.5px] text-cream-faint md:inline">
        Mapping decoded fields…
      </span>
    );
  }
  if (fieldMapStatus === "unavailable") {
    return (
      <span className="hidden truncate text-[10.5px] text-cream-faint md:inline">
        Field map unavailable for this packet
      </span>
    );
  }
  return (
    <span
      title="Hover bytes or fields to link Hex ↔ JSON; click a byte or field to pin it"
      className="hidden min-w-0 truncate text-[10.5px] text-cream-faint md:inline"
    >
      Hover bytes or fields to link
    </span>
  );
}

export function PreviewPane({
  tab,
  detail,
  hexMatches,
  stringMatches,
  jsonMatches,
  matchIndexByView,
  fieldMap,
  fieldMapStatus,
  splitLinked,
  onToggleSplit,
  activeLink,
  linkedField,
  hexScrollRequest,
  onByteHoverField,
  onBytePinField,
  onJsonFieldHover,
  onJsonFieldPin,
  onClearLink,
}: {
  tab: PreviewTab;
  detail: PacketDetail;
  hexMatches: readonly ByteRange[];
  stringMatches: readonly ByteRange[];
  jsonMatches: readonly JsonMatch[];
  matchIndexByView: Record<ContentView, number | null>;
  fieldMap: PacketFieldMap | null;
  fieldMapStatus: FieldMapStatus;
  splitLinked: boolean;
  onToggleSplit: () => void;
  activeLink: FieldLink | null;
  linkedField: JsonTreeLinkedField | null;
  hexScrollRequest: { id: number; byte: number } | null;
  onByteHoverField: (location: ByteFieldLocation | null, byteIndex: number | null) => void;
  onBytePinField: (location: ByteFieldLocation) => void;
  onJsonFieldHover: (path: JsonPathSegment[] | null) => void;
  onJsonFieldPin: (path: JsonPathSegment[]) => void;
  onClearLink: () => void;
}) {
  const pushToast = useAppStore((state) => state.pushToast);
  const { copyState: copied, copy } = useCopyFeedback(1800);
  const [fullJson, setFullJson] = useState<{ detailId: number; text: string } | null>(null);
  const [fullHex, setFullHex] = useState<{ detailId: number; hexDump: string } | null>(null);

  const preview = detail.preview;
  const config =
    tab === "hex"
      ? {
          text: preview.hexDump,
          empty: "This packet has no payload bytes.",
        }
      : tab === "json"
        ? {
            text: preview.json,
            empty: "No decoded fields are available for this packet.",
          }
        : {
            text: preview.strings,
            empty: "No printable characters were found in this payload.",
          };

  const fullJsonLoaded = tab === "json" && fullJson?.detailId === detail.id;
  const fullHexLoaded = tab === "hex" && fullHex?.detailId === detail.id;
  const activeText =
    tab === "hex"
      ? fullHex && fullHex.detailId === detail.id
        ? fullHex.hexDump
        : config.text
      : tab === "json" && fullJson && fullJson.detailId === detail.id
        ? fullJson.text
        : config.text;

  const lineCount = useMemo(() => (activeText ? activeText.split("\n").length : 0), [activeText]);
  const canSplit = tab === "hex" || tab === "json";

  const handleCopy = async () => {
    if (!activeText) return;
    const ok = await copy(activeText);
    if (!ok) {
      pushToast({
        kind: "error",
        title: "Couldn't copy to clipboard",
        description: "Select the text and copy it manually instead.",
      });
    }
  };

  const hexViewer = preview.hexDump ? (
    <HexCodeView
      key={detail.id}
      packetId={detail.id}
      rawHex={preview.rawHex}
      truncated={preview.hexTruncated}
      matches={hexMatches}
      activeMatchIndex={matchIndexByView.hex}
      onFullHexLoaded={(full) => setFullHex({ detailId: detail.id, hexDump: full.hexDump })}
      fieldMap={fieldMap}
      linkedRange={activeLink?.range ?? null}
      linkedPinned={activeLink?.pinned ?? false}
      linkScrollRequest={hexScrollRequest}
      onByteHoverField={onByteHoverField}
      onBytePinField={onBytePinField}
    />
  ) : null;

  const jsonViewer = preview.json ? (
    <JsonTreeView
      key={detail.id}
      packetId={detail.id}
      text={preview.json}
      truncated={preview.jsonTruncated}
      matches={jsonMatches}
      activeMatchIndex={matchIndexByView.json}
      linkedField={linkedField}
      onFieldHover={onJsonFieldHover}
      onFieldPin={onJsonFieldPin}
      onFullJsonLoaded={(json) => setFullJson({ detailId: detail.id, text: json })}
    />
  ) : null;

  return (
    <div
      role="tabpanel"
      id={`detail-panel-${tab}`}
      aria-labelledby={`detail-tab-${tab}`}
      className="flex min-h-0 flex-1 flex-col"
    >
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1.5 px-4 py-2.5 sm:px-5">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span className="shrink-0 truncate font-mono text-[10px] uppercase tracking-[0.14em] text-cream-faint">
            {lineCount > 0
              ? `${lineCount.toLocaleString()} ${lineCount === 1 ? "line" : "lines"}`
              : "Empty"}
          </span>
          {canSplit ? (
            <FieldLinkChip
              link={activeLink}
              fieldMapStatus={fieldMapStatus}
              onClearLink={onClearLink}
            />
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {canSplit ? (
            <button
              type="button"
              onClick={onToggleSplit}
              aria-pressed={splitLinked}
              aria-label={
                splitLinked
                  ? "Close linked Hex and JSON split"
                  : "Show Hex and JSON in a linked split"
              }
              title={
                splitLinked
                  ? "Close the linked Hex + JSON split"
                  : "Show Hex above JSON with linked field highlighting and byte path tooltips"
              }
              className={cn(
                PANE_BUTTON,
                splitLinked
                  ? "border-sky-400/35 bg-sky-400/[0.1] text-sky-200"
                  : PANE_BUTTON_NEUTRAL,
              )}
            >
              {splitLinked ? (
                <LinkOff className="size-3.5" aria-hidden="true" />
              ) : (
                <Link className="size-3.5" aria-hidden="true" />
              )}
              <span className="hidden sm:inline">
                {splitLinked ? "Linked split" : "Link Hex + JSON"}
              </span>
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => void handleCopy()}
            disabled={!activeText}
            title={
              tab === "json" && preview.jsonTruncated && !fullJsonLoaded
                ? "Copy the truncated preview JSON"
                : tab === "hex" && preview.hexTruncated && !fullHexLoaded
                  ? "Copy the truncated preview hex dump"
                  : undefined
            }
            className={cn(
              PANE_BUTTON,
              copied === "copied" ? "border-mint/35 bg-mint/[0.1] text-mint" : PANE_BUTTON_NEUTRAL,
            )}
          >
            {copied === "copied" ? (
              <Check className="size-3.5" aria-hidden="true" />
            ) : copied === "failed" ? (
              <CircleAlert className="size-3.5 text-rose-300" aria-hidden="true" />
            ) : (
              <Copy className="size-3.5" aria-hidden="true" />
            )}
            <span aria-live="polite">
              {copied === "copied" ? "Copied" : copied === "failed" ? "Copy failed" : "Copy"}
            </span>
          </button>
        </div>
      </div>

      {tab === "strings" && preview.stringsTruncated ? (
        <div className="mx-4 mb-2.5 flex shrink-0 items-start gap-2 rounded-md border border-amber-400/25 bg-amber-400/[0.06] px-2.5 py-2 text-[11.5px] leading-snug text-amber-200/90 sm:mx-5">
          <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
          <span>Preview truncated — printable strings are previewed up to 64 KB.</span>
        </div>
      ) : null}

      {tab === "strings" ? (
        config.text ? (
          <div className="min-h-0 flex-1 overflow-auto border-t border-line/60">
            <StringsCodeView
              className="px-4 pb-5 pt-3 sm:px-5"
              text={config.text}
              matches={stringMatches}
              activeMatchIndex={matchIndexByView.strings}
            />
          </div>
        ) : (
          <PreviewEmpty text={config.empty} />
        )
      ) : splitLinked ? (
        <div className="flex min-h-0 flex-1 flex-col border-t border-line/60">
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {hexViewer ?? <PreviewEmpty text="This packet has no payload bytes." compact />}
          </div>
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden border-t border-line/60">
            {jsonViewer ? (
              <div className="min-h-0 flex-1 overflow-auto">{jsonViewer}</div>
            ) : (
              <PreviewEmpty text="No decoded fields are available for this packet." compact />
            )}
          </div>
        </div>
      ) : tab === "hex" ? (
        hexViewer ? (
          <div className="flex min-h-0 flex-1 flex-col border-t border-line/60">{hexViewer}</div>
        ) : (
          <PreviewEmpty text="This packet has no payload bytes." />
        )
      ) : jsonViewer ? (
        <div className="min-h-0 flex-1 overflow-auto border-t border-line/60">{jsonViewer}</div>
      ) : (
        <PreviewEmpty text="No decoded fields are available for this packet." />
      )}
    </div>
  );
}
