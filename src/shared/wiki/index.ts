import {
  DEFAULT_WIKI_DEVELOPMENT_URL,
  DEFAULT_WIKI_URL,
  type PacketDirection,
  type PacketWikiTarget,
  type ProtocolState,
  type WikiMatchKind,
} from "@shared/contracts/models";
import { payloadBasePacketName } from "@shared/protocol/customPayload";
import { WIKI_ANCHOR_TITLES, WIKI_PACKET_ANCHORS } from "./wikiPacketMap";
import {
  WIKI_HISTORICAL_ANCHOR_TITLES,
  WIKI_REVISION_DATA,
  WIKI_VERSION_PAGES,
} from "./wikiVersionData";

/** Wiki page snapshot used for the curated packet map (refreshed manually). */
export const WIKI_PAGE = {
  title: "Java Edition protocol/Packets",
  version: "26.3",
  protocol: 777,
  snapshotDate: "2026-12-24",
  revision: "3944637",
  url: DEFAULT_WIKI_URL,
} as const;

/** State-level fallback anchors on the stable wiki page (detail sections). */
export const WIKI_STATE_FALLBACKS: Readonly<
  Record<ProtocolState, { anchor: string; heading: string }>
> = {
  handshaking: { anchor: "Handshaking_2", heading: "Handshaking" },
  status: { anchor: "Status_2", heading: "Status" },
  login: { anchor: "Login_2", heading: "Login" },
  configuration: { anchor: "Configuration_2", heading: "Configuration" },
  play: { anchor: "Play_2", heading: "Play" },
};

export interface PacketWikiInput {
  version: string;
  protocol: number;
  state: ProtocolState;
  direction: PacketDirection;
  /** Captured packet name; a custom-payload `|channel` suffix is ignored. */
  name: string;
  /** Override for the stable wiki page URL; defaults to DEFAULT_WIKI_URL. */
  wikiUrl?: string;
}

function releaseParts(version: string): number[] | null {
  const match = version.match(/^(\d+(?:\.\d+)*)$/);
  if (!match) return null;
  return (match[1] ?? "").split(".").map((part) => Number(part));
}

function compareNumericParts(left: number[], right: number[]): -1 | 0 | 1 {
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const a = left[index] ?? 0;
    const b = right[index] ?? 0;
    if (a < b) return -1;
    if (a > b) return 1;
  }
  return 0;
}

/**
 * Compare a Minecraft version label with the wiki page's documented release
 * (26.3). Handles releases, pre-releases/RCs, and legacy year-week snapshots
 * whose protocol numbers are sentinel values (for example 21w07a = 1073741839).
 */
export function compareMinecraftVersionToWiki(version: string): -1 | 0 | 1 {
  const target = releaseParts(WIKI_PAGE.version) ?? [0];
  const trimmed = version.trim();

  const prerelease = trimmed.match(/^(\d+(?:\.\d+)*)-(?:pre|rc)\d+$/i);
  const baseParts = prerelease ? releaseParts(prerelease[1] ?? "") : releaseParts(trimmed);
  if (baseParts) {
    const comparison = compareNumericParts(baseParts, target);
    if (comparison !== 0) return comparison;
    // A pre-release/RC of the documented release predates the final release.
    return prerelease ? -1 : 0;
  }

  const snapshot = trimmed.match(/^(\d{2})w(\d{2})([a-z])$/i);
  if (snapshot) {
    const year = 2000 + Number(snapshot[1]);
    if (year < 2026) return -1;
    if (year > 2026) return 1;
    const week = Number(snapshot[2]);
    return week <= 26 ? -1 : 1;
  }

  // Unknown label shape: treat it as the documented release family.
  return 0;
}

export function wikiBasePacketName(name: string): string {
  const base = payloadBasePacketName(name);
  const pipe = base.indexOf("|");
  return pipe >= 0 ? base.slice(0, pipe) : base;
}

function stripFragment(rawUrl: string | undefined): string {
  const trimmed = rawUrl?.trim() || DEFAULT_WIKI_URL;
  const hash = trimmed.indexOf("#");
  const base = hash >= 0 ? trimmed.slice(0, hash) : trimmed;
  return base || DEFAULT_WIKI_URL;
}

function buildWikiUrl(baseUrl: string, anchor: string | null): string {
  return anchor ? `${baseUrl}#${anchor}` : baseUrl;
}

function withWikiRevision(baseUrl: string, revision: number): string {
  const separator = baseUrl.includes("?") ? "&" : "?";
  return `${baseUrl}${separator}oldid=${revision}`;
}

function anchorHeading(anchor: string): string {
  return (
    WIKI_ANCHOR_TITLES[anchor] ??
    WIKI_HISTORICAL_ANCHOR_TITLES[anchor] ??
    anchor.replaceAll("_", " ")
  );
}

const UNKNOWN_PACKET_PREFIX = "unknown_packet";

export function resolvePacketWikiTarget(input: PacketWikiInput): PacketWikiTarget {
  const baseName = wikiBasePacketName(input.name);
  const key = `${input.state}/${input.direction}/${baseName}`;
  const relation = compareMinecraftVersionToWiki(input.version);
  const newerThanWiki = relation > 0;
  const baseUrl = stripFragment(input.wikiUrl);
  const unknownName = baseName.startsWith(UNKNOWN_PACKET_PREFIX);

  // Versions newer than the snapshot use the live page + development page hint.
  // Older/equal versions use the revision that documents their own protocol.
  const versionPage = !newerThanWiki ? WIKI_VERSION_PAGES[input.version] : undefined;
  const revisionData =
    versionPage && !versionPage.current
      ? WIKI_REVISION_DATA[String(versionPage.revision)]
      : undefined;

  const notes: string[] = [];
  let anchor: string | null = null;
  let heading: string;
  let match: WikiMatchKind;
  let pageUrl: string;
  let pageVersion: string;
  let pageProtocol: number;
  let pageRevision: number | undefined;
  let pageTimestamp: string | undefined;
  let archived = false;
  let pageMatchesVersion: boolean;

  if (revisionData) {
    archived = true;
    pageRevision = revisionData.revision;
    pageTimestamp = revisionData.timestamp;
    pageVersion = revisionData.version;
    pageProtocol = revisionData.protocol;
    pageUrl = withWikiRevision(baseUrl, revisionData.revision);
    pageMatchesVersion = pageVersion === input.version && pageProtocol === input.protocol;
    const mapped = revisionData.anchors[key];
    if (mapped) {
      const approximate = mapped.startsWith("~");
      anchor = approximate ? mapped.slice(1) : mapped;
      heading = anchorHeading(anchor);
      match = approximate ? "approximate" : "exact";
    } else {
      anchor = revisionData.stateAnchors[input.state] || null;
      heading = WIKI_STATE_FALLBACKS[input.state].heading;
      match = "state";
    }
    if (!pageMatchesVersion) {
      const layout =
        pageProtocol === input.protocol
          ? "Same protocol, so section layouts match."
          : "Field layouts can differ between these protocols.";
      notes.push(
        `Showing the archived wiki revision (${revisionData.revision}) that documents Java ${pageVersion} (protocol ${pageProtocol}); this packet is from Java ${input.version} (protocol ${input.protocol}). ${layout}`,
      );
    }
  } else {
    // Current snapshot or an unknown older label: keep the live page mapping.
    const mapped = WIKI_PACKET_ANCHORS[key];
    pageUrl = baseUrl;
    pageVersion = WIKI_PAGE.version;
    pageProtocol = WIKI_PAGE.protocol;
    pageMatchesVersion = relation === 0 && input.protocol === WIKI_PAGE.protocol;
    if (mapped) {
      const approximate = mapped.startsWith("~");
      anchor = approximate ? mapped.slice(1) : mapped;
      heading = anchorHeading(anchor);
      match = approximate ? "approximate" : "exact";
    } else {
      anchor = WIKI_STATE_FALLBACKS[input.state].anchor;
      heading = WIKI_STATE_FALLBACKS[input.state].heading;
      match = "state";
    }
    if (relation < 0) {
      notes.push(
        `Wiki page documents Java ${WIKI_PAGE.version} (protocol ${WIKI_PAGE.protocol}); this packet is from Java ${input.version} (protocol ${input.protocol}). Section matched by packet name — field layouts can differ for older versions.`,
      );
    } else if (relation > 0) {
      notes.push(
        `This packet is from Java ${input.version} (protocol ${input.protocol}), newer than the wiki page's documented Java ${WIKI_PAGE.version} (protocol ${WIKI_PAGE.protocol}). Section matched by packet name; check the development page for recent changes.`,
      );
    } else if (!pageMatchesVersion) {
      notes.push(
        `This packet reports protocol ${input.protocol}, while the wiki page documents Java ${WIKI_PAGE.version} (protocol ${WIKI_PAGE.protocol}). Section matched by packet name; field layouts can differ.`,
      );
    }
  }

  if (match === "approximate") {
    notes.push(
      archived
        ? "Mapped to the closest section on this version's wiki revision because the packet was renamed or merged across versions."
        : "Mapped to the closest current wiki section because this packet was renamed or merged across versions.",
    );
  } else if (match === "state") {
    notes.push(
      unknownName
        ? `No wiki section is available for unknown packet "${baseName}"; showing the ${heading} section instead.`
        : `No wiki section is mapped to "${baseName}" for this state; showing the ${heading} section instead.`,
    );
  }
  const url = buildWikiUrl(pageUrl, anchor);

  return {
    version: input.version,
    protocol: input.protocol,
    state: input.state,
    direction: input.direction,
    bound: input.direction === "incoming" ? "clientbound" : "serverbound",
    packetName: baseName,
    anchor,
    heading,
    url,
    pageUrl,
    pageTitle: WIKI_PAGE.title,
    pageVersion,
    pageProtocol,
    ...(pageRevision !== undefined ? { pageRevision } : {}),
    ...(pageTimestamp !== undefined ? { pageTimestamp } : {}),
    ...(archived ? { archived: true } : {}),
    pageMatchesVersion,
    newerThanWiki,
    match,
    note: notes.join(" "),
    ...(newerThanWiki ? { developmentUrl: DEFAULT_WIKI_DEVELOPMENT_URL } : {}),
  };
}
