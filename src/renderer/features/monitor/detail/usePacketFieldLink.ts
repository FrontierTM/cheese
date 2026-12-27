import type { ByteRange, JsonPathSegment, PacketFieldMap } from "@shared/contracts/models";
import {
  type ByteFieldLocation,
  buildFieldMapIndex,
  formatJsonPath,
  jsonPathKey,
} from "@shared/protocol/fieldMap";
import QuickLRU from "quick-lru";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { JsonTreeLinkedField } from "@/renderer/components/ui/viewers/json/JsonTreeView";
import { action } from "@/renderer/lib/platform/rpc";

export type FieldMapStatus = "idle" | "loading" | "ready" | "unavailable";

/** One active field↔byte link (hover or pinned) in the detail panel. */
export interface FieldLink {
  id: number;
  packetId: number;
  /** Decoded JSON path; null for the packet id header span. */
  path: JsonPathSegment[] | null;
  pathKey: string | null;
  range: ByteRange;
  label: string;
  source: "json" | "hex";
  pinned: boolean;
}

export interface PacketFieldLinkState {
  fieldMap: PacketFieldMap | null;
  fieldMapStatus: FieldMapStatus;
  activeLink: FieldLink | null;
  linkedField: JsonTreeLinkedField | null;
  hexScrollRequest: { id: number; byte: number } | null;
  handleJsonFieldHover: (path: JsonPathSegment[] | null) => void;
  handleByteHoverField: (location: ByteFieldLocation | null, byteIndex: number | null) => void;
  handleJsonFieldPin: (path: JsonPathSegment[]) => void;
  handleBytePinField: (location: ByteFieldLocation) => void;
  handleClearLink: () => void;
}

function sameFieldSpan(
  a: { pathKey: string | null; range: ByteRange },
  b: { pathKey: string | null; range: ByteRange },
): boolean {
  return a.pathKey === b.pathKey && a.range.start === b.range.start && a.range.end === b.range.end;
}

/**
 * Loads the selected packet's lazy field-to-byte map and owns the shared
 * hover/pinned field link used by the Hex and JSON viewers. Links reset when
 * the selection changes; the renderer keeps a small LRU cache of maps so
 * switching back to a recently inspected packet is instant.
 */
export function usePacketFieldLink(selectedPacketId: number | null): PacketFieldLinkState {
  const [fieldMapState, setFieldMapState] = useState<{
    packetId: number;
    status: FieldMapStatus;
    fieldMap: PacketFieldMap | null;
  } | null>(null);
  const fieldMapCacheRef = useRef(new QuickLRU<number, PacketFieldMap | null>({ maxSize: 24 }));
  const [hoverLink, setHoverLink] = useState<FieldLink | null>(null);
  const [pinnedLink, setPinnedLink] = useState<FieldLink | null>(null);
  const [hexScrollRequest, setHexScrollRequest] = useState<{ id: number; byte: number } | null>(
    null,
  );
  const hoverLinkRef = useRef<FieldLink | null>(null);
  const pinnedLinkRef = useRef<FieldLink | null>(null);
  const linkIdRef = useRef(0);
  hoverLinkRef.current = hoverLink;
  pinnedLinkRef.current = pinnedLink;

  useEffect(() => {
    if (selectedPacketId === null) {
      setFieldMapState(null);
      return;
    }
    const id = selectedPacketId;
    const cache = fieldMapCacheRef.current;
    if (cache.has(id)) {
      const cached = cache.get(id) ?? null;
      setFieldMapState({
        packetId: id,
        status: cached ? "ready" : "unavailable",
        fieldMap: cached,
      });
      return;
    }
    let cancelled = false;
    setFieldMapState({ packetId: id, status: "loading", fieldMap: null });
    void action("getPacketFieldMap", { id }, { timeoutMs: 15_000 }).then((result) => {
      if (cancelled) return;
      if (!result.ok) {
        // Transient failure: leave uncached so reselecting the packet retries.
        setFieldMapState({ packetId: id, status: "unavailable", fieldMap: null });
        return;
      }
      const fieldMap = result.data.fieldMap;
      cache.set(id, fieldMap);
      setFieldMapState({
        packetId: id,
        status: fieldMap ? "ready" : "unavailable",
        fieldMap,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [selectedPacketId]);

  // Reset hover/pin state when the selected packet changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset is keyed by selection changes only
  useEffect(() => {
    hoverLinkRef.current = null;
    pinnedLinkRef.current = null;
    setHoverLink(null);
    setPinnedLink(null);
    setHexScrollRequest(null);
  }, [selectedPacketId]);

  const fieldMap = fieldMapState?.packetId === selectedPacketId ? fieldMapState.fieldMap : null;
  const fieldMapStatus: FieldMapStatus =
    selectedPacketId === null
      ? "idle"
      : fieldMapState?.packetId === selectedPacketId
        ? fieldMapState.status
        : "loading";
  const fieldIndex = useMemo(() => buildFieldMapIndex(fieldMap), [fieldMap]);
  const usableHoverLink = hoverLink && hoverLink.packetId === selectedPacketId ? hoverLink : null;
  const usablePinnedLink =
    pinnedLink && pinnedLink.packetId === selectedPacketId ? pinnedLink : null;
  const activeLink = useMemo(() => {
    if (!usableHoverLink) return usablePinnedLink;
    if (usablePinnedLink && sameFieldSpan(usablePinnedLink, usableHoverLink)) {
      return usablePinnedLink;
    }
    return usableHoverLink;
  }, [usableHoverLink, usablePinnedLink]);
  const linkedField = useMemo<JsonTreeLinkedField | null>(() => {
    if (!activeLink || activeLink.path === null || activeLink.pathKey === null) return null;
    const reveal = activeLink.pinned || activeLink.source === "hex";
    return {
      path: activeLink.path,
      pathKey: activeLink.pathKey,
      pinned: activeLink.pinned,
      reveal,
      scrollToken: reveal ? activeLink.id : 0,
    };
  }, [activeLink]);

  const handleJsonFieldHover = useCallback(
    (path: JsonPathSegment[] | null) => {
      const current = hoverLinkRef.current;
      if (path === null) {
        if (current?.source !== "json") return;
        hoverLinkRef.current = null;
        setHoverLink(null);
        const pinned = pinnedLinkRef.current;
        setHexScrollRequest(pinned ? { id: pinned.id, byte: pinned.range.start } : null);
        return;
      }
      const packetId = selectedPacketId;
      if (packetId === null) return;
      const span = fieldIndex.resolvePath(path);
      if (!span) {
        if (current?.source === "json") {
          hoverLinkRef.current = null;
          setHoverLink(null);
          const pinned = pinnedLinkRef.current;
          setHexScrollRequest(pinned ? { id: pinned.id, byte: pinned.range.start } : null);
        }
        return;
      }
      const key = jsonPathKey(path);
      if (
        current?.source === "json" &&
        current.packetId === packetId &&
        current.pathKey === key &&
        current.range.start === span.start &&
        current.range.end === span.end
      ) {
        return;
      }
      linkIdRef.current += 1;
      const link: FieldLink = {
        id: linkIdRef.current,
        packetId,
        path,
        pathKey: key,
        range: { start: span.start, end: span.end },
        label: formatJsonPath(path),
        source: "json",
        pinned: false,
      };
      hoverLinkRef.current = link;
      setHoverLink(link);
      setHexScrollRequest({ id: link.id, byte: link.range.start });
    },
    [fieldIndex, selectedPacketId],
  );

  const handleByteHoverField = useCallback(
    (location: ByteFieldLocation | null, byteIndex: number | null) => {
      const current = hoverLinkRef.current;
      const clearHover = () => {
        if (current?.source !== "hex") return;
        hoverLinkRef.current = null;
        setHoverLink(null);
        const pinned = pinnedLinkRef.current;
        setHexScrollRequest(pinned ? { id: pinned.id, byte: pinned.range.start } : null);
      };
      if (!location || location.kind === "unmapped" || byteIndex === null) {
        clearHover();
        return;
      }
      const packetId = selectedPacketId;
      if (packetId === null) return;
      const path = location.kind === "field" ? location.path : null;
      const pathKey = path ? jsonPathKey(path) : null;
      const start = location.range.start;
      const end = location.range.end;
      if (
        current?.source === "hex" &&
        current.packetId === packetId &&
        current.pathKey === pathKey &&
        current.range.start === start &&
        current.range.end === end
      ) {
        return;
      }
      linkIdRef.current += 1;
      const link: FieldLink = {
        id: linkIdRef.current,
        packetId,
        path,
        pathKey,
        range: { start, end },
        label: path ? formatJsonPath(path) : "packet_id",
        source: "hex",
        pinned: false,
      };
      hoverLinkRef.current = link;
      setHoverLink(link);
    },
    [selectedPacketId],
  );

  const togglePinnedLink = useCallback((candidate: Omit<FieldLink, "pinned">) => {
    const current = pinnedLinkRef.current;
    const isSame =
      current !== null &&
      current.packetId === candidate.packetId &&
      sameFieldSpan(current, candidate);
    if (isSame) {
      pinnedLinkRef.current = null;
      setPinnedLink(null);
      setHexScrollRequest(null);
      return;
    }
    const link: FieldLink = { ...candidate, pinned: true };
    pinnedLinkRef.current = link;
    setPinnedLink(link);
    setHexScrollRequest({ id: link.id, byte: link.range.start });
  }, []);

  const handleJsonFieldPin = useCallback(
    (path: JsonPathSegment[]) => {
      if (selectedPacketId === null) return;
      const span = fieldIndex.resolvePath(path);
      if (!span) return;
      linkIdRef.current += 1;
      togglePinnedLink({
        id: linkIdRef.current,
        packetId: selectedPacketId,
        path,
        pathKey: jsonPathKey(path),
        range: { start: span.start, end: span.end },
        label: formatJsonPath(path),
        source: "json",
      });
    },
    [fieldIndex, selectedPacketId, togglePinnedLink],
  );

  const handleBytePinField = useCallback(
    (location: ByteFieldLocation) => {
      if (selectedPacketId === null || location.kind === "unmapped") return;
      const path = location.kind === "field" ? location.path : null;
      linkIdRef.current += 1;
      togglePinnedLink({
        id: linkIdRef.current,
        packetId: selectedPacketId,
        path,
        pathKey: path ? jsonPathKey(path) : null,
        range: { start: location.range.start, end: location.range.end },
        label: path ? formatJsonPath(path) : "packet_id",
        source: "hex",
      });
    },
    [selectedPacketId, togglePinnedLink],
  );

  const handleClearLink = useCallback(() => {
    hoverLinkRef.current = null;
    pinnedLinkRef.current = null;
    setHoverLink(null);
    setPinnedLink(null);
    setHexScrollRequest(null);
  }, []);

  return {
    fieldMap,
    fieldMapStatus,
    activeLink,
    linkedField,
    hexScrollRequest,
    handleJsonFieldHover,
    handleByteHoverField,
    handleJsonFieldPin,
    handleBytePinField,
    handleClearLink,
  };
}
