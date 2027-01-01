import type { PacketDirection, PacketEntityInfo, ProtocolState } from "@shared/contracts/models";
import { buildChunkScene } from "./chunkPacket";
import { MINECRAFT_COLORS, normalizeMinecraftColor } from "./colors";
import { type DialogView, parseDialogView } from "./dialog";
import { buildEntityScene } from "./entityPacket";
import { asRecord, field, finiteNumber, recordOf, type UnknownRecord } from "./fields";
import { buildMapScene } from "./mapPacket";
import { simplifyNbtValue } from "./nbt";
import { appendTextRun, defaultTextStyle, sameTextStyle } from "./style";
import {
  parseLegacyRuns,
  parseTextComponent,
  runsToPlainText,
  translateMinecraftKey,
} from "./text";
import type { MinecraftTextRun } from "./textTypes";

export type BossBarColorName = "pink" | "blue" | "red" | "green" | "yellow" | "purple" | "white";

export interface PacketRenderInput {
  version: string;
  state: ProtocolState;
  direction: PacketDirection;
  name: string;
  data: unknown;
  /** Full raw payload bytes (packet id + body) when available for binary packet renders. */
  raw?: Uint8Array;
  /** Entity spawn/skin information derived from the packet summary. */
  entities?: PacketEntityInfo;
}

interface SceneBase {
  label: string;
  /** Short contextual note rendered under the preview stage. */
  note?: string;
}

export interface ChatRenderScene extends SceneBase {
  kind: "chat";
  /** Presentation channel only; all chat lines render with the same overlay. */
  channel: "chat" | "system" | "player" | "outgoing";
  lines: MinecraftTextRun[];
}

interface ActionBarRenderScene extends SceneBase {
  kind: "action_bar";
  text: MinecraftTextRun[];
}

export interface TitleRenderScene extends SceneBase {
  kind: "title";
  title: MinecraftTextRun[];
  subtitle: MinecraftTextRun[];
  times: { fadeIn: number; stay: number; fadeOut: number } | null;
  cleared: boolean;
}

export interface BossBarRenderScene extends SceneBase {
  kind: "boss_bar";
  title: MinecraftTextRun[];
  health: number | null;
  color: BossBarColorName;
  dividers: number;
  flags: number;
  action: number;
  removed: boolean;
}

interface ScoreboardLine {
  display: MinecraftTextRun[];
  value: string;
}

export interface ScoreboardRenderScene extends SceneBase {
  kind: "scoreboard";
  title: MinecraftTextRun[];
  lines: ScoreboardLine[];
  objectiveName: string | null;
  slot: "sidebar" | "list" | "below_name";
  removed: boolean;
}

interface TabListPlayerRender {
  name: MinecraftTextRun[];
  ping: number | null;
  gamemode: string | null;
}

export interface TabListRenderScene extends SceneBase {
  kind: "tab_list";
  header: MinecraftTextRun[];
  footer: MinecraftTextRun[];
  players: TabListPlayerRender[];
}

export interface MenuSlotRender {
  slot: number;
  itemId: string;
  itemName: string;
  count: number;
}

export interface MenuRenderScene extends SceneBase {
  kind: "menu";
  title: MinecraftTextRun[];
  containerType: string | null;
  windowId: number | null;
  stateId: number | null;
  columns: number;
  rows: number;
  inventoryColumns: number;
  inventoryRows: number;
  hasHotbar: boolean;
  containerSlots: number;
  containerStart: number;
  inventoryStart: number;
  hotbarStart: number;
  slots: MenuSlotRender[];
  cursor: MenuSlotRender | null;
  focusSlot: number | null;
}

export interface DialogRenderScene extends SceneBase {
  kind: "dialog";
  dialog: DialogView;
}

export interface ServerListRenderScene extends SceneBase {
  kind: "server_list";
  motd: MinecraftTextRun[];
}

export interface DisconnectRenderScene extends SceneBase {
  kind: "disconnect";
  reason: MinecraftTextRun[];
}

export interface TeamRenderScene extends SceneBase {
  kind: "team";
  teamName: string | null;
  prefix: MinecraftTextRun[];
  suffix: MinecraftTextRun[];
  sample: MinecraftTextRun[];
  players: string[];
  teamColor: string | null;
  mode: string;
}

interface TextEntryRender {
  label: string;
  runs: MinecraftTextRun[];
}

export interface TextRenderScene extends SceneBase {
  kind: "text";
  entries: TextEntryRender[];
}

export interface MapIconRender {
  type: string;
  x: number;
  y: number;
  rotation: number;
  label?: string;
}

export interface MapRenderScene extends SceneBase {
  kind: "map";
  mapId: number | null;
  scale: number;
  locked: boolean;
  tracking: boolean;
  width: number;
  height: number;
  /** 128×128 RGBA pixel buffer (transparent pixels show the parchment background). */
  pixels: Uint8Array;
  icons: MapIconRender[];
  columns: number;
  rows: number;
  offsetX: number;
  offsetY: number;
  partial: boolean;
  hasPixelData: boolean;
  paintedPixels: number;
  parchmentColor: number;
}

export interface ChunkColumnRender {
  x: number;
  z: number;
  height: number | null;
  block: string | null;
  color: string | null;
}

export interface ChunkBlockCountRender {
  block: string;
  count: number;
  color: string;
}

export interface ChunkRenderScene extends SceneBase {
  kind: "chunk";
  chunkX: number;
  chunkZ: number;
  minY: number;
  sectionCount: number;
  presentSections: number;
  nonEmptySections: number;
  /** 16×16 columns ordered by z then x (row-major). */
  columns: ChunkColumnRender[];
  blockCounts: ChunkBlockCountRender[];
  biomeIds: number[];
  blockEntities: number;
  hasBlockData: boolean;
  rawBytes: number;
  reason?: string;
}

export interface EntityMetadataRowRender {
  key: string;
  label: string;
  type: string;
  value: string;
}

export interface EntityEquipmentRender {
  slot: string;
  item: string;
}

export interface EntityVectorRender {
  x: number;
  y: number;
  z: number;
}

export interface EntityRenderScene extends SceneBase {
  kind: "entity";
  action: "spawn" | "update" | "remove";
  event: string;
  entityId: number | null;
  entityType: string | null;
  entityName: string;
  nameRuns: MinecraftTextRun[] | null;
  uuid: string | null;
  playerName: string | null;
  skinUrl: string | null;
  slim: boolean;
  position: EntityVectorRender | null;
  rotation: { yaw: number | null; pitch: number | null; headYaw: number | null };
  velocity: EntityVectorRender | null;
  delta: EntityVectorRender | null;
  metadata: EntityMetadataRowRender[];
  equipment: EntityEquipmentRender[];
  removedIds: number[];
  onGround: boolean | null;
  details: Array<{ label: string; value: string }>;
}

export interface UnsupportedRenderScene extends SceneBase {
  kind: "unsupported";
  message: string;
  supported: readonly string[];
}

export type PacketRenderScene =
  | ChatRenderScene
  | ActionBarRenderScene
  | TitleRenderScene
  | BossBarRenderScene
  | ScoreboardRenderScene
  | TabListRenderScene
  | MenuRenderScene
  | DialogRenderScene
  | ServerListRenderScene
  | DisconnectRenderScene
  | TeamRenderScene
  | TextRenderScene
  | MapRenderScene
  | ChunkRenderScene
  | EntityRenderScene
  | UnsupportedRenderScene;

const SUPPORTED_PACKET_RENDER_HINTS: readonly string[] = [
  "chat",
  "system_chat",
  "player_chat",
  "profileless_chat",
  "action_bar",
  "set_title_text / set_title_subtitle",
  "boss_bar",
  "scoreboard_objective / scoreboard_score",
  "playerlist_header / player_info / player_remove",
  "open_window / open_horse_window",
  "window_items / set_slot / set_cursor_item / close_window",
  "trade_list / open_book",
  "show_dialog",
  "server_data",
  "teams",
  "map",
  "map_chunk",
  "spawn_entity / entity_metadata / entity_move_look",
];

function hasVisibleRuns(runs: readonly MinecraftTextRun[]): boolean {
  return runs.some((run) => run.text.length > 0);
}

function optionalRuns(value: unknown): MinecraftTextRun[] | null {
  if (value === undefined || value === null) return null;
  const runs = parseTextComponent(value);
  return hasVisibleRuns(runs) ? runs : null;
}

function plainTextRuns(text: string, color?: string): MinecraftTextRun[] {
  return parseLegacyRuns(text, defaultTextStyle(color ? { color } : {}));
}

function unsupported(name: string, message?: string): UnsupportedRenderScene {
  return {
    kind: "unsupported",
    label: "No visual preview",
    message:
      message ??
      `${name} does not carry a renderable Minecraft text or screen surface in its decoded fields.`,
    supported: SUPPORTED_PACKET_RENDER_HINTS,
  };
}

function composeTemplateRuns(
  template: string,
  args: readonly MinecraftTextRun[][],
  baseStyle: ReturnType<typeof defaultTextStyle>,
): MinecraftTextRun[] {
  const runs: MinecraftTextRun[] = [];
  let cursor = 0;
  let sequential = 0;
  const pattern = /%(?:(\d+)\$)?s|%%/g;
  const pushText = (text: string) => {
    if (text) {
      runs.push({ text, style: { ...baseStyle } });
    }
  };
  let match: RegExpExecArray | null = pattern.exec(template);
  while (match) {
    pushText(template.slice(cursor, match.index));
    if (match[0] === "%%") {
      pushText("%");
    } else {
      const index = match[1] ? Number(match[1]) - 1 : sequential++;
      const argument = args[index];
      if (argument) {
        // Arguments keep explicit rich styling; unstyled parameter text
        // inherits the chat type decoration style like a vanilla parent style.
        const fallbackStyle = defaultTextStyle();
        for (const run of argument) {
          if (sameTextStyle(run.style, fallbackStyle)) {
            appendTextRun(runs, { text: run.text, style: { ...baseStyle } });
          } else {
            appendTextRun(runs, run);
          }
        }
      } else {
        pushText(match[0]);
      }
    }
    cursor = match.index + match[0].length;
    match = pattern.exec(template);
  }
  pushText(template.slice(cursor));
  return runs;
}

function chatTypeIndex(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === "string" && /^\d+$/.test(value.trim())) return Number(value);
  const record = recordOf(value);
  if (!record) return null;
  const holder = finiteNumber(field(record, "chatType", "chat_type", "id", "dialog"));
  return holder === null ? null : Math.trunc(holder);
}

function styleFromComponentStyle(raw: unknown): ReturnType<typeof defaultTextStyle> {
  const record = recordOf(raw);
  if (!record) return defaultTextStyle();
  const probe = parseTextComponent({ ...record, text: "x" });
  return probe[0]?.style ? { ...probe[0].style } : defaultTextStyle();
}

function chatParameterRuns(
  parameter: unknown,
  sender: MinecraftTextRun[],
  content: MinecraftTextRun[],
  target: MinecraftTextRun[],
): MinecraftTextRun[] {
  const value = typeof parameter === "string" ? parameter.toLowerCase() : parameter;
  if (value === "sender" || value === 1) return sender;
  if (value === "target" || value === 2) {
    return target.length > 0 ? target : plainTextRuns("Player");
  }
  return content;
}

// Built-in chat_type registry order (1.19+).
const BUILTIN_CHAT_TYPES: readonly {
  key: string;
  label: string;
  args: readonly ("sender" | "content" | "target")[];
  style?: Partial<ReturnType<typeof defaultTextStyle>>;
}[] = [
  { key: "chat.type.text", label: "Player chat", args: ["sender", "content"] },
  { key: "chat.type.announcement", label: "Player chat", args: ["sender", "content"] },
  {
    key: "commands.message.display.incoming",
    label: "Whisper",
    args: ["sender", "content"],
    style: { color: "#AAAAAA", italic: true },
  },
  {
    key: "commands.message.display.outgoing",
    label: "Whisper",
    args: ["target", "content"],
    style: { color: "#AAAAAA", italic: true },
  },
  { key: "chat.type.team.text", label: "Team chat", args: ["target", "sender", "content"] },
  { key: "chat.type.team.sent", label: "Team chat", args: ["target", "sender", "content"] },
  { key: "chat.type.emote", label: "Emote", args: ["sender", "content"] },
];

function composePlayerChat(
  sender: MinecraftTextRun[],
  content: MinecraftTextRun[],
  target: MinecraftTextRun[],
  typeValue: unknown,
): { runs: MinecraftTextRun[]; label: string } {
  const index = chatTypeIndex(typeValue);
  const typeRecord = recordOf(typeValue);
  const inlineData = recordOf(field(typeRecord, "data")) ?? typeRecord;
  const inlineProfile = recordOf(field(inlineData, "chat"));
  if (inlineProfile && typeof field(inlineProfile, "translationKey") === "string") {
    const key = String(field(inlineProfile, "translationKey"));
    const template = translateMinecraftKey(key) ?? key;
    const baseStyle = styleFromComponentStyle(field(inlineProfile, "style"));
    const parameters = Array.isArray(field(inlineProfile, "parameters"))
      ? (field(inlineProfile, "parameters") as unknown[])
      : [];
    const args = parameters.map((parameter) =>
      chatParameterRuns(parameter, sender, content, target),
    );
    const label =
      BUILTIN_CHAT_TYPES.find((entry) => entry.key === key)?.label ??
      (key.includes("message") ? "Whisper" : "Player chat");
    return {
      runs: composeTemplateRuns(template, args, baseStyle),
      label,
    };
  }

  const builtin = index === null ? BUILTIN_CHAT_TYPES[0] : BUILTIN_CHAT_TYPES[index];
  const selected = builtin ?? BUILTIN_CHAT_TYPES[0]!;
  const template = translateMinecraftKey(selected.key) ?? selected.key;
  const args = selected.args.map((arg) =>
    arg === "sender"
      ? sender
      : arg === "target"
        ? target.length > 0
          ? target
          : plainTextRuns("Player")
        : content,
  );
  return {
    runs: composeTemplateRuns(template, args, defaultTextStyle(selected.style)),
    label: selected.label,
  };
}

function renderChatPacket(
  record: UnknownRecord,
  direction: PacketDirection,
): PacketRenderScene | null {
  const rawMessage = field(record, "message");
  if (rawMessage === undefined) return null;
  const runs =
    direction === "outgoing" && typeof rawMessage === "string"
      ? parseLegacyRuns(rawMessage)
      : parseTextComponent(rawMessage);
  if (!hasVisibleRuns(runs)) return null;
  if (direction === "outgoing") {
    return {
      kind: "chat",
      label: "Outgoing chat",
      channel: "outgoing",
      lines: runs,
      note: "Client → server chat message.",
    };
  }
  const position = finiteNumber(field(record, "position"));
  if (position === 2) {
    return {
      kind: "action_bar",
      label: "Action bar",
      text: runs,
      note: "Legacy chat packet position 2 (above the hotbar).",
    };
  }
  if (position === 1) {
    return {
      kind: "chat",
      label: "System chat",
      channel: "system",
      lines: runs,
      note: "Legacy chat packet position 1.",
    };
  }
  return {
    kind: "chat",
    label: "Chat message",
    channel: "chat",
    lines: runs,
  };
}

function renderSystemChat(record: UnknownRecord): PacketRenderScene | null {
  const runs = parseTextComponent(field(record, "content", "text", "message"));
  if (!hasVisibleRuns(runs)) return null;
  const isActionBar =
    typeof record.isActionBar === "boolean"
      ? record.isActionBar
      : finiteNumber(field(record, "type")) === 2;
  if (isActionBar) {
    return {
      kind: "action_bar",
      label: "Action bar",
      text: runs,
      note: "system_chat with isActionBar = true.",
    };
  }
  return {
    kind: "chat",
    label: "System chat",
    channel: "system",
    lines: runs,
    note: "System chat message (server → client).",
  };
}

function renderPlayerChat(record: UnknownRecord): PacketRenderScene | null {
  const formattedRaw = field(record, "formattedMessage");
  const formatted = optionalRuns(formattedRaw);
  if (formatted && typeof formattedRaw !== "boolean") {
    return {
      kind: "chat",
      label: "Player chat",
      channel: "player",
      lines: formatted,
      note: "formattedMessage carries the complete decorated chat line.",
    };
  }

  const senderValue = field(record, "networkName", "senderName", "sender");
  const sender = optionalRuns(senderValue) ?? plainTextRuns("Player");
  const target = optionalRuns(field(record, "networkTargetName", "targetName", "target")) ?? [];
  const unsignedRaw = field(record, "unsignedChatContent", "unsignedContent");
  let content = optionalRuns(unsignedRaw);
  if (!content) {
    const plain = field(record, "plainMessage", "signedChatContent", "message");
    if (typeof plain === "string") content = plainTextRuns(plain);
    else if (plain !== undefined && plain !== null) content = parseTextComponent(plain);
    else content = [];
  }
  if (!hasVisibleRuns(content) && !hasVisibleRuns(sender)) return null;
  const composed = composePlayerChat(sender, content, target, field(record, "type"));
  return {
    kind: "chat",
    label: composed.label,
    channel: "player",
    lines: composed.runs,
    note: "Composed from the chat type, sender, and content fields.",
  };
}

function renderProfilelessChat(record: UnknownRecord): PacketRenderScene | null {
  const content = parseTextComponent(field(record, "message", "content"));
  if (!hasVisibleRuns(content)) return null;
  const sender = optionalRuns(field(record, "name", "sender")) ?? [];
  const target = optionalRuns(field(record, "target", "targetName")) ?? [];
  const composed = composePlayerChat(sender, content, target, field(record, "type"));
  return {
    kind: "chat",
    label: "Profileless chat",
    channel: "player",
    lines: composed.runs,
    note: "Profileless chat (sender display name + message).",
  };
}

function renderActionBar(record: UnknownRecord): PacketRenderScene | null {
  const runs = parseTextComponent(field(record, "text", "content"));
  if (!hasVisibleRuns(runs)) return null;
  return {
    kind: "action_bar",
    label: "Action bar",
    text: runs,
    note: "action_bar packet (above the hotbar).",
  };
}

function renderTitlePacket(record: UnknownRecord): PacketRenderScene | null {
  const action = finiteNumber(field(record, "action"));
  const text = optionalRuns(field(record, "text", "title"));
  const hasTimes =
    field(record, "fadeIn") !== undefined ||
    field(record, "stay") !== undefined ||
    field(record, "fadeOut") !== undefined;
  const times = hasTimes
    ? {
        fadeIn: finiteNumber(field(record, "fadeIn")) ?? 0,
        stay: finiteNumber(field(record, "stay")) ?? 0,
        fadeOut: finiteNumber(field(record, "fadeOut")) ?? 0,
      }
    : null;

  if (action === null) return null;
  if (action === 0 && text) {
    return {
      kind: "title",
      label: "Title",
      title: text,
      subtitle: [],
      times,
      cleared: false,
      note: "Legacy title packet action 0 (title text).",
    };
  }
  if (action === 1 && text) {
    return {
      kind: "title",
      label: "Subtitle",
      title: [],
      subtitle: text,
      times: null,
      cleared: false,
      note: "Legacy title packet action 1 (subtitle text).",
    };
  }
  if (action === 2 && text && !hasTimes) {
    return {
      kind: "action_bar",
      label: "Action bar",
      text,
      note: "Legacy title packet action 2 (action bar text).",
    };
  }
  if (hasTimes && (action === 2 || action === 3)) {
    return {
      kind: "title",
      label: "Title timing",
      title: [],
      subtitle: [],
      times,
      cleared: false,
      note: `Title timing · fade in ${times!.fadeIn} ticks, stay ${times!.stay} ticks, fade out ${times!.fadeOut} ticks.`,
    };
  }
  if ((action === 3 && !hasTimes) || action === 4 || action === 5) {
    return {
      kind: "title",
      label: "Title cleared",
      title: [],
      subtitle: [],
      times: null,
      cleared: true,
      note:
        action === 3 || action === 4
          ? `Legacy title packet action ${action} (hide title).`
          : `Legacy title packet action ${action} (reset title).`,
    };
  }
  return null;
}

function renderTitleTextPacket(
  record: UnknownRecord,
  kind: "title" | "subtitle" | "times" | "cleared",
): PacketRenderScene {
  if (kind === "times") {
    const times = {
      fadeIn: finiteNumber(field(record, "fadeIn")) ?? 0,
      stay: finiteNumber(field(record, "stay")) ?? 0,
      fadeOut: finiteNumber(field(record, "fadeOut")) ?? 0,
    };
    return {
      kind: "title",
      label: "Title timing",
      title: [],
      subtitle: [],
      times,
      cleared: false,
      note: "Title timing only; text is sent separately.",
    };
  }
  if (kind === "cleared") {
    return {
      kind: "title",
      label: "Title cleared",
      title: [],
      subtitle: [],
      times: null,
      cleared: true,
      note:
        record.reset === true
          ? "clear_titles (reset = true) clears title, subtitle, and timing."
          : "clear_titles clears the current title and subtitle.",
    };
  }
  const text = optionalRuns(field(record, "text", "content")) ?? [];
  return {
    kind: "title",
    label: kind === "title" ? "Title" : "Subtitle",
    title: kind === "title" ? text : [],
    subtitle: kind === "subtitle" ? text : [],
    times: null,
    cleared: false,
  };
}

const BOSS_BAR_COLORS: readonly BossBarColorName[] = [
  "pink",
  "blue",
  "red",
  "green",
  "yellow",
  "purple",
  "white",
];

function bossBarColor(value: unknown): BossBarColorName {
  if (typeof value === "string") {
    const lower = value.toLowerCase().replace(/^minecraft:/, "") as BossBarColorName;
    if (BOSS_BAR_COLORS.includes(lower)) return lower;
  }
  const index = finiteNumber(value);
  if (index !== null) {
    const color = BOSS_BAR_COLORS[Math.max(0, Math.min(6, Math.trunc(index)))];
    if (color) return color;
  }
  return "white";
}

function bossBarAction(value: unknown): number {
  if (typeof value === "string") {
    const index = [
      "add",
      "remove",
      "update_health",
      "update_title",
      "update_style",
      "update_flags",
    ].indexOf(value.toLowerCase());
    if (index >= 0) return index;
  }
  return Math.trunc(finiteNumber(value) ?? 0);
}

function renderBossBar(record: UnknownRecord): PacketRenderScene {
  const action = bossBarAction(field(record, "action"));
  const title = optionalRuns(field(record, "title")) ?? [];
  const healthRaw = finiteNumber(field(record, "health"));
  const health = healthRaw === null ? null : Math.max(0, Math.min(1, healthRaw));
  const color = bossBarColor(field(record, "color"));
  const dividers = Math.max(0, Math.trunc(finiteNumber(field(record, "dividers")) ?? 0));
  const flags = Math.max(0, Math.trunc(finiteNumber(field(record, "flags")) ?? 0));
  const removed = action === 1;
  let note: string | undefined;
  if (removed) note = "Boss bar removed.";
  else if (action === 0) note = "Boss bar added.";
  else if (action === 2) note = "Boss bar health updated.";
  else if (action === 3) note = "Boss bar title updated.";
  else if (action === 4) note = "Boss bar style updated.";
  else if (action === 5) note = "Boss bar flags updated.";
  return {
    kind: "boss_bar",
    label: "Boss bar",
    title,
    health,
    color,
    dividers,
    flags,
    action,
    removed,
    ...(note ? { note } : {}),
  };
}

function scoreboardSlot(value: unknown): "sidebar" | "list" | "below_name" {
  if (typeof value === "string") {
    const lower = value.toLowerCase();
    if (lower.includes("list") || lower === "tab_list" || lower === "0") return "list";
    if (lower.includes("below")) return "below_name";
    return "sidebar";
  }
  const index = finiteNumber(value);
  if (index === 0) return "list";
  if (index === 2) return "below_name";
  return "sidebar";
}

function renderScoreboardObjective(record: UnknownRecord): PacketRenderScene | null {
  const action = finiteNumber(field(record, "action")) ?? 0;
  const objectiveName = field(record, "name");
  const name = typeof objectiveName === "string" ? objectiveName : String(objectiveName ?? "");
  if (action === 1) {
    return {
      kind: "scoreboard",
      label: "Scoreboard objective",
      title: [],
      lines: [],
      objectiveName: name || null,
      slot: "sidebar",
      removed: true,
      note: `Objective "${name}" removed.`,
    };
  }
  const title = optionalRuns(field(record, "displayText")) ?? (name ? plainTextRuns(name) : []);
  if (!hasVisibleRuns(title)) return null;
  return {
    kind: "scoreboard",
    label: "Scoreboard objective",
    title,
    lines: [],
    objectiveName: name || null,
    slot: "sidebar",
    removed: false,
    note: `Objective "${name}" ${action === 2 ? "title updated" : "created"}; score lines arrive in scoreboard_score packets.`,
  };
}

function renderScoreboardDisplay(record: UnknownRecord): PacketRenderScene | null {
  const slot = scoreboardSlot(field(record, "position", "slot"));
  const nameRaw = field(record, "name", "objective");
  if (nameRaw === undefined) return null;
  const name = String(nameRaw);
  const title = name ? plainTextRuns(name) : [];
  return {
    kind: "scoreboard",
    label:
      slot === "sidebar"
        ? "Scoreboard sidebar"
        : slot === "list"
          ? "Scoreboard (tab list)"
          : "Scoreboard (below name)",
    title,
    lines: [],
    objectiveName: name || null,
    slot,
    removed: false,
    note: `Objective "${name}" displayed in ${slot.replace("_", " ")}.`,
  };
}

function renderScoreboardScore(record: UnknownRecord): PacketRenderScene | null {
  const itemName = field(record, "itemName", "entity_name", "entityName");
  if (itemName === undefined) return null;
  const objectiveName = field(record, "scoreName", "objective_name", "objectiveName");
  const action = finiteNumber(field(record, "action"));
  const removed = action === 1;
  const display =
    optionalRuns(field(record, "display_name", "displayName")) ?? parseTextComponent(itemName);
  const value = removed ? "" : finiteNumber(field(record, "value"));
  return {
    kind: "scoreboard",
    label: "Scoreboard line",
    title: [],
    lines: [{ display, value: value === null ? "" : String(value) }],
    objectiveName: objectiveName === undefined ? null : String(objectiveName),
    slot: "sidebar",
    removed,
    note: `Single score line for objective "${objectiveName ?? "?"}"${removed ? " (removed)" : ""}; the sidebar title comes from scoreboard_objective.`,
  };
}

function renderResetScore(record: UnknownRecord): PacketRenderScene | null {
  const itemName = field(record, "entity_name", "itemName");
  if (itemName === undefined) return null;
  const objectiveName = field(record, "objective_name", "objectiveName");
  return {
    kind: "scoreboard",
    label: "Scoreboard line removed",
    title: [],
    lines: [{ display: parseTextComponent(itemName), value: "" }],
    objectiveName: objectiveName === undefined ? null : String(objectiveName),
    slot: "sidebar",
    removed: true,
    note: "reset_score removes this score line from the sidebar.",
  };
}

function renderPlayerListHeader(record: UnknownRecord): PacketRenderScene | null {
  const header = optionalRuns(field(record, "header")) ?? [];
  const footer = optionalRuns(field(record, "footer")) ?? [];
  const visible = hasVisibleRuns(header) || hasVisibleRuns(footer);
  return {
    kind: "tab_list",
    label: visible ? "Tab list header" : "Tab list header cleared",
    header,
    footer,
    players: [],
    note: visible
      ? "Header and footer only; player rows are tracked from player_info packets."
      : "Empty tab list header and footer clear the tab list overlay.",
  };
}

const PLAYER_INFO_BIT_NAMES = [
  "add_player",
  "initialize_chat",
  "update_game_mode",
  "update_listed",
  "update_latency",
  "update_display_name",
  "update_hat",
  "update_list_order",
] as const;

function addPlayerInfoBitmaskFlags(flags: Set<string>, numeric: number): void {
  for (let bit = 0; bit < PLAYER_INFO_BIT_NAMES.length; bit += 1) {
    if ((numeric & (1 << bit)) !== 0) flags.add(PLAYER_INFO_BIT_NAMES[bit]!);
  }
}

function playerInfoActionFlags(action: unknown): Set<string> {
  const flags = new Set<string>();
  if (action && typeof action === "object" && !Array.isArray(action)) {
    const record = action as UnknownRecord;
    for (const [key, value] of Object.entries(record)) {
      if (key === "_value") continue;
      if (value === true) flags.add(key);
    }
    // Some sanitized bitflag decodes only retain `_value` rather than each flag.
    if (flags.size === 0) {
      const numeric = finiteNumber(record._value);
      if (numeric !== null) addPlayerInfoBitmaskFlags(flags, numeric);
    }
    return flags;
  }
  if (typeof action === "string") {
    flags.add(action.toLowerCase());
    return flags;
  }
  const numeric = finiteNumber(action);
  if (numeric === null) return flags;
  if (numeric >= 0 && numeric <= 4) {
    // 1.8–1.19.2 mapper action: 0 add, 1 gamemode, 2 latency, 3 display name, 4 remove.
    flags.add(
      ["add_player", "update_game_mode", "update_latency", "update_display_name", "remove_player"][
        numeric
      ] ?? "",
    );
    return flags;
  }
  addPlayerInfoBitmaskFlags(flags, numeric);
  return flags;
}

function gamemodeName(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value;
  const numeric = finiteNumber(value);
  if (numeric === null) return null;
  return ["survival", "creative", "adventure", "spectator"][Math.trunc(numeric)] ?? String(numeric);
}

function renderPlayerInfo(record: UnknownRecord): PacketRenderScene | null {
  const action = field(record, "action", "actions");
  const flags = playerInfoActionFlags(action);
  const entries = Array.isArray(field(record, "data", "entries"))
    ? (field(record, "data", "entries") as unknown[])
    : [];
  const players: TabListPlayerRender[] = [];
  const removedNames: string[] = [];

  for (const rawEntry of entries) {
    const entry = recordOf(rawEntry);
    if (!entry) continue;
    const profile = recordOf(field(entry, "player", "profile"));
    const nameRaw = field(profile, "name") ?? field(entry, "name", "playerName");
    const uuidRaw = field(entry, "uuid", "id");
    const fallbackName =
      typeof nameRaw === "string" && nameRaw
        ? nameRaw
        : typeof uuidRaw === "string"
          ? `Player ${uuidRaw.slice(0, 8)}`
          : "Player";
    if (flags.has("remove_player")) {
      removedNames.push(fallbackName);
      continue;
    }
    const displayRaw = field(entry, "displayName", "display_name");
    const displayRuns = optionalRuns(displayRaw);
    const listedRaw = field(entry, "listed");
    if (listedRaw === false || listedRaw === 0) continue;
    const nameRuns = displayRuns ?? plainTextRuns(fallbackName);
    const pingRaw = finiteNumber(field(entry, "latency", "ping"));
    const gamemode = gamemodeName(field(entry, "gamemode", "gameMode", "game_mode"));
    players.push({
      name: nameRuns,
      ping: pingRaw === null ? null : Math.max(0, Math.trunc(pingRaw)),
      gamemode,
    });
  }

  if (players.length > 0) {
    const capped = players.slice(0, 80);
    return {
      kind: "tab_list",
      label: "Tab list players",
      header: [],
      footer: [],
      players: capped,
      note:
        players.length > capped.length
          ? `Showing the first ${capped.length} of ${players.length} player-info entries.`
          : "Player rows decoded from player_info (latency and display names).",
    };
  }
  if (removedNames.length > 0) {
    return {
      kind: "text",
      label: "Players removed",
      entries: removedNames.map((name, index) => ({
        label: `Entry ${index + 1}`,
        runs: plainTextRuns(name),
      })),
      note: "player_info remove entry.",
    };
  }
  return null;
}

function renderPlayerRemove(record: UnknownRecord): PacketRenderScene | null {
  const players = Array.isArray(field(record, "players"))
    ? (field(record, "players") as unknown[])
    : [];
  const entries = players
    .map((entry, index) => {
      const value = recordOf(entry);
      const uuid = field(value, "uuid", "id") ?? entry;
      return {
        label: `Player ${index + 1}`,
        runs: plainTextRuns(String(uuid)),
      };
    })
    .slice(0, 24);
  if (entries.length === 0) return null;
  return {
    kind: "text",
    label: "Tab list removals",
    entries,
    note: "player_remove hides these entries from the tab list.",
  };
}

interface MenuLayout {
  columns: number;
  rows: number;
  hasInventory: boolean;
  hasHotbar: boolean;
}

function normalizeInventoryType(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) {
    if (value === 0) return "minecraft:generic_9x3";
    if (value === 1) return "minecraft:generic_9x6";
    if (value === 2) return "minecraft:generic_9x9";
    return `minecraft:container_type_${Math.trunc(value)}`;
  }
  return null;
}

function menuLayout(inventoryType: unknown): MenuLayout {
  const fallback: MenuLayout = { columns: 9, rows: 3, hasInventory: true, hasHotbar: true };
  const normalized = normalizeInventoryType(inventoryType);
  if (!normalized) return fallback;
  const lower = normalized.toLowerCase().replace(/^minecraft:/, "");
  const generic = /generic_(\d+)x(\d+)/.exec(lower);
  if (generic) {
    return {
      columns: Math.max(1, Math.min(9, Number(generic[1]))),
      rows: Math.max(1, Math.min(6, Number(generic[2]))),
      hasInventory: true,
      hasHotbar: true,
    };
  }
  if (
    lower.includes("generic_3x3") ||
    lower.includes("dispenser") ||
    lower.includes("dropper") ||
    lower.includes("crafter")
  ) {
    return { columns: 3, rows: 3, hasInventory: true, hasHotbar: true };
  }
  if (lower.includes("hopper")) return { columns: 5, rows: 1, hasInventory: true, hasHotbar: true };
  if (lower.includes("shulker") || lower.includes("chest") || lower.includes("barrel"))
    return fallback;
  if (lower.includes("anvil") || lower.includes("smithing")) {
    return { columns: 3, rows: 1, hasInventory: true, hasHotbar: true };
  }
  if (lower.includes("enchant"))
    return { columns: 2, rows: 1, hasInventory: true, hasHotbar: true };
  if (lower.includes("beacon")) return { columns: 1, rows: 1, hasInventory: true, hasHotbar: true };
  if (lower.includes("brewing"))
    return { columns: 4, rows: 1, hasInventory: true, hasHotbar: true };
  if (lower.includes("furnace") || lower.includes("smoker") || lower.includes("blast")) {
    return { columns: 3, rows: 1, hasInventory: true, hasHotbar: true };
  }
  if (lower.includes("grindstone") || lower.includes("cartography") || lower.includes("loom")) {
    return { columns: 2, rows: 1, hasInventory: true, hasHotbar: true };
  }
  if (lower.includes("stonecutter") || lower.includes("lectern")) {
    return { columns: 1, rows: 1, hasInventory: true, hasHotbar: true };
  }
  if (lower.includes("villager") || lower.includes("merchant") || lower.includes("horse")) {
    return { columns: 3, rows: 1, hasInventory: true, hasHotbar: true };
  }
  if (lower === "inventory") {
    return { columns: 0, rows: 0, hasInventory: true, hasHotbar: true };
  }
  return fallback;
}

function containerGridLayout(slotCount: number): { columns: number; rows: number } {
  const count = Math.max(0, Math.trunc(slotCount));
  if (count === 0) return { columns: 0, rows: 0 };
  if (count % 9 === 0 && count <= 54) return { columns: 9, rows: count / 9 };
  if (count === 10) return { columns: 5, rows: 2 };
  if (count <= 9) return { columns: count, rows: 1 };
  const columns = Math.min(9, count);
  return { columns, rows: Math.ceil(count / columns) };
}

function slotComponentName(record: UnknownRecord): string | null {
  const components = field(record, "components");
  if (!Array.isArray(components)) return null;
  for (const rawComponent of components) {
    const component = recordOf(rawComponent);
    if (!component) continue;
    const rawType = field(component, "type");
    const type = typeof rawType === "string" ? rawType.toLowerCase() : "";
    if (!type.includes("custom_name") && !type.includes("item_name")) continue;
    const source = field(component, "data", "value", "contents");
    if (source === undefined) continue;
    const text = runsToPlainText(parseTextComponent(source)).trim();
    if (text) return text;
  }
  return null;
}

function parseMenuSlot(raw: unknown, slot: number): MenuSlotRender | null {
  const simplified = simplifyNbtValue(raw);
  if (simplified === null || simplified === undefined) return null;
  if (typeof simplified === "string") {
    const itemId = simplified.trim();
    if (!itemId) return null;
    return {
      slot,
      itemId,
      itemName: itemId.replace(/^minecraft:/, "").replace(/[_-]+/g, " "),
      count: 1,
    };
  }
  const record = asRecord(simplified);
  if (!record) return null;
  if (record.present === false) return null;
  const countRaw = finiteNumber(field(record, "itemCount", "count"));
  if (countRaw !== null && countRaw <= 0) return null;
  const idRaw = field(record, "itemId", "blockId", "id", "name");
  if (idRaw === undefined || idRaw === null) return null;
  if (typeof idRaw === "number" && (!Number.isFinite(idRaw) || idRaw < 0)) return null;
  if (typeof idRaw === "string" && !idRaw.trim()) return null;
  const count = Math.max(1, Math.trunc(countRaw ?? 1));
  const itemId = typeof idRaw === "string" ? idRaw.trim() : `item:${Math.trunc(idRaw as number)}`;
  let itemName =
    typeof idRaw === "string"
      ? itemId.replace(/^minecraft:/, "").replace(/[_-]+/g, " ")
      : `Item ${Math.trunc(idRaw as number)}`;
  const customName = slotComponentName(record);
  if (customName) itemName = customName;
  return { slot, itemId, itemName, count };
}

function slotLabel(slot: MenuSlotRender): string {
  return slot.count > 1 ? `${slot.itemName} x${slot.count}` : slot.itemName;
}

function formatSlotList(slots: readonly MenuSlotRender[], limit = 4): string {
  const labels = slots.slice(0, limit).map(slotLabel);
  if (slots.length > limit) labels.push(`+${slots.length - limit} more`);
  return labels.join(", ");
}

interface MenuSceneInput {
  label: string;
  title: MinecraftTextRun[];
  containerType: string | null;
  windowId: number | null;
  stateId: number | null;
  columns: number;
  rows: number;
  inventoryColumns?: number;
  inventoryRows?: number;
  hasHotbar?: boolean;
  containerSlots?: number;
  containerStart?: number;
  inventoryStart?: number;
  hotbarStart?: number;
  slots?: MenuSlotRender[];
  cursor?: MenuSlotRender | null;
  focusSlot?: number | null;
  note?: string;
}

function menuScene(input: MenuSceneInput): MenuRenderScene {
  const columns = Math.max(0, Math.trunc(input.columns));
  const rows = Math.max(0, Math.trunc(input.rows));
  const inventoryColumns = Math.max(0, Math.trunc(input.inventoryColumns ?? 0));
  const inventoryRows = Math.max(0, Math.trunc(input.inventoryRows ?? 0));
  const containerSlots = Math.max(0, Math.trunc(input.containerSlots ?? columns * rows));
  const inventoryStart = input.inventoryStart ?? containerSlots;
  const hotbarStart = input.hotbarStart ?? inventoryStart + inventoryColumns * inventoryRows;
  return {
    kind: "menu",
    label: input.label,
    ...(input.note ? { note: input.note } : {}),
    title: input.title,
    containerType: input.containerType,
    windowId: input.windowId,
    stateId: input.stateId,
    columns,
    rows,
    inventoryColumns,
    inventoryRows,
    hasHotbar: input.hasHotbar ?? false,
    containerSlots,
    containerStart: input.containerStart ?? 0,
    inventoryStart,
    hotbarStart,
    slots: input.slots ?? [],
    cursor: input.cursor ?? null,
    focusSlot: input.focusSlot ?? null,
  };
}

function renderOpenWindow(record: UnknownRecord): PacketRenderScene | null {
  const title = optionalRuns(field(record, "windowTitle", "title")) ?? [];
  const inventoryTypeRaw = field(record, "inventoryType", "type");
  const layout = menuLayout(inventoryTypeRaw);
  const windowId = finiteNumber(field(record, "windowId", "id"));
  const containerType = normalizeInventoryType(inventoryTypeRaw);
  const containerSlots = layout.columns * layout.rows;
  const inventoryColumns = layout.hasInventory ? 9 : 0;
  const inventoryRows = layout.hasInventory ? 3 : 0;
  const idNote = windowId === null ? "" : ` · window id ${Math.trunc(windowId)}`;
  const resolvedTitle = hasVisibleRuns(title)
    ? title
    : plainTextRuns(windowId === null ? "Menu" : `Window ${Math.trunc(windowId)}`, "#404040");
  return menuScene({
    label: "Menu",
    title: resolvedTitle,
    containerType,
    windowId: windowId === null ? null : Math.trunc(windowId),
    stateId: null,
    columns: layout.columns,
    rows: layout.rows,
    inventoryColumns,
    inventoryRows,
    hasHotbar: layout.hasHotbar,
    containerSlots,
    inventoryStart: containerSlots,
    hotbarStart: containerSlots + inventoryColumns * inventoryRows,
    note: `open_window menu frame with a ${layout.columns || 9}×${layout.rows || 3} container${containerType ? ` (${containerType})` : ""}${idNote}. Slot contents arrive in window_items packets.`,
  });
}

function renderOpenHorseWindow(record: UnknownRecord): PacketRenderScene | null {
  const windowId = finiteNumber(field(record, "windowId", "id"));
  const nbSlots = Math.max(1, Math.trunc(finiteNumber(field(record, "nbSlots", "slots")) ?? 15));
  const grid = containerGridLayout(nbSlots);
  return menuScene({
    label: "Horse inventory",
    title: plainTextRuns("Horse inventory", "#404040"),
    containerType: "minecraft:horse",
    windowId: windowId === null ? null : Math.trunc(windowId),
    stateId: null,
    columns: Math.max(1, grid.columns),
    rows: Math.max(1, grid.rows),
    inventoryColumns: 9,
    inventoryRows: 3,
    hasHotbar: true,
    containerSlots: nbSlots,
    inventoryStart: nbSlots,
    hotbarStart: nbSlots + 27,
    note: `open_horse_window with ${nbSlots} storage slot${nbSlots === 1 ? "" : "s"}${windowId === null ? "" : ` · window id ${Math.trunc(windowId)}`}. Slot contents arrive in window_items packets.`,
  });
}

interface WindowItemsLayout {
  columns: number;
  rows: number;
  inventoryColumns: number;
  inventoryRows: number;
  hasHotbar: boolean;
  containerSlots: number;
  inventoryStart: number;
  hotbarStart: number;
}

function windowItemsLayout(windowId: number, itemCount: number): WindowItemsLayout {
  if (windowId === 0) {
    if (itemCount >= 45) {
      return {
        columns: 0,
        rows: 0,
        inventoryColumns: 9,
        inventoryRows: 3,
        hasHotbar: true,
        containerSlots: 0,
        inventoryStart: 9,
        hotbarStart: 36,
      };
    }
    if (itemCount >= 36) {
      return {
        columns: 0,
        rows: 0,
        inventoryColumns: 9,
        inventoryRows: 3,
        hasHotbar: true,
        containerSlots: 0,
        inventoryStart: 0,
        hotbarStart: 27,
      };
    }
    const grid = containerGridLayout(itemCount || 27);
    return {
      columns: Math.max(1, grid.columns),
      rows: Math.max(1, grid.rows),
      inventoryColumns: 0,
      inventoryRows: 0,
      hasHotbar: false,
      containerSlots: itemCount,
      inventoryStart: 0,
      hotbarStart: 0,
    };
  }
  if (itemCount >= 36) {
    const containerCount = itemCount - 36;
    if (containerCount > 0) {
      const grid = containerGridLayout(containerCount);
      return {
        columns: Math.max(1, grid.columns),
        rows: Math.max(1, grid.rows),
        inventoryColumns: 9,
        inventoryRows: 3,
        hasHotbar: true,
        containerSlots: containerCount,
        inventoryStart: containerCount,
        hotbarStart: containerCount + 27,
      };
    }
    return {
      columns: 0,
      rows: 0,
      inventoryColumns: 9,
      inventoryRows: 3,
      hasHotbar: true,
      containerSlots: 0,
      inventoryStart: 0,
      hotbarStart: 27,
    };
  }
  const grid = containerGridLayout(itemCount || 27);
  return {
    columns: Math.max(1, grid.columns),
    rows: Math.max(1, grid.rows),
    inventoryColumns: 0,
    inventoryRows: 0,
    hasHotbar: false,
    containerSlots: itemCount,
    inventoryStart: 0,
    hotbarStart: 0,
  };
}

function renderWindowItems(record: UnknownRecord): PacketRenderScene | null {
  const windowId = Math.trunc(finiteNumber(field(record, "windowId", "window_id")) ?? 0);
  const stateIdRaw = finiteNumber(field(record, "stateId", "state_id"));
  const rawItemsRaw = field(record, "items");
  const rawItems = Array.isArray(rawItemsRaw) ? rawItemsRaw : [];
  const slots: MenuSlotRender[] = [];
  const slotLimit = Math.min(rawItems.length, 256);
  for (let index = 0; index < slotLimit; index += 1) {
    const slot = parseMenuSlot(rawItems[index], index);
    if (slot) slots.push(slot);
  }
  const cursor = parseMenuSlot(field(record, "carriedItem", "cursorItem", "cursor"), -1);
  const layout = windowItemsLayout(windowId, rawItems.length);
  const titleText = windowId === 0 ? "Inventory" : `Window ${windowId}`;
  const stateNote = stateIdRaw === null ? "" : ` · state ${Math.trunc(stateIdRaw)}`;
  const contentNote =
    slots.length > 0
      ? ` · ${formatSlotList(slots)}${rawItems.length > slotLimit ? ` (showing first ${slotLimit})` : ""}`
      : " · no items";
  const cursorNote = cursor ? ` · cursor ${slotLabel(cursor)}` : "";
  return menuScene({
    label: windowId === 0 ? "Inventory contents" : "Container contents",
    title: plainTextRuns(titleText, "#404040"),
    containerType: windowId === 0 ? "minecraft:inventory" : "minecraft:container",
    windowId,
    stateId: stateIdRaw === null ? null : Math.trunc(stateIdRaw),
    columns: layout.columns,
    rows: layout.rows,
    inventoryColumns: layout.inventoryColumns,
    inventoryRows: layout.inventoryRows,
    hasHotbar: layout.hasHotbar,
    containerSlots: layout.containerSlots,
    inventoryStart: layout.inventoryStart,
    hotbarStart: layout.hotbarStart,
    slots,
    cursor,
    focusSlot: null,
    note: `window_items with ${rawItems.length} slot${rawItems.length === 1 ? "" : "s"}${stateNote}${contentNote}${cursorNote}.`,
  });
}

function renderSetSlot(record: UnknownRecord): PacketRenderScene | null {
  const slotRaw = finiteNumber(field(record, "slot"));
  if (slotRaw === null) return null;
  const slot = Math.trunc(slotRaw);
  const windowId = finiteNumber(field(record, "windowId", "window_id"));
  const stateId = finiteNumber(field(record, "stateId", "state_id"));
  const item = parseMenuSlot(field(record, "item", "contents"), slot);
  const windowText = windowId === null ? "?" : String(Math.trunc(windowId));
  const stateText = stateId === null ? "?" : String(Math.trunc(stateId));
  return menuScene({
    label: "Slot update",
    title: plainTextRuns(`Slot ${slot}`, "#404040"),
    containerType: null,
    windowId: windowId === null ? null : Math.trunc(windowId),
    stateId: stateId === null ? null : Math.trunc(stateId),
    columns: 1,
    rows: 1,
    containerSlots: 1,
    containerStart: Math.max(0, slot),
    inventoryStart: 0,
    hotbarStart: 0,
    slots: item ? [item] : [],
    focusSlot: slot,
    note: `window ${windowText} · state ${stateText} · slot ${slot} · ${item ? slotLabel(item) : "empty"}.`,
  });
}

function renderSetCursorItem(record: UnknownRecord): PacketRenderScene | null {
  const item = parseMenuSlot(field(record, "contents", "item", "carriedItem", "cursorItem"), 0);
  return menuScene({
    label: "Cursor item",
    title: plainTextRuns("Cursor item", "#404040"),
    containerType: null,
    windowId: null,
    stateId: null,
    columns: 1,
    rows: 1,
    containerSlots: 1,
    containerStart: 0,
    inventoryStart: 0,
    hotbarStart: 0,
    slots: item ? [item] : [],
    focusSlot: 0,
    note: item ? `Cursor now holds ${slotLabel(item)}.` : "Cursor item cleared.",
  });
}

function renderSetPlayerInventory(record: UnknownRecord): PacketRenderScene | null {
  const slotRaw = finiteNumber(field(record, "slotId", "slot"));
  if (slotRaw === null) return null;
  const slot = Math.trunc(slotRaw);
  if (slot < 0) return null;
  const item = parseMenuSlot(field(record, "contents", "item"), slot);
  return menuScene({
    label: "Player inventory slot",
    title: plainTextRuns(`Inventory slot ${slot}`, "#404040"),
    containerType: "minecraft:inventory",
    windowId: 0,
    stateId: null,
    columns: 1,
    rows: 1,
    containerSlots: 1,
    containerStart: slot,
    inventoryStart: 0,
    hotbarStart: 0,
    slots: item ? [item] : [],
    focusSlot: slot,
    note: `Player inventory slot ${slot} ${item ? `updated to ${slotLabel(item)}` : "cleared"}.`,
  });
}

function renderCloseWindow(record: UnknownRecord): PacketRenderScene | null {
  const windowId = finiteNumber(field(record, "windowId", "window_id"));
  return {
    kind: "text",
    label: "Window closed",
    entries: [],
    note:
      windowId === null
        ? "The client's open container window closed."
        : `Window ${Math.trunc(windowId)} closed on the client.`,
  };
}

function renderTradeList(record: UnknownRecord): PacketRenderScene | null {
  const rawTrades = field(record, "trades");
  const trades = Array.isArray(rawTrades) ? rawTrades : [];
  const entries: TextEntryRender[] = [];
  for (let index = 0; index < Math.min(trades.length, 12); index += 1) {
    const trade = recordOf(trades[index]);
    if (!trade) continue;
    const input1 = parseMenuSlot(field(trade, "inputItem1"), 0);
    const input2 = parseMenuSlot(field(trade, "inputItem2"), 1);
    const output = parseMenuSlot(field(trade, "outputItem"), 2);
    if (!input1 && !input2 && !output) continue;
    const parts = [input1, input2].filter((item): item is MenuSlotRender => Boolean(item));
    const inputText = parts.length > 0 ? parts.map(slotLabel).join(" + ") : "?";
    const outputText = output ? slotLabel(output) : "?";
    const disabled = trade.tradeDisabled === true ? " (disabled)" : "";
    const uses = finiteNumber(field(trade, "nbTradeUses"));
    const maxUses = finiteNumber(field(trade, "maximumNbTradeUses"));
    const usesText =
      uses !== null && maxUses !== null ? ` · ${Math.trunc(uses)}/${Math.trunc(maxUses)} uses` : "";
    entries.push({
      label: `Trade ${index + 1}${disabled}`,
      runs: plainTextRuns(`${inputText} -> ${outputText}${usesText}`),
    });
  }
  if (entries.length === 0) {
    return {
      kind: "text",
      label: "Villager trades",
      entries: [],
      note: "trade_list contains no displayable trades.",
    };
  }
  const windowId = finiteNumber(field(record, "windowId"));
  const level = finiteNumber(field(record, "villagerLevel"));
  const xp = finiteNumber(field(record, "experience"));
  const details = [
    windowId === null ? null : `window ${Math.trunc(windowId)}`,
    level === null ? null : `level ${Math.trunc(level)}`,
    xp === null ? null : `${Math.trunc(xp)} xp`,
  ].filter(Boolean);
  return {
    kind: "text",
    label: "Villager trades",
    entries,
    note: `trade_list with ${trades.length} trade${trades.length === 1 ? "" : "s"}${details.length > 0 ? ` · ${details.join(" · ")}` : ""}.`,
  };
}

function renderOpenBook(record: UnknownRecord): PacketRenderScene | null {
  const handRaw = field(record, "hand");
  const hand = finiteNumber(handRaw);
  const handLabel =
    typeof handRaw === "string"
      ? handRaw
      : hand === 1
        ? "offhand"
        : hand === 0
          ? "main hand"
          : "hand";
  return {
    kind: "text",
    label: "Book opened",
    entries: [],
    note: `open_book requests the client's book screen for the ${handLabel}. Page contents come from the held written book item.`,
  };
}

function renderUnloadChunk(record: UnknownRecord): PacketRenderScene {
  const chunkX = finiteNumber(field(record, "chunkX", "x"));
  const chunkZ = finiteNumber(field(record, "chunkZ", "z"));
  const coordinates =
    chunkX !== null && chunkZ !== null
      ? `chunk ${Math.trunc(chunkX)}, ${Math.trunc(chunkZ)}`
      : "a chunk";
  return {
    kind: "text",
    label: "Chunk unloaded",
    entries: [],
    note: `unload_chunk removes ${coordinates} from the client's loaded world.`,
  };
}

const ENTITY_RENDER_PACKET_NAMES: ReadonlySet<string> = new Set([
  "spawn_entity",
  "spawn_entity_living",
  "named_entity_spawn",
  "spawn_entity_painting",
  "spawn_entity_experience_orb",
  "spawn_entity_weather",
  "entity_metadata",
  "set_entity_metadata",
  "entity_velocity",
  "rel_entity_move",
  "entity_look",
  "entity_move_look",
  "entity_teleport",
  "sync_entity_position",
  "entity_head_rotation",
  "player_rotation",
  "entity_equipment",
  "entity_status",
  "animation",
  "attach_entity",
  "update_entity_nbt",
  "entity_destroy",
  "destroy_entity",
]);

function renderShowDialog(record: UnknownRecord, state: ProtocolState): PacketRenderScene | null {
  const dialog = parseDialogView(record.dialog ?? record);
  if (!dialog) {
    return unsupported(
      "show_dialog",
      "This show_dialog packet references a registry dialog id without inline NBT data, so its contents cannot be previewed from this packet alone.",
    );
  }
  return {
    kind: "dialog",
    label: "Dialog",
    dialog,
    note: `Dialog${state === "configuration" ? " shown during configuration" : ""} · ${dialog.type}`,
  };
}

function renderServerData(record: UnknownRecord): PacketRenderScene | null {
  const motd = optionalRuns(field(record, "motd"));
  if (!motd) return null;
  return {
    kind: "server_list",
    label: "Server MOTD",
    motd,
    note: "MOTD shown in the server list.",
  };
}

function renderResourcePack(record: UnknownRecord): PacketRenderScene | null {
  const entries: TextEntryRender[] = [];
  const prompt = optionalRuns(field(record, "promptMessage", "prompt"));
  if (prompt) entries.push({ label: "Prompt", runs: prompt });
  const url = field(record, "url");
  if (typeof url === "string" && url) entries.push({ label: "URL", runs: plainTextRuns(url) });
  const hash = field(record, "hash");
  if (typeof hash === "string" && hash) entries.push({ label: "SHA-1", runs: plainTextRuns(hash) });
  const forced = field(record, "forced", "required");
  if (typeof forced === "boolean") {
    entries.push({ label: "Required", runs: plainTextRuns(forced ? "Yes" : "No") });
  }
  if (entries.length === 0) return null;
  return {
    kind: "text",
    label: "Resource pack prompt",
    entries,
    note: "resource_pack_send fields.",
  };
}

function renderDisconnect(record: UnknownRecord): PacketRenderScene | null {
  const reason = optionalRuns(field(record, "reason", "message"));
  if (!reason) return null;
  return {
    kind: "disconnect",
    label: "Disconnect screen",
    reason,
    note: "Shown on the client's disconnect screen.",
  };
}

function teamMode(value: unknown): string {
  if (typeof value === "string") return value;
  const numeric = finiteNumber(value);
  if (numeric === null) return "unknown";
  return ["add", "remove", "change", "join", "leave"][Math.trunc(numeric)] ?? String(value);
}

function renderTeams(record: UnknownRecord): PacketRenderScene | null {
  const teamNameRaw = field(record, "team", "name");
  const teamName = teamNameRaw === undefined ? null : String(teamNameRaw);
  const nameRuns = optionalRuns(field(record, "name")) ?? (teamName ? plainTextRuns(teamName) : []);
  const prefix = optionalRuns(field(record, "prefix")) ?? [];
  const suffix = optionalRuns(field(record, "suffix")) ?? [];
  const mode = teamMode(field(record, "mode", "action"));
  const playersRaw = field(record, "players");
  const players = Array.isArray(playersRaw) ? playersRaw.map(String) : [];
  const formattingRaw = field(record, "formatting", "color");
  const formattingNumber = finiteNumber(formattingRaw);
  const teamColor =
    formattingNumber !== null
      ? formattingNumber >= 0 && formattingNumber <= 15
        ? (MINECRAFT_COLORS[formattingNumber.toString(16)] ?? null)
        : null
      : typeof formattingRaw === "string" && formattingRaw.startsWith("minecraft:")
        ? normalizeMinecraftColor(formattingRaw.slice(10), "#FFFFFF")
        : typeof formattingRaw === "string" && formattingRaw
          ? normalizeMinecraftColor(formattingRaw, "#FFFFFF")
          : null;
  const playerStyle = defaultTextStyle({ color: teamColor ?? "#FFFFFF" });
  const samplePlayer = players[0] ?? "Player";
  const sample: MinecraftTextRun[] = [
    ...prefix,
    { text: samplePlayer, style: playerStyle },
    ...suffix,
  ];
  if (prefix.length === 0 && suffix.length === 0 && hasVisibleRuns(nameRuns)) {
    sample.splice(0, sample.length, ...nameRuns);
  }
  if (sample.length === 0 && !teamName) return null;
  return {
    kind: "team",
    label: "Team formatting",
    teamName,
    prefix,
    suffix,
    sample,
    players,
    teamColor,
    mode,
    note: `Team "${teamName ?? "?"}" · mode ${mode}${players.length > 0 ? ` · ${players.length} member${players.length === 1 ? "" : "s"}` : ""}.`,
  };
}

function renderServerLinks(record: UnknownRecord): PacketRenderScene | null {
  const links = Array.isArray(field(record, "links")) ? (field(record, "links") as unknown[]) : [];
  const entries: TextEntryRender[] = [];
  for (const rawLink of links.slice(0, 16)) {
    const link = recordOf(rawLink);
    if (!link) continue;
    const url = String(field(link, "link", "url") ?? "");
    const known = field(link, "knownType");
    const unknown = field(link, "unknownType");
    const labelText =
      known !== undefined && known !== null
        ? String(known)
            .split("_")
            .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
            .join(" ")
        : runsToPlainText(parseTextComponent(unknown));
    if (!url && !labelText) continue;
    entries.push({
      label: labelText || "Link",
      runs: url ? plainTextRuns(url) : parseTextComponent(unknown),
    });
  }
  if (entries.length === 0) return null;
  return {
    kind: "text",
    label: "Server links",
    entries,
    note: "Server link buttons sent to the client.",
  };
}

function renderTabComplete(record: UnknownRecord): PacketRenderScene | null {
  const matches = Array.isArray(field(record, "matches"))
    ? (field(record, "matches") as unknown[])
    : [];
  const entries: TextEntryRender[] = [];
  if (matches.length === 0) {
    const suggestions = Array.isArray(field(record, "entries"))
      ? (field(record, "entries") as unknown[])
      : [];
    for (const entry of suggestions.slice(0, 12)) {
      const text = typeof entry === "string" ? entry : String(entry ?? "");
      if (text) entries.push({ label: text, runs: plainTextRuns(text) });
    }
    if (entries.length === 0) return null;
    return {
      kind: "text",
      label: "Chat suggestions",
      entries,
      note: "Suggestion entries returned by chat_suggestions.",
    };
  }
  for (const rawMatch of matches.slice(0, 12)) {
    const match = recordOf(rawMatch);
    if (!match) {
      const text = String(rawMatch);
      if (text) entries.push({ label: text, runs: plainTextRuns(text) });
      continue;
    }
    const matchText = String(field(match, "match", "text") ?? "");
    const tooltip = optionalRuns(field(match, "tooltip"));
    if (!matchText && !tooltip) continue;
    entries.push({
      label: matchText || "Suggestion",
      runs: tooltip ?? plainTextRuns(matchText),
    });
  }
  if (entries.length === 0) return null;
  return {
    kind: "text",
    label: "Tab complete suggestions",
    entries,
    note: "Tab-complete response rows, with tooltip components when present.",
  };
}

function renderOutgoing(record: UnknownRecord, name: string): PacketRenderScene | null {
  if (name === "chat" || name === "chat_message") {
    const message = field(record, "message");
    if (message === undefined) return null;
    const runs =
      typeof message === "string" ? parseLegacyRuns(message) : parseTextComponent(message);
    if (!hasVisibleRuns(runs)) return null;
    return {
      kind: "chat",
      label: "Outgoing chat",
      channel: "outgoing",
      lines: runs,
      note: "Client → server chat message.",
    };
  }
  if (name === "chat_command" || name === "chat_command_signed") {
    const command = field(record, "command");
    if (command === undefined) return null;
    const text = String(command);
    const runs = plainTextRuns(text.startsWith("/") ? text : `/${text}`, "#AAAAAA");
    return {
      kind: "chat",
      label: "Outgoing command",
      channel: "outgoing",
      lines: runs,
      note: "Client → server command.",
    };
  }
  return null;
}

const OUTGOING_RENDERERS: ReadonlySet<string> = new Set([
  "chat",
  "chat_message",
  "chat_command",
  "chat_command_signed",
]);

/** Build a clean, version-agnostic visual scene for a decoded packet. */
export function buildPacketRenderScene(input: PacketRenderInput): PacketRenderScene {
  const record = recordOf(input.data);
  if (!record) return unsupported(input.name);
  if (input.direction === "outgoing") {
    const outgoing = renderOutgoing(record, input.name);
    if (outgoing) return outgoing;
    return unsupported(
      input.name,
      `${input.name} is a clientbound UI packet; serverbound traffic only carries text for chat/command packets.`,
    );
  }

  const name = input.name;
  let scene: PacketRenderScene | null = null;
  switch (name) {
    case "chat":
      scene = renderChatPacket(record, input.direction);
      break;
    case "system_chat":
      scene = renderSystemChat(record);
      break;
    case "player_chat":
      scene = renderPlayerChat(record);
      break;
    case "profileless_chat":
      scene = renderProfilelessChat(record);
      break;
    case "action_bar":
      scene = renderActionBar(record);
      break;
    case "title":
      scene = renderTitlePacket(record);
      break;
    case "set_title_text":
      scene = renderTitleTextPacket(record, "title");
      break;
    case "set_title_subtitle":
      scene = renderTitleTextPacket(record, "subtitle");
      break;
    case "set_title_time":
      scene = renderTitleTextPacket(record, "times");
      break;
    case "clear_titles":
      scene = renderTitleTextPacket(record, "cleared");
      break;
    case "boss_bar":
      scene = renderBossBar(record);
      break;
    case "scoreboard_objective":
      scene = renderScoreboardObjective(record);
      break;
    case "scoreboard_display_objective":
      scene = renderScoreboardDisplay(record);
      break;
    case "scoreboard_score":
      scene = renderScoreboardScore(record);
      break;
    case "reset_score":
      scene = renderResetScore(record);
      break;
    case "playerlist_header":
      scene = renderPlayerListHeader(record);
      break;
    case "player_info":
      scene = renderPlayerInfo(record);
      break;
    case "player_remove":
      scene = renderPlayerRemove(record);
      break;
    case "open_window":
      scene = renderOpenWindow(record);
      break;
    case "open_horse_window":
      scene = renderOpenHorseWindow(record);
      break;
    case "window_items":
      scene = renderWindowItems(record);
      break;
    case "set_slot":
      scene = renderSetSlot(record);
      break;
    case "set_cursor_item":
      scene = renderSetCursorItem(record);
      break;
    case "set_player_inventory":
      scene = renderSetPlayerInventory(record);
      break;
    case "close_window":
      scene = renderCloseWindow(record);
      break;
    case "trade_list":
      scene = renderTradeList(record);
      break;
    case "open_book":
      scene = renderOpenBook(record);
      break;
    case "map":
      scene = buildMapScene({ record, raw: input.raw });
      break;
    case "map_chunk":
    case "map_chunk_bulk":
      scene = buildChunkScene({
        version: input.version,
        name,
        record,
        raw: input.raw,
      });
      break;
    case "unload_chunk":
      scene = renderUnloadChunk(record);
      break;
    case "show_dialog":
      scene = renderShowDialog(record, input.state);
      break;
    case "clear_dialog":
      scene = {
        kind: "text",
        label: "Dialog closed",
        entries: [],
        note: "clear_dialog closes the active dialog on the client.",
      };
      break;
    case "server_data":
      scene = renderServerData(record);
      break;
    case "server_links":
      scene = renderServerLinks(record);
      break;
    case "resource_pack_send":
    case "add_resource_pack":
      scene = renderResourcePack(record);
      break;
    case "kick_disconnect":
    case "disconnect":
      scene = renderDisconnect(record);
      break;
    case "death_combat_event": {
      const message = optionalRuns(field(record, "message"));
      if (message) {
        scene = {
          kind: "chat",
          label: "Death message",
          channel: "system",
          lines: message,
          note: "Death screen message (also sent to chat).",
        };
      }
      break;
    }
    case "teams":
    case "scoreboard_team":
      scene = renderTeams(record);
      break;
    case "tab_complete":
    case "chat_suggestions":
      scene = renderTabComplete(record);
      break;
    default:
      scene = ENTITY_RENDER_PACKET_NAMES.has(name)
        ? buildEntityScene({
            version: input.version,
            name,
            record,
            entities: input.entities,
          })
        : null;
  }

  return scene ?? unsupported(name);
}

const INCOMING_DEDICATED_RENDERERS: ReadonlySet<string> = new Set([
  "chat",
  "system_chat",
  "player_chat",
  "profileless_chat",
  "action_bar",
  "title",
  "set_title_text",
  "set_title_subtitle",
  "set_title_time",
  "clear_titles",
  "boss_bar",
  "scoreboard_objective",
  "scoreboard_display_objective",
  "scoreboard_score",
  "reset_score",
  "playerlist_header",
  "player_info",
  "player_remove",
  "open_window",
  "open_horse_window",
  "window_items",
  "set_slot",
  "set_cursor_item",
  "set_player_inventory",
  "close_window",
  "trade_list",
  "open_book",
  "show_dialog",
  "clear_dialog",
  "server_data",
  "server_links",
  "resource_pack_send",
  "add_resource_pack",
  "kick_disconnect",
  "disconnect",
  "death_combat_event",
  "teams",
  "scoreboard_team",
  "tab_complete",
  "chat_suggestions",
  "map",
  "map_chunk",
  "map_chunk_bulk",
  "unload_chunk",
  ...ENTITY_RENDER_PACKET_NAMES,
]);

/** Convenience helper for UI badges: whether a packet has a dedicated renderer. */
export function hasDedicatedPacketRenderer(name: string, direction: PacketDirection): boolean {
  return direction === "outgoing"
    ? OUTGOING_RENDERERS.has(name)
    : INCOMING_DEDICATED_RENDERERS.has(name);
}
