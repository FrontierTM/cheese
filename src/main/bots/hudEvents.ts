import {
  componentToTextAndMotd,
  type DialogView,
  type MinecraftTextRun,
  parseDialogView,
  parseTextComponent,
  runsToMotd,
  runsToPlainText,
} from "@shared/minecraft";
import { chatText, type HudEventState, toFiniteNumber } from "./botState";
import { BOT_CHAT_HISTORY_LIMIT } from "./constants";
import type { BotActionBarState, BotChatMessage, BotTitleState } from "./types";

interface HudEventTrackerOptions {
  now: () => number;
  onChanged?: () => void;
  getUuidToUsername?: () => Record<string, string> | undefined;
}

type Listen = (event: string, handler: (...args: any[]) => void) => void;

function recordOf(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function componentPlainAndMotd(value: unknown): { text: string; motd: string } {
  const { text, motd } = componentToTextAndMotd(value);
  return { text, motd };
}

/**
 * Collects chat, action-bar, title, and dialog state from Mineflayer bot
 * events plus raw clientbound packets.
 *
 * Raw packet observation is required because Mineflayer strips title
 * formatting, does not emit actionBar for standalone 1.17+ action_bar
 * packets, and does not handle 1.21.6+ dialogs at all.
 */
export class HudEventTracker {
  private readonly chatHistory: BotChatMessage[] = [];
  private actionBar: BotActionBarState | null = null;
  private titleState: BotTitleState | null = null;
  private dialog: DialogView | null = null;
  private titleTimes = { fadeInTicks: 10, stayTicks: 70, fadeOutTicks: 20 };
  private chatSequence = 0;
  /**
   * Mineflayer emits derived title/actionBar events right after the raw
   * packet event. Suppress a matching derived event when raw observation has
   * already captured the richer state. Cleared on the next microtask so a
   * missing derived event can never swallow a later server event.
   */
  private readonly suppressedEvents: string[] = [];

  constructor(private readonly options: HudEventTrackerOptions) {}

  attach(listen: Listen): void {
    listen("message", (jsonMsg: unknown, position: unknown, sender: unknown, verified: unknown) => {
      const channel =
        position === "system" ? "system" : position === "game_info" ? "game_info" : "chat";
      if (channel === "game_info") return;
      const rendered = chatText(jsonMsg);
      if (!rendered.text.trim()) return;
      let senderName: string | null = null;
      if (typeof sender === "string" && sender) {
        const uuidToUsername = this.options.getUuidToUsername?.();
        senderName =
          uuidToUsername && typeof uuidToUsername[sender] === "string"
            ? uuidToUsername[sender]
            : sender;
      }
      this.pushChat({
        channel,
        sender: senderName,
        text: rendered.text,
        motd: rendered.motd,
        verified: typeof verified === "boolean" ? verified : null,
      });
      this.options.onChanged?.();
    });
    listen("actionBar", (jsonMsg: unknown) => {
      if (this.consumeSuppressed("actionBar")) return;
      const rendered = chatText(jsonMsg);
      this.actionBar = {
        text: rendered.text,
        motd: rendered.motd,
        updatedAt: this.options.now(),
      };
      this.options.onChanged?.();
    });
    listen("title", (text: unknown, type: unknown) => {
      if (this.consumeSuppressed("title")) return;
      const rendered = typeof text === "string" ? text : chatText(text).motd;
      const next = this.ensureTitleState();
      if (type === "subtitle") next.subtitle = rendered;
      else next.title = rendered;
      next.updatedAt = this.options.now();
      this.options.onChanged?.();
    });
    listen("title_times", (fadeIn: unknown, stay: unknown, fadeOut: unknown) => {
      if (this.consumeSuppressed("title_times")) return;
      this.titleTimes = {
        fadeInTicks: Math.max(0, toFiniteNumber(fadeIn, this.titleTimes.fadeInTicks)),
        stayTicks: Math.max(0, toFiniteNumber(stay, this.titleTimes.stayTicks)),
        fadeOutTicks: Math.max(0, toFiniteNumber(fadeOut, this.titleTimes.fadeOutTicks)),
      };
      const next = this.ensureTitleState();
      Object.assign(next, this.titleTimes);
      next.updatedAt = this.options.now();
      this.options.onChanged?.();
    });
    listen("title_clear", () => {
      if (this.consumeSuppressed("title_clear")) return;
      this.titleState = null;
      this.options.onChanged?.();
    });
  }

  /**
   * Observe an incoming raw decoded packet before Mineflayer's derived events.
   * Handles rich titles, action bar packets, and 1.21.6+ dialogs.
   */
  observePacket(name: string, _state: string | undefined, data: unknown): void {
    if (!name) return;
    // Derived events from the previous packet have already fired synchronously;
    // drop any leftover suppression before handling the next packet.
    this.suppressedEvents.length = 0;
    const record = recordOf(data);
    let changed = false;

    switch (name) {
      case "login":
      case "start_configuration":
      case "respawn":
        if (this.dialog !== null) {
          this.dialog = null;
          changed = true;
        }
        break;
      case "clear_dialog":
        if (this.dialog !== null) {
          this.dialog = null;
          changed = true;
        }
        break;
      case "show_dialog": {
        const parsed = parseDialogView(record?.dialog ?? data);
        if (this.dialog !== parsed) changed = true;
        this.dialog = parsed;
        break;
      }
      case "action_bar": {
        this.setActionBar(record?.text ?? record ?? data);
        this.suppressNext("actionBar");
        changed = true;
        break;
      }
      case "system_chat": {
        const isActionBar =
          record?.isActionBar === true ||
          record?.isActionBar === 1 ||
          record?.type === 2 ||
          record?.type === "action_bar";
        if (isActionBar) {
          this.setActionBar(record?.content ?? record?.message ?? data);
          this.suppressNext("actionBar");
          changed = true;
        }
        break;
      }
      case "chat": {
        // Legacy chat packet position 2 is the action bar (1.8–1.16.5).
        const position = toFiniteNumber(record?.position, -1);
        if (position === 2) {
          this.setActionBar(record?.message);
          this.suppressNext("actionBar");
          changed = true;
        }
        break;
      }
      case "title": {
        changed = this.observeLegacyTitle(record);
        break;
      }
      case "set_title_text": {
        const { motd } = componentPlainAndMotd(record?.text ?? record);
        const next = this.ensureTitleState();
        next.title = motd || null;
        next.updatedAt = this.options.now();
        this.suppressNext("title");
        changed = true;
        break;
      }
      case "set_title_subtitle": {
        const { motd } = componentPlainAndMotd(record?.text ?? record);
        const next = this.ensureTitleState();
        next.subtitle = motd || null;
        next.updatedAt = this.options.now();
        this.suppressNext("title");
        changed = true;
        break;
      }
      case "set_title_time": {
        this.applyTitleTimes(record);
        this.suppressNext("title_times");
        changed = true;
        break;
      }
      case "clear_titles": {
        this.titleState = null;
        this.suppressNext("title_clear");
        changed = true;
        break;
      }
      default:
        break;
    }

    if (changed) this.options.onChanged?.();
  }

  private observeLegacyTitle(record: Record<string, unknown> | null): boolean {
    const action = Math.trunc(toFiniteNumber(record?.action, -1));
    if (action < 0) return false;
    const hasTimes =
      record?.fadeIn !== undefined || record?.stay !== undefined || record?.fadeOut !== undefined;
    switch (action) {
      case 0: {
        const { motd } = componentPlainAndMotd(record?.text);
        const next = this.ensureTitleState();
        next.title = motd || null;
        next.updatedAt = this.options.now();
        this.suppressNext("title");
        return true;
      }
      case 1: {
        const { motd } = componentPlainAndMotd(record?.text);
        const next = this.ensureTitleState();
        next.subtitle = motd || null;
        next.updatedAt = this.options.now();
        this.suppressNext("title");
        return true;
      }
      case 2: {
        if (hasTimes) {
          // 1.8–1.10: action 2 carries title timing.
          this.applyTitleTimes(record);
          this.suppressNext("title_times");
          return true;
        }
        // 1.11+: action 2 carries action bar text.
        this.setActionBar(record?.text);
        this.suppressNext("actionBar");
        // Mineflayer's legacy title plugin mistakenly emits title_times for
        // action 2 even when it is an action bar message.
        this.suppressNext("title_times");
        return true;
      }
      case 3: {
        if (hasTimes) {
          this.applyTitleTimes(record);
          this.suppressNext("title_times");
          return true;
        }
        // 1.8 action 3 hides the title.
        this.titleState = null;
        this.suppressNext("title_clear");
        return true;
      }
      case 4:
      case 5: {
        this.titleState = null;
        this.suppressNext("title_clear");
        return true;
      }
      default:
        return false;
    }
  }

  private applyTitleTimes(record: Record<string, unknown> | null): void {
    const nextTimes = {
      fadeInTicks: Math.max(
        0,
        Math.trunc(toFiniteNumber(record?.fadeIn, this.titleTimes.fadeInTicks)),
      ),
      stayTicks: Math.max(0, Math.trunc(toFiniteNumber(record?.stay, this.titleTimes.stayTicks))),
      fadeOutTicks: Math.max(
        0,
        Math.trunc(toFiniteNumber(record?.fadeOut, this.titleTimes.fadeOutTicks)),
      ),
    };
    this.titleTimes = nextTimes;
    const next = this.ensureTitleState();
    Object.assign(next, nextTimes);
    next.updatedAt = this.options.now();
  }

  private setActionBar(value: unknown): void {
    const runs: MinecraftTextRun[] = parseTextComponent(value);
    const rendered = {
      text: runsToPlainText(runs),
      motd: runsToMotd(runs),
    };
    this.actionBar = {
      text: rendered.text,
      motd: rendered.motd,
      updatedAt: this.options.now(),
    };
  }

  private suppressNext(event: string): void {
    this.suppressedEvents.push(event);
    queueMicrotask(() => {
      const index = this.suppressedEvents.indexOf(event);
      if (index >= 0) this.suppressedEvents.splice(index, 1);
    });
  }

  private consumeSuppressed(event: string): boolean {
    const index = this.suppressedEvents.indexOf(event);
    if (index < 0) return false;
    this.suppressedEvents.splice(index, 1);
    return true;
  }

  snapshot(): HudEventState {
    return {
      chat: this.chatHistory,
      actionBar: this.actionBar,
      title: this.titleState,
      dialog: this.dialog,
    };
  }

  private ensureTitleState(): BotTitleState {
    if (!this.titleState) {
      this.titleState = {
        title: null,
        subtitle: null,
        updatedAt: this.options.now(),
        ...this.titleTimes,
      };
    }
    return this.titleState;
  }

  private pushChat(input: {
    channel: BotChatMessage["channel"];
    sender: string | null;
    text: string;
    motd: string;
    verified: boolean | null;
  }): void {
    this.chatSequence += 1;
    this.chatHistory.push({
      id: this.chatSequence,
      timestamp: this.options.now(),
      ...input,
    });
    if (this.chatHistory.length > BOT_CHAT_HISTORY_LIMIT) {
      this.chatHistory.splice(0, this.chatHistory.length - BOT_CHAT_HISTORY_LIMIT);
    }
  }
}
