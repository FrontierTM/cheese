import type {
  ByteRange,
  JsonPathSegment,
  PacketDirection,
  PacketFieldMap,
  ProtocolState,
} from "@shared/contracts/models";
// @ts-expect-error -- minecraft-protocol does not publish types for its internal datatype modules.
import minecraftTypes from "minecraft-protocol/src/datatypes/minecraft";
import nbt from "prismarine-nbt";
import { ProtoDef, utils as protodefUtils } from "protodef";

/**
 * Lazy field-to-byte map extraction for captured packets.
 *
 * NMP's compiled deserializer does not expose field offsets. When a user
 * selects a packet, this module re-reads the raw payload with protodef's
 * interpreted reader and instruments containers/arrays so every named field
 * (and array element) records its byte range. It runs on selection only, never
 * on the capture path.
 *
 * The output paths match the sanitised JSON tree: the packet `params` object is
 * the root (`[]`), object keys are strings and array indices are numbers. The
 * packet id varint is returned separately as `header`.
 */

export interface FieldSpanRequest {
  version: string;
  state: ProtocolState;
  direction: PacketDirection;
  /** Raw payload (packet id varint + body). */
  raw: Uint8Array;
}

type MinecraftDataLookup = (version: string) => { protocol?: unknown } | null;

interface FieldSpanInternal {
  path: JsonPathSegment[];
  start: number;
  end: number;
}

interface SpanState {
  currentPath: JsonPathSegment[];
  spans: FieldSpanInternal[];
  truncated: boolean;
  /** Depth counter: nested reads inside large/capped arrays skip span recording. */
  suppressed: number;
}

type ReadResult = { value: any; size: number };
type ReadFn = (
  this: SpanProto,
  buffer: Buffer,
  offset: number,
  typeArgs: any,
  rootNode: any,
) => ReadResult;
type TypeEntry = [ReadFn, unknown, unknown, unknown?];

interface SpanProto {
  __spanState?: SpanState;
  types: Record<string, TypeEntry>;

  addTypes(types: unknown): void;

  addProtocol(protocolData: unknown, path: string[]): void;

  read(buffer: Buffer, offset: number, type: unknown, rootNode: unknown): ReadResult;

  parsePacketBuffer(type: string, buffer: Buffer): { data: any; metadata: { size: number } };
}

/** Upper bound on spans returned for one packet (keeps RPC payloads small). */
export const MAX_FIELD_SPANS = 4_000;
/** Arrays with more elements than this keep only their array-level span. */
export const MAX_RECORDED_ARRAY_ELEMENTS = 512;

function tryDoc<T>(fn: () => T, field: string): T {
  try {
    return fn();
  } catch (error) {
    const err = error as Error & { field?: string };
    err.field = err.field ? `${field}.${err.field}` : field;
    throw err;
  }
}

function recordSpan(state: SpanState, path: JsonPathSegment[], start: number, end: number): void {
  if (state.suppressed > 0 || end <= start) return;
  if (state.spans.length >= MAX_FIELD_SPANS) {
    state.truncated = true;
    // Keep shallow packet fields (the `params` root and top-level fields) even
    // after the cap so unmapped trailing fields still have a coarse range.
    if (path.length > 3) return;
  }
  state.spans.push({ path: path.slice(), start, end });
}

function beginLoopElement(
  state: SpanState,
  canRecordElements: boolean,
  suppressedRemainder: boolean,
  index: number,
): { trackElement: boolean; suppressedRemainder: boolean } {
  const trackElement =
    canRecordElements &&
    !suppressedRemainder &&
    index < MAX_RECORDED_ARRAY_ELEMENTS &&
    state.spans.length < MAX_FIELD_SPANS - 4;
  if (canRecordElements && !suppressedRemainder && !trackElement) {
    state.truncated = true;
    state.suppressed += 1;
    return { trackElement, suppressedRemainder: true };
  }
  return { trackElement, suppressedRemainder };
}

function readLoopElement(
  proto: SpanProto,
  state: SpanState,
  basePath: JsonPathSegment[],
  buffer: Buffer,
  cursor: number,
  type: unknown,
  index: number,
  trackElement: boolean,
): ReadResult {
  if (!trackElement) return proto.read(buffer, cursor, type, {});
  const elementStart = cursor;
  const elementPath = [...basePath, index];
  state.currentPath = elementPath;
  let results: ReadResult;
  try {
    results = proto.read(buffer, cursor, type, {});
  } finally {
    state.currentPath = basePath;
  }
  recordSpan(state, elementPath, elementStart, cursor + results.size);
  return results;
}

function installTracking(proto: SpanProto): SpanState {
  const state: SpanState = {
    currentPath: [],
    spans: [],
    truncated: false,
    suppressed: 0,
  };
  proto.__spanState = state;

  const containerType = proto.types.container;
  const arrayType = proto.types.array;
  const metadataLoopType = proto.types.entityMetadataLoop;
  const topBitArrayType = proto.types.topBitSetTerminatedArray;

  if (containerType) {
    const trackedContainer: ReadFn = function trackedContainer(buffer, offset, typeArgs, context) {
      const st = this.__spanState;
      if (!st) throw new Error("Span tracking is not installed.");
      const basePath = st.currentPath;
      const results: { value: Record<string, any>; size: number } = {
        value: { "..": context },
        size: 0,
      };
      for (const field of typeArgs as Array<{ type: unknown; name?: string; anon?: boolean }>) {
        const { type, name, anon } = field;
        tryDoc(() => {
          const fieldStart = offset;
          const tracked =
            st.suppressed === 0 && !anon && typeof name === "string" && name.length > 0;
          const childPath = tracked ? [...basePath, name] : basePath;
          if (tracked) st.currentPath = childPath;
          let readResults: ReadResult;
          try {
            readResults = this.read(buffer, offset, type, results.value);
          } finally {
            if (tracked) st.currentPath = basePath;
          }
          results.size += readResults.size;
          offset += readResults.size;
          if (tracked) recordSpan(st, childPath, fieldStart, offset);
          if (anon) {
            if (readResults.value !== undefined && readResults.value !== null) {
              for (const key of Object.keys(readResults.value as object)) {
                results.value[key] = (readResults.value as Record<string, unknown>)[key];
              }
            }
          } else if (typeof name === "string") {
            results.value[name] = readResults.value;
          }
        }, name || "unknown");
      }
      delete results.value[".."];
      return results;
    };
    proto.types.container = [
      trackedContainer,
      containerType[1],
      containerType[2],
      ...(containerType.length > 3 ? [containerType[3]] : []),
    ] as TypeEntry;
  }

  if (arrayType) {
    const trackedArray: ReadFn = function trackedArray(buffer, offset, typeArgs, rootNode) {
      const st = this.__spanState;
      if (!st) throw new Error("Span tracking is not installed.");
      const basePath = st.currentPath;
      const results: { value: unknown[]; size: number } = { value: [], size: 0 };
      const countInfo = protodefUtils.getCount.call(
        this as unknown as ProtoDef,
        buffer,
        offset,
        typeArgs,
        rootNode,
      ) as { count: number; size: number };
      let count = countInfo.count;
      offset += countInfo.size;
      results.size += countInfo.size;

      if (!Number.isInteger(count) || count < 0) count = 0;
      const canRecordElements =
        st.suppressed === 0 &&
        count <= MAX_RECORDED_ARRAY_ELEMENTS &&
        st.spans.length < MAX_FIELD_SPANS - 4;
      if (!canRecordElements && count > 0) st.truncated = true;
      if (!canRecordElements) st.suppressed += 1;

      try {
        for (let index = 0; index < count; index += 1) {
          const trackElement =
            canRecordElements &&
            st.spans.length < MAX_FIELD_SPANS - 4 &&
            index < MAX_RECORDED_ARRAY_ELEMENTS;
          if (canRecordElements && !trackElement) st.truncated = true;

          if (trackElement) {
            const elementStart = offset;
            const elementPath = [...basePath, index];
            st.currentPath = elementPath;
            let res: ReadResult;
            try {
              res = tryDoc(() => this.read(buffer, offset, typeArgs.type, rootNode), String(index));
            } finally {
              st.currentPath = basePath;
            }
            results.size += res.size;
            offset += res.size;
            recordSpan(st, elementPath, elementStart, offset);
            results.value.push(res.value);
          } else {
            if (canRecordElements) st.suppressed += 1;
            try {
              const res = tryDoc(
                () => this.read(buffer, offset, typeArgs.type, rootNode),
                String(index),
              );
              results.size += res.size;
              offset += res.size;
              results.value.push(res.value);
            } finally {
              if (canRecordElements) st.suppressed -= 1;
            }
          }
        }
      } finally {
        if (!canRecordElements) st.suppressed -= 1;
      }
      return results;
    };
    proto.types.array = [
      trackedArray,
      arrayType[1],
      arrayType[2],
      ...(arrayType.length > 3 ? [arrayType[3]] : []),
    ] as TypeEntry;
  }

  if (metadataLoopType) {
    const trackedMetadataLoop: ReadFn = function trackedEntityMetadataLoop(
      buffer,
      offset,
      typeArgs,
      _rootNode,
    ) {
      const st = this.__spanState;
      if (!st) throw new Error("Span tracking is not installed.");
      const basePath = st.currentPath;
      let cursor = offset;
      const metadata: unknown[] = [];
      const { type, endVal } = typeArgs as { type: unknown; endVal: number };
      const canRecordElements = st.suppressed === 0 && st.spans.length < MAX_FIELD_SPANS - 4;
      if (!canRecordElements) st.suppressed += 1;
      let suppressedRemainder = false;
      try {
        while (true) {
          if (offset + 1 > buffer.length) {
            throw new (protodefUtils.PartialReadError as new () => Error)();
          }
          const item = buffer.readUInt8(cursor);
          if (item === endVal) {
            return { value: metadata, size: cursor + 1 - offset };
          }
          const index = metadata.length;
          const plan = beginLoopElement(st, canRecordElements, suppressedRemainder, index);
          suppressedRemainder = plan.suppressedRemainder;
          const results = readLoopElement(
            this,
            st,
            basePath,
            buffer,
            cursor,
            type,
            index,
            plan.trackElement,
          );
          metadata.push(results.value);
          cursor += results.size;
        }
      } finally {
        if (suppressedRemainder) st.suppressed -= 1;
        if (!canRecordElements) st.suppressed -= 1;
      }
    };
    proto.types.entityMetadataLoop = [
      trackedMetadataLoop,
      metadataLoopType[1],
      metadataLoopType[2],
      ...(metadataLoopType.length > 3 ? [metadataLoopType[3]] : []),
    ] as TypeEntry;
  }

  if (topBitArrayType) {
    const trackedTopBitArray: ReadFn = function trackedTopBitSetTerminatedArray(
      buffer,
      offset,
      typeArgs,
      _rootNode,
    ) {
      const st = this.__spanState;
      if (!st) throw new Error("Span tracking is not installed.");
      const basePath = st.currentPath;
      const { type } = typeArgs as { type: unknown };
      let cursor = offset;
      const values: unknown[] = [];
      const canRecordElements = st.suppressed === 0 && st.spans.length < MAX_FIELD_SPANS - 4;
      if (!canRecordElements) st.suppressed += 1;
      let suppressedRemainder = false;
      try {
        while (true) {
          if (offset + 1 > buffer.length) {
            throw new (protodefUtils.PartialReadError as new () => Error)();
          }
          const item = buffer.readUInt8(cursor);
          buffer[cursor] = (buffer[cursor] ?? 0) & 127;
          const index = values.length;
          const plan = beginLoopElement(st, canRecordElements, suppressedRemainder, index);
          suppressedRemainder = plan.suppressedRemainder;
          const results = readLoopElement(
            this,
            st,
            basePath,
            buffer,
            cursor,
            type,
            index,
            plan.trackElement,
          );
          values.push(results.value);
          cursor += results.size;
          if ((item & 128) === 0) {
            return { value: values, size: cursor - offset };
          }
        }
      } finally {
        if (suppressedRemainder) st.suppressed -= 1;
        if (!canRecordElements) st.suppressed -= 1;
      }
    };
    proto.types.topBitSetTerminatedArray = [
      trackedTopBitArray,
      topBitArrayType[1],
      topBitArrayType[2],
      ...(topBitArrayType.length > 3 ? [topBitArrayType[3]] : []),
    ] as TypeEntry;
  }

  return state;
}

function buildSpanProto(
  minecraftData: MinecraftDataLookup,
  version: string,
  state: ProtocolState,
  direction: PacketDirection,
): SpanProto | null {
  const data = minecraftData(version);
  if (!data?.protocol) return null;

  const proto = new ProtoDef(false) as unknown as SpanProto;
  proto.addTypes(minecraftTypes);
  installTracking(proto);
  proto.addProtocol(data.protocol, [state, direction === "incoming" ? "toClient" : "toServer"]);
  // NMP's own serializer module has a typo here (addTypesToInterperter), so
  // interpreted parsing has to register the prismarine-nbt types itself.
  nbt.addTypesToInterpreter(
    "big",
    proto as unknown as Parameters<typeof nbt.addTypesToInterpreter>[1],
  );
  return proto;
}

function finalizeFieldMap(state: SpanState): PacketFieldMap {
  let header: ByteRange | null = null;
  const byPath = new Map<string, FieldSpanInternal>();

  for (const span of state.spans) {
    const [head, ...rest] = span.path;
    if (head === "name") {
      header ??= { start: span.start, end: span.end };
      continue;
    }
    if (head !== "params") continue;
    const key = JSON.stringify(rest);
    byPath.set(key, { path: rest, start: span.start, end: span.end });
  }

  const spans = [...byPath.values()].sort(
    (a, b) =>
      a.start - b.start ||
      b.end - a.end ||
      a.path.length - b.path.length ||
      JSON.stringify(a.path).localeCompare(JSON.stringify(b.path)),
  );

  return {
    header,
    spans,
    truncated: state.truncated,
  };
}

/**
 * Creates the cached span extractor used by the slim runtime bundle. Future
 * calls reuse the interpreted protocol instance per version/state/direction.
 */
export function createFieldSpanExtractor(
  minecraftData: MinecraftDataLookup,
): (request: FieldSpanRequest) => PacketFieldMap | null {
  const cache = new Map<string, SpanProto | null>();

  return (request) => {
    try {
      const key = `${request.version}\u0000${request.state}\u0000${request.direction}`;
      let proto = cache.get(key);
      if (proto === undefined) {
        proto = buildSpanProto(minecraftData, request.version, request.state, request.direction);
        cache.set(key, proto);
      }
      if (!proto) return null;

      const state = proto.__spanState;
      if (!state) return null;
      state.currentPath = [];
      state.spans = [];
      state.truncated = false;
      state.suppressed = 0;

      const buffer = Buffer.from(request.raw);
      const parsed = proto.parsePacketBuffer("packet", buffer);
      if (!parsed || typeof parsed.data !== "object" || parsed.data === null) return null;
      // Trailing bytes (a resilience diagnostic) mean the stored data may be
      // synthetic rather than the decoded params, so do not offer field paths.
      if (parsed.metadata?.size !== buffer.length) return null;

      return finalizeFieldMap(state);
    } catch {
      return null;
    }
  };
}
