import { chatText, type HudEventState, toFiniteNumber } from "./botState";
import { BOT_CHAT_HISTORY_LIMIT } from "./constants";
import type { BotActionBarState, BotChatMessage, BotTitleState } from "./types";

interface HudEventTrackerOptions {
  now: () => number;
  onChanged?: () => void;
  getUuidToUsername?: () => Record<string, string> | undefined;
}

type Listen = (event: string, handler: (...args: any[]) => void) => void;

/**
 * Collects chat, action-bar, and title state from Mineflayer bot events.
 * Shared by live Mineflayer bots and the packet-fed proxy session observer.
 */
export class HudEventTracker {
  private readonly chatHistory: BotChatMessage[] = [];
  private actionBar: BotActionBarState | null = null;
  private titleState: BotTitleState | null = null;
  private titleTimes = { fadeInTicks: 10, stayTicks: 70, fadeOutTicks: 20 };
  private chatSequence = 0;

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
      const rendered = chatText(jsonMsg);
      this.actionBar = {
        text: rendered.text,
        motd: rendered.motd,
        updatedAt: this.options.now(),
      };
      this.options.onChanged?.();
    });
    listen("title", (text: unknown, type: unknown) => {
      const rendered = typeof text === "string" ? text : chatText(text).motd;
      const next = this.ensureTitleState();
      if (type === "subtitle") next.subtitle = rendered;
      else next.title = rendered;
      next.updatedAt = this.options.now();
      this.options.onChanged?.();
    });
    listen("title_times", (fadeIn: unknown, stay: unknown, fadeOut: unknown) => {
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
      this.titleState = null;
      this.options.onChanged?.();
    });
  }

  snapshot(): HudEventState {
    return {
      chat: this.chatHistory,
      actionBar: this.actionBar,
      title: this.titleState,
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
