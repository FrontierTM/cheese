import type { JsonMatch, JsonPathSegment } from "@shared/contracts/models";
import { Braces, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { CodeBlock } from "@/renderer/components/ui/viewers/code/CodeBlock";
import {
  buildMatchIndex,
  buildPathRevealState,
  buildRevealState,
  parseJsonText,
  parsePathKey,
  pickRevealTarget,
  TreeExpansionStore,
  TreeLinkStore,
} from "@/renderer/lib/json/jsonTree";
import { action } from "@/renderer/lib/platform/rpc";
import { JsonInteractionContext, JsonNode, type JsonTreeInteraction } from "./JsonTreeNodes.tsx";
import "./json-tree-view.css";

/** Linked-field state handed from the detail panel to the JSON tree. */
export interface JsonTreeLinkedField {
  path: JsonPathSegment[];
  /** Canonical path key (matches `data-json-path`). */
  pathKey: string;
  pinned: boolean;
  /** Reveal collapsed/paginated ancestors and scroll when the link comes from Hex or a pin. */
  reveal: boolean;
  /** Increments when the tree should scroll the linked row into view. */
  scrollToken: number;
}

export interface JsonTreeViewProps {
  packetId: number;
  /** Pretty JSON text (preview, possibly truncated). */
  text: string;
  truncated: boolean;
  /** Called with the complete JSON once a truncated preview is rendered in full. */
  onFullJsonLoaded?: (json: string) => void;
  /** Ordered matches from main (traversal order). */
  matches?: readonly JsonMatch[];
  /** Index into `matches` of the current match to emphasize and scroll to. */
  activeMatchIndex?: number | null;
  /** Linked decoded field (from Hex hover/pin or a pinned JSON field). */
  linkedField?: JsonTreeLinkedField | null;
  /** Called when the pointer enters a JSON row (null when leaving). */
  onFieldHover?: (path: JsonPathSegment[] | null) => void;
  /** Called when a JSON row is clicked to pin its field bytes. */
  onFieldPin?: (path: JsonPathSegment[]) => void;
}

/* ------------------------------------------------------------------ */
/* Tree root                                                            */
/* ------------------------------------------------------------------ */

const EMPTY_STRING_SET: ReadonlySet<string> = new Set();
const EMPTY_COUNT_MAP: ReadonlyMap<string, number> = new Map();

interface JsonTreeProps {
  value: unknown;
  fullJson: boolean;
  matches?: readonly JsonMatch[];
  activeMatchIndex?: number | null;
  linkedField?: JsonTreeLinkedField | null;
  onFieldHover?: (path: JsonPathSegment[] | null) => void;
  onFieldPin?: (path: JsonPathSegment[]) => void;
}

function JsonTree({
  value,
  fullJson,
  matches,
  activeMatchIndex = null,
  linkedField = null,
  onFieldHover,
  onFieldPin,
}: JsonTreeProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const store = useMemo(() => new TreeExpansionStore(), []);
  const linkStore = useMemo(() => new TreeLinkStore(), []);
  const interaction = useMemo<JsonTreeInteraction>(
    () => ({ linkStore, onFieldHover, onFieldPin }),
    [linkStore, onFieldHover, onFieldPin],
  );
  const matchesByPath = useMemo(() => buildMatchIndex(matches), [matches]);
  const { forcedOpen, requiredCounts } = useMemo(
    () => buildRevealState(value, pickRevealTarget(matches, activeMatchIndex)),
    [value, matches, activeMatchIndex],
  );
  const linkedPathKey = linkedField?.pathKey ?? null;
  const linkedPinned = linkedField?.pinned ?? false;
  const linkedReveal = linkedField?.reveal ?? false;
  const linkedScrollToken = linkedField?.scrollToken ?? 0;

  useEffect(() => {
    linkStore.setLink(linkedPathKey, linkedPinned);
  }, [linkStore, linkedPathKey, linkedPinned]);

  useEffect(() => {
    if (!linkedPathKey || !linkedReveal) {
      store.setDirectReveal(EMPTY_STRING_SET, EMPTY_COUNT_MAP);
      return;
    }
    const reveal = buildPathRevealState(value, parsePathKey(linkedPathKey));
    store.setDirectReveal(reveal.forcedOpen, reveal.requiredCounts);
  }, [store, value, linkedPathKey, linkedReveal]);

  useEffect(() => {
    if (activeMatchIndex === null && (!matches || matches.length === 0)) return;
    const root = rootRef.current;
    if (!root) return;

    const frame = requestAnimationFrame(() => {
      const treeRoot = rootRef.current;
      if (!treeRoot) return;
      let target: HTMLElement | null = null;
      if (activeMatchIndex !== null) {
        target = treeRoot.querySelector<HTMLElement>(
          `[data-json-match-index="${activeMatchIndex}"]`,
        );
      }
      target ??= treeRoot.querySelector<HTMLElement>(".jt-match");
      target?.scrollIntoView?.({ block: "center", inline: "nearest" });
    });

    return () => cancelAnimationFrame(frame);
  }, [activeMatchIndex, matches]);

  useEffect(() => {
    if (!linkedPathKey || linkedScrollToken <= 0) return;
    const frame = requestAnimationFrame(() => {
      const treeRoot = rootRef.current;
      if (!treeRoot) return;
      for (const row of treeRoot.querySelectorAll<HTMLElement>("[data-json-row-path]")) {
        if (row.dataset.jsonRowPath === linkedPathKey) {
          row.scrollIntoView?.({ block: "center", inline: "nearest" });
          break;
        }
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [linkedPathKey, linkedScrollToken]);

  return (
    <JsonInteractionContext.Provider value={interaction}>
      <div className="jt-tree" ref={rootRef}>
        <JsonNode
          value={value}
          pathKey="[]"
          depth={0}
          entryKey={null}
          entryKind="root"
          isLast={false}
          fullJson={fullJson}
          store={store}
          matchesByPath={matchesByPath}
          activeMatchIndex={activeMatchIndex}
          forcedOpen={forcedOpen}
          requiredCounts={requiredCounts}
        />
      </div>
    </JsonInteractionContext.Provider>
  );
}

/* ------------------------------------------------------------------ */
/* JsonTreeView                                                         */
/* ------------------------------------------------------------------ */

type FullTree = { id: number; json: string; value: unknown };

/**
 * Collapsible JSON tree with search highlighting and match reveal. Normal
 * previews render immediately; previews cut off at 64 KB show one warning first
 * and fetch the complete JSON only after the user chooses to render the full
 * tree.
 */
export function JsonTreeView({
  packetId,
  text,
  truncated,
  onFullJsonLoaded,
  matches,
  activeMatchIndex = null,
  linkedField = null,
  onFieldHover,
  onFieldPin,
}: JsonTreeViewProps) {
  const [fullTree, setFullTree] = useState<FullTree | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const fullTreeIdRef = useRef(0);

  const previewResult = useMemo(() => (truncated ? null : parseJsonText(text)), [text, truncated]);

  const handleRenderFullTree = async () => {
    if (loading) return;
    setLoading(true);
    setLoadError(null);

    const result = await action("getPacketFullJson", { id: packetId });
    if (!result.ok) {
      setLoadError(result.error.message);
      setLoading(false);
      return;
    }

    const parsed = parseJsonText(result.data.json);
    if (!parsed.ok) {
      setLoadError(`The full JSON could not be parsed: ${parsed.message}`);
      setLoading(false);
      return;
    }

    fullTreeIdRef.current += 1;
    setFullTree({ id: fullTreeIdRef.current, json: result.data.json, value: parsed.value });
    onFullJsonLoaded?.(result.data.json);
    setLoading(false);
  };

  if (truncated && !fullTree) {
    return (
      <div className="px-4 pb-5 pt-3 sm:px-5">
        <div
          role="note"
          className="flex max-w-[640px] flex-col gap-3 rounded-lg border border-amber-400/30 bg-amber-400/[0.07] p-3.5 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex min-w-0 items-start gap-2.5">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-300" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-label font-medium text-amber-100">
                JSON preview truncated at 64 KB
              </p>
              <p className="mt-1 text-caption leading-relaxed text-amber-200/80">
                <span className="font-medium">Warning:</span> the decoded JSON exceeds the preview
                limit. Render the full tree to inspect every field — deeper levels start collapsed.
              </p>
              {loadError ? (
                <p role="alert" className="mt-1.5 break-words text-caption text-rose-300">
                  {loadError}
                </p>
              ) : null}
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            loading={loading}
            icon={loading ? undefined : <Braces className="size-3.5" aria-hidden="true" />}
            onClick={() => void handleRenderFullTree()}
            className="shrink-0 self-start border-amber-400/30 bg-amber-400/10 text-amber-100 hover:border-amber-300/60 hover:bg-amber-400/15 sm:self-auto"
          >
            {loading ? "Loading full JSON…" : loadError ? "Try again" : "Allow & render full tree"}
          </Button>
        </div>
      </div>
    );
  }

  const tree = fullTree ?? (previewResult?.ok ? previewResult : null);
  const renderedFromFullJson = fullTree !== null;

  if (!tree) {
    const message = previewResult && !previewResult.ok ? previewResult.message : "Unknown error.";
    return (
      <div className="px-4 pb-5 pt-3 sm:px-5">
        <div
          role="note"
          className="flex max-w-[560px] items-start gap-2 rounded-md border border-amber-400/30 bg-amber-400/[0.06] px-2.5 py-2 text-caption leading-relaxed text-amber-200/90"
        >
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>This preview can't be shown as a tree: {message}</span>
        </div>
        <CodeBlock
          code={text}
          language="json"
          className="mt-3 whitespace-pre-wrap break-words text-label leading-[1.7] text-[#e8e1d6]"
        />
      </div>
    );
  }

  const treeKey = fullTree ? `full:${fullTree.id}` : `preview:${text}`;

  return (
    <div>
      {fullTree ? (
        <div className="flex items-center gap-2 border-b border-line px-4 py-2 text-caption text-cream-faint sm:px-5">
          <Braces className="size-3.5 shrink-0 text-cheese-soft" aria-hidden="true" />
          Full JSON rendered — {fullTree.json.length.toLocaleString()} characters. Deeper levels
          start collapsed; click any triangle to expand.
        </div>
      ) : null}
      <div className="json-tree-view min-w-max px-4 pb-5 pt-3 sm:px-5">
        <JsonTree
          key={treeKey}
          value={tree.value}
          fullJson={renderedFromFullJson}
          matches={matches}
          activeMatchIndex={activeMatchIndex}
          linkedField={linkedField}
          onFieldHover={onFieldHover}
          onFieldPin={onFieldPin}
        />
      </div>
    </div>
  );
}
