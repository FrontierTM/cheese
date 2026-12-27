import { MAX_QUERY_LENGTH, type ParsedSearchQuery, type QueryDiagnostic } from "@shared/search";
import { CircleAlert, Info, Plus, Target } from "lucide-react";
import type { KeyboardEvent as ReactKeyboardEvent, Ref } from "react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { DirectionIcon } from "@/renderer/components/ui/feedback/Badges";
import { Spinner } from "@/renderer/components/ui/feedback/Spinner";
import { InlineCode } from "@/renderer/components/ui/viewers/code/CodeBlock";
import {
  CodeEditor,
  type CodeEditorHandle,
} from "@/renderer/components/ui/viewers/code/CodeEditor";
import { FieldError } from "@/renderer/features/filters/FiltersControls";
import { SECTION_TITLE, SegmentedRadio } from "@/renderer/features/monitor/stats/StatsUi";
import { DIRECTION_META } from "@/renderer/lib/packets/protocol";
import type { FilterBuilderJoin, FilterBuilderRow } from "@/renderer/lib/search/searchUi";
import { formatCount, formatPacketId } from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";
import { FilterBuilderRow as BuilderRow } from "./FilterBuilderRow";
import { FilterEditorQueryTabs } from "./FilterEditorQueryTabs";
import { FilterQueryStatusLine } from "./FilterQueryStatusLine";
import type { EditorMode } from "./filterDraft";
import type { FilterPreviewState, FilterPreviewSummary } from "./useFilterPreview";

const JOIN_OPTIONS: readonly { value: FilterBuilderJoin; label: string }[] = [
  { value: "all", label: "Match all (AND)" },
  { value: "any", label: "Match any (OR)" },
];

export interface FilterEditorQueryState {
  trimmed: string;
  parsed: ParsedSearchQuery;
  diagnostic?: QueryDiagnostic;
  blocked: boolean;
  valid: boolean;
}

export interface FilterEditorQuerySectionProps {
  mode: EditorMode;
  rows: FilterBuilderRow[];
  join: FilterBuilderJoin;
  builderNote: string | null;
  draftQuery: string;
  queryFieldError?: string;
  queryState: FilterEditorQueryState;
  diagnosticTone: "muted" | "error" | "warn" | "ok";
  diagnosticMessage: string;
  packetCount: number;
  preview: FilterPreviewState;
  previewSummary: FilterPreviewSummary | null;
  previewQuery: string;
  sectionRef: Ref<HTMLDivElement>;
  builderTabRef: Ref<HTMLButtonElement>;
  queryTabRef: Ref<HTMLButtonElement>;
  queryTextareaRef: Ref<CodeEditorHandle>;
  onSelectMode: (mode: EditorMode) => void;
  onTabKeyDown: (event: ReactKeyboardEvent<HTMLButtonElement>, tab: EditorMode) => void;
  onRowChange: (id: string, nextRow: FilterBuilderRow) => void;
  onRowRemove: (id: string) => void;
  onAddRow: () => void;
  onJoinChange: (join: FilterBuilderJoin) => void;
  onQueryChange: (value: string) => void;
}

export function FilterEditorQuerySection({
  mode,
  rows,
  join,
  builderNote,
  draftQuery,
  queryFieldError,
  queryState,
  diagnosticTone,
  diagnosticMessage,
  packetCount,
  preview,
  previewSummary,
  previewQuery,
  sectionRef,
  builderTabRef,
  queryTabRef,
  queryTextareaRef,
  onSelectMode,
  onTabKeyDown,
  onRowChange,
  onRowRemove,
  onAddRow,
  onJoinChange,
  onQueryChange,
}: FilterEditorQuerySectionProps) {
  const diagnostic = queryState.diagnostic;
  const chips = queryState.parsed.chips;

  return (
    <div ref={sectionRef} tabIndex={-1} className="flex flex-col gap-2 outline-none">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className={SECTION_TITLE}>Query</h4>
        <FilterEditorQueryTabs
          mode={mode}
          builderTabRef={builderTabRef}
          queryTabRef={queryTabRef}
          onSelectMode={onSelectMode}
          onTabKeyDown={onTabKeyDown}
        />
      </div>

      {mode === "query" && builderNote ? (
        <p className="flex items-start gap-1.5 rounded-md border border-line bg-surface-2 px-2.5 py-2 text-caption leading-snug text-cream-dim">
          <Info className="mt-px size-3.5 shrink-0 text-sky-300" aria-hidden="true" />
          <span className="min-w-0">{builderNote}</span>
        </p>
      ) : null}

      {mode === "builder" ? (
        <div
          role="tabpanel"
          id="filter-panel-builder"
          aria-labelledby="filter-tab-builder"
          className="flex flex-col gap-2 rounded-lg border border-line bg-ink p-2.5"
        >
          {rows.length > 1 ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-caption text-cream-dim">Combine conditions</span>
              <SegmentedRadio
                label="Combine builder conditions"
                value={join}
                options={JOIN_OPTIONS}
                onChange={onJoinChange}
              />
            </div>
          ) : null}

          {rows.length === 0 ? (
            <p className="px-1 py-2 text-center text-caption leading-relaxed text-cream-faint">
              No conditions yet. Add one below to build a query.
            </p>
          ) : (
            <div className="flex flex-col gap-1.5">
              {rows.map((row, index) => (
                <BuilderRow
                  key={row.id}
                  row={row}
                  index={index}
                  onChange={(nextRow) => onRowChange(row.id, nextRow)}
                  onRemove={() => onRowRemove(row.id)}
                />
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button
              variant="outline"
              size="xs"
              icon={<Plus className="size-3.5" aria-hidden="true" />}
              onClick={onAddRow}
            >
              Add condition
            </Button>
            <span
              className="min-w-0 max-w-full flex-1 truncate text-right font-mono text-micro text-cream-faint"
              title={draftQuery || "Empty query"}
            >
              {draftQuery ? (
                <>
                  → <InlineCode code={draftQuery} language="query" />
                </>
              ) : (
                "Empty query"
              )}
            </span>
          </div>

          {!queryFieldError && queryState.blocked && diagnostic ? (
            <FilterQueryStatusLine
              tone={diagnostic.kind === "error" ? "error" : "warn"}
              message={diagnostic.message}
            />
          ) : null}
          {queryFieldError ? (
            <FieldError id="filter-query-error" message={queryFieldError} />
          ) : null}
        </div>
      ) : (
        <div
          role="tabpanel"
          id="filter-panel-query"
          aria-labelledby="filter-tab-query"
          className="flex flex-col gap-2"
        >
          <CodeEditor
            ref={queryTextareaRef}
            id="filter-query"
            language="query"
            value={draftQuery}
            onValueChange={onQueryChange}
            rows={3}
            maxLength={MAX_QUERY_LENGTH}
            placeholder={
              "packet:chat_message OR packet:system_chat\nsize:>16kb · json:health · hex:1a 02 ?? ff"
            }
            invalid={Boolean(queryFieldError || queryState.blocked)}
            ariaLabel="Filter query"
            ariaDescribedBy="filter-query-diagnostic"
            className="bg-ink"
          />

          <FilterQueryStatusLine
            id="filter-query-diagnostic"
            tone={diagnosticTone}
            message={diagnosticMessage}
            alert={Boolean(queryFieldError)}
          />

          {chips.length > 0 ? (
            <ul className="flex flex-wrap items-center gap-1" aria-label="Parsed query terms">
              {chips.map((chip) => (
                <li
                  key={`${chip.start}-${chip.end}-${chip.label}`}
                  title={chip.label}
                  className={cn(
                    "inline-flex max-w-full items-center rounded border px-1.5 py-[3px] font-mono text-micro leading-none",
                    chip.filter
                      ? "border-cheese/50 bg-cheese/10 text-cheese-soft"
                      : "border-line bg-surface-2 text-cream-dim",
                  )}
                >
                  <span className="max-w-[260px] truncate">{chip.label}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      )}

      {/* Live preview */}
      {queryState.valid ? (
        <div aria-live="polite" className="rounded-lg border border-line bg-ink px-2.5 py-2">
          {packetCount === 0 ? (
            <p className="flex items-start gap-1.5 text-caption leading-snug text-cream-faint">
              <Info className="mt-px size-3.5 shrink-0" aria-hidden="true" />
              <span>No captured packets to preview yet — counts update live while listening.</span>
            </p>
          ) : preview.status === "error" && preview.query === previewQuery ? (
            <p className="flex items-start gap-1.5 text-caption leading-snug text-rose-300">
              <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-words">Preview failed: {preview.message}</span>
            </p>
          ) : previewSummary ? (
            <div className="flex flex-col gap-1.5">
              <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-caption leading-snug text-cream-dim tabular-nums">
                <Target className="size-3.5 shrink-0 text-cheese-soft" aria-hidden="true" />
                <span>
                  Matches{" "}
                  <span className="font-medium text-cream">
                    {formatCount(previewSummary.matched)}
                  </span>{" "}
                  of {formatCount(packetCount)} captured packets
                  {previewSummary.contentHits > 0 ? (
                    <>
                      {" "}
                      ·{" "}
                      <span className="font-medium text-cream">
                        {formatCount(previewSummary.contentHits)}
                      </span>{" "}
                      content hits
                    </>
                  ) : null}
                </span>
              </p>
              {previewSummary.samples.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1">
                  {previewSummary.samples.map((packet) => (
                    <span
                      key={packet.id}
                      className="inline-flex max-w-full items-center gap-1 rounded border border-line bg-surface-2 px-1.5 py-[3px] text-micro leading-none"
                    >
                      <DirectionIcon
                        direction={packet.direction}
                        className={cn("size-2.5 shrink-0", DIRECTION_META[packet.direction].text)}
                      />
                      <span className="font-mono tabular-nums text-cream-faint">
                        {formatPacketId(packet.packetId)}
                      </span>
                      <span
                        className={cn(
                          "max-w-[150px] truncate font-medium",
                          DIRECTION_META[packet.direction].text,
                        )}
                        title={packet.name}
                      >
                        {packet.name}
                      </span>
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          ) : (
            <p className="flex items-center gap-1.5 text-caption text-cream-dim">
              <Spinner className="size-3.5 text-cream-faint" />
              Searching packets…
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}
