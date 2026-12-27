import type { JsonPathSegment } from "@shared/contracts/models";
import { ChevronDown, ChevronRight } from "lucide-react";
import {
  createContext,
  memo,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useSyncExternalStore,
} from "react";
import {
  childPathKey,
  isContainerValue,
  JSON_TREE_PAGE_SIZE,
  type MatchIndex,
  parsePathKey,
  type RowLinkState,
  type TreeExpansionStore,
  type TreeLinkStore,
} from "@/renderer/lib/json/jsonTree";
import { renderEntryKey, renderScalarValue } from "./JsonTreeRender.tsx";

export interface JsonTreeInteraction {
  linkStore: TreeLinkStore;
  onFieldHover?: (path: JsonPathSegment[] | null) => void;
  onFieldPin?: (path: JsonPathSegment[]) => void;
}

export const JsonInteractionContext = createContext<JsonTreeInteraction | null>(null);
const NOOP_SUBSCRIBE = () => () => {};

function useRowLinkState(pathKey: string): RowLinkState {
  const interaction = useContext(JsonInteractionContext);
  const store = interaction?.linkStore;
  const subscribe = store ? store.subscribe : NOOP_SUBSCRIBE;
  const getSnapshot = useCallback(() => store?.rowState(pathKey) ?? "none", [store, pathKey]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

function rowLinkClassName(base: string, state: RowLinkState): string {
  if (state === "linked-pinned") return `${base} is-linked is-linked-pinned`;
  if (state === "linked") return `${base} is-linked`;
  if (state === "descendant") return `${base} is-linked-descendant`;
  return base;
}

function useJsonRowInteraction(pathKey: string) {
  const interaction = useContext(JsonInteractionContext);
  const linkState = useRowLinkState(pathKey);
  const handleMouseEnter = () => {
    interaction?.onFieldHover?.(parsePathKey(pathKey));
  };
  const handleMouseLeave = () => {
    interaction?.onFieldHover?.(null);
  };
  const handleClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("button")) return;
    interaction?.onFieldPin?.(parsePathKey(pathKey));
  };
  return { linkState, handleMouseEnter, handleMouseLeave, handleClick };
}

interface JsonNodeProps {
  value: unknown;
  pathKey: string;
  depth: number;
  entryKey: string | number | null;
  entryKind: "root" | "object" | "array";
  isLast: boolean;
  fullJson: boolean;
  store: TreeExpansionStore;
  matchesByPath: MatchIndex;
  activeMatchIndex: number | null;
  forcedOpen: ReadonlySet<string>;
  requiredCounts: ReadonlyMap<string, number>;
}

function ScalarNode(props: JsonNodeProps) {
  const { value, pathKey, entryKey, entryKind, isLast, matchesByPath, activeMatchIndex } = props;
  const buckets = matchesByPath.get(pathKey);
  const isRoot = entryKind === "root";
  const showComma = !isRoot && !isLast;
  const { linkState, handleMouseEnter, handleMouseLeave, handleClick } =
    useJsonRowInteraction(pathKey);
  const baseClass = isRoot ? "jt-row jt-row-leaf jt-row-root-value" : "jt-row jt-row-leaf";

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: field hover/pin linking is a pointer aid; JSON tree rows are not controls (expand buttons remain real buttons)
    // biome-ignore lint/a11y/useKeyWithClickEvents: pinning is an optional pointer convenience; keyboard users can still expand/collapse via the real buttons
    <div
      className={rowLinkClassName(baseClass, linkState)}
      data-json-path={pathKey}
      data-json-row-path={pathKey}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onClick={handleClick}
    >
      {isRoot ? null : (
        <>
          <span className="jt-spacer" aria-hidden="true" />
          {renderEntryKey(entryKind, entryKey, buckets?.key, activeMatchIndex)}
          <span className="jt-punct">: </span>
        </>
      )}
      {renderScalarValue(value, buckets?.value, activeMatchIndex)}
      {showComma ? <span className="jt-punct">,</span> : null}
    </div>
  );
}

function ContainerNode(props: JsonNodeProps) {
  const {
    value,
    pathKey,
    depth,
    entryKey,
    entryKind,
    isLast,
    fullJson,
    store,
    matchesByPath,
    activeMatchIndex,
    forcedOpen,
    requiredCounts,
  } = props;

  const { linkState, handleMouseEnter, handleMouseLeave, handleClick } =
    useJsonRowInteraction(pathKey);
  const isRoot = entryKind === "root";
  const isArray = Array.isArray(value);
  const array = isArray ? (value as unknown[]) : null;
  const record = isArray ? null : (value as Record<string, unknown>);
  const keys = useMemo(() => (record ? Object.keys(record) : null), [record]);
  const count = array ? array.length : (keys?.length ?? 0);

  const defaultExpanded = !fullJson || depth < 2;
  const forced = forcedOpen.has(pathKey);
  const getExpandedSnapshot = useCallback(
    () => forced || store.isExpanded(pathKey, defaultExpanded),
    [forced, store, pathKey, defaultExpanded],
  );
  const expanded = useSyncExternalStore(store.subscribe, getExpandedSnapshot, getExpandedSnapshot);

  const required = requiredCounts.get(pathKey) ?? 0;
  const getVisibleSnapshot = useCallback(
    () => store.visibleLimit(pathKey, required),
    [store, pathKey, required],
  );
  const visibleLimit = useSyncExternalStore(
    store.subscribe,
    getVisibleSnapshot,
    getVisibleSnapshot,
  );

  const buckets = matchesByPath.get(pathKey);
  const open = isArray ? "[" : "{";
  const close = isArray ? "]" : "}";
  const showComma = !isRoot && !isLast;
  const label = isRoot ? null : (
    <>
      {renderEntryKey(entryKind, entryKey, buckets?.key, activeMatchIndex)}
      <span className="jt-punct">: </span>
    </>
  );

  if (count === 0) {
    return (
      <div className="jt-node" data-json-path={pathKey}>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: field hover/pin linking is a pointer aid; JSON tree rows are not controls */}
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: pinning is an optional pointer convenience; keyboard users can still expand/collapse via the real buttons */}
        <div
          className={rowLinkClassName("jt-row jt-row-leaf jt-row-empty", linkState)}
          data-json-row-path={pathKey}
          onMouseEnter={handleMouseEnter}
          onMouseLeave={handleMouseLeave}
          onClick={handleClick}
        >
          {isRoot ? null : <span className="jt-spacer" aria-hidden="true" />}
          {label}
          <span className="jt-punct">{`${open}${close}`}</span>
          {showComma ? <span className="jt-punct">,</span> : null}
        </div>
      </div>
    );
  }

  const visibleCount = Math.min(count, visibleLimit);
  const children: ReactNode[] = [];
  for (let index = 0; index < visibleCount; index += 1) {
    let childKeyValue: string | number;
    let childValue: unknown;
    if (array) {
      childKeyValue = index;
      childValue = array[index];
    } else {
      const key = keys?.[index];
      if (key === undefined) continue;
      childKeyValue = key;
      childValue = record?.[key];
    }
    const childKey = childPathKey(pathKey, childKeyValue);
    children.push(
      <JsonNode
        key={childKey}
        value={childValue}
        pathKey={childKey}
        depth={depth + 1}
        entryKey={childKeyValue}
        entryKind={isArray ? "array" : "object"}
        isLast={index === count - 1}
        fullJson={fullJson}
        store={store}
        matchesByPath={matchesByPath}
        activeMatchIndex={activeMatchIndex}
        forcedOpen={forcedOpen}
        requiredCounts={requiredCounts}
      />,
    );
  }

  const remaining = count - visibleLimit;
  const hasMore = remaining > 0;
  const nodeName = isRoot ? "root" : String(entryKey ?? "");
  const toggleLabel = expanded ? `Collapse ${nodeName}` : `Expand ${nodeName}`;

  return (
    <div className="jt-node" data-json-path={pathKey}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: field hover/pin linking is a pointer aid; the expand button remains the row's control */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: pinning is an optional pointer convenience; the expand button remains the row's keyboard control */}
      <div
        className={rowLinkClassName("jt-row jt-row-container", linkState)}
        data-json-row-path={pathKey}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        onClick={handleClick}
      >
        <button
          type="button"
          className="jt-triangle"
          aria-expanded={expanded}
          aria-label={toggleLabel}
          onClick={() => store.toggle(pathKey, defaultExpanded)}
        >
          {expanded ? (
            <ChevronDown size={12} aria-hidden="true" />
          ) : (
            <ChevronRight size={12} aria-hidden="true" />
          )}
        </button>
        {label}
        {expanded ? (
          <span className="jt-punct">{open}</span>
        ) : (
          <span className="jt-punct">{`${open}…${close}`}</span>
        )}
        <span className="jt-meta">{`${open}${count}${close}`}</span>
        {!expanded && showComma ? <span className="jt-punct">,</span> : null}
      </div>
      {expanded ? (
        <>
          <div className="jt-children">
            {children}
            {hasMore ? (
              <button
                type="button"
                className="jt-more"
                onClick={() => store.showMore(pathKey, visibleLimit)}
              >
                Show {Math.min(JSON_TREE_PAGE_SIZE, remaining)} more
              </button>
            ) : null}
          </div>
          <div className="jt-row jt-row-close">
            <span className="jt-spacer" aria-hidden="true" />
            <span className="jt-punct">{close}</span>
            {showComma ? <span className="jt-punct">,</span> : null}
          </div>
        </>
      ) : null}
    </div>
  );
}

export const JsonNode = memo(function JsonNode(props: JsonNodeProps) {
  if (isContainerValue(props.value)) return <ContainerNode {...props} />;
  return <ScalarNode {...props} />;
});
