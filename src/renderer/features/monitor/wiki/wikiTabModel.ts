import type { PacketWikiTarget } from "@shared/contracts/models";
import QuickLRU from "quick-lru";

export interface ElectrobunWebviewElement extends HTMLElement {
  on?: (event: string, listener: (event: CustomEvent) => void) => void;
  off?: (event: string, listener: (event: CustomEvent) => void) => void;
  loadURL?: (url: string) => void;
  executeJavascript?: (script: string) => void;
}

export function hasWebviewElement(): boolean {
  return typeof customElements !== "undefined" && Boolean(customElements.get("electrobun-webview"));
}

export interface WikiTargetState {
  key: string;
  status: "loading" | "ready" | "error";
  target: PacketWikiTarget | null;
  error: string | null;
}

export const wikiTargetCache = new QuickLRU<string, PacketWikiTarget>({ maxSize: 64 });

export function wikiTargetCacheKey(
  version: string,
  state: string,
  direction: string,
  baseName: string,
): string {
  return [version, state, direction, baseName].join("\u0000");
}

export function wikiPageBase(url: string): string {
  const hash = url.indexOf("#");
  return hash >= 0 ? url.slice(0, hash) : url;
}

export function wikiPageAnchor(url: string): string | null {
  const hash = url.indexOf("#");
  return hash >= 0 ? url.slice(hash + 1) : null;
}

/** Safe in-webview scroll script for a section anchor from our curated map. */
export function scrollToAnchorScript(anchor: string | null): string {
  const id = JSON.stringify(anchor);
  return `(() => {
    const id = ${id};
    if (!id) {
      window.scrollTo(0, 0);
      return "top";
    }
    let el = document.getElementById(id);
    if (!el) {
      const headings = document.querySelectorAll("h1[id], h2[id], h3[id], h4[id], h5[id], h6[id]");
      for (const heading of headings) {
        if (heading.id === id) {
          el = heading;
          break;
        }
      }
    }
    if (!el) {
      window.scrollTo(0, 0);
      return "missing";
    }
    const top = Math.max(0, el.getBoundingClientRect().top + window.scrollY - 72);
    window.scrollTo({ top, behavior: "auto" });
    try {
      window.history.replaceState(null, "", "#" + encodeURIComponent(id));
    } catch {
      // Hash updates are a nicety; scrolling already happened.
    }
    return "ok";
  })();`;
}
