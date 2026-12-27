import type { PacketSummary, WikiMatchKind } from "@shared/contracts/models";
import { WIKI_PAGE, wikiBasePacketName } from "@shared/wiki";
import { BookOpen, CircleAlert, ExternalLink, Globe } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { Spinner } from "@/renderer/components/ui/feedback/Spinner";
import { action } from "@/renderer/lib/platform/rpc";
import { cn } from "@/renderer/lib/ui/cn";
import { useAppStore } from "@/renderer/store/appStore";
import {
  type ElectrobunWebviewElement,
  hasWebviewElement,
  scrollToAnchorScript,
  type WikiTargetState,
  wikiPageAnchor,
  wikiPageBase,
  wikiTargetCache,
  wikiTargetCacheKey,
} from "./wikiTabModel";

const MATCH_META: Record<WikiMatchKind, { label: string; className: string; title: string }> = {
  exact: {
    label: "Exact section",
    className: "border-mint/30 bg-mint/10 text-mint",
    title: "Jumped directly to the wiki section matching this packet",
  },
  approximate: {
    label: "Closest section",
    className: "border-amber-400/30 bg-amber-400/10 text-amber-200",
    title: "This packet was renamed or merged across versions; mapped to the closest section",
  },
  state: {
    label: "State section",
    className: "border-amber-400/35 bg-amber-400/10 text-amber-200",
    title: "No exact packet section matched; showing the protocol-state section instead",
  },
};

/**
 * Packet-aware Minecraft Wiki reference rendered with the real
 * `<electrobun-webview sandbox>` custom element (an out-of-process view, not an
 * iframe). Resolves the selected packet to a section anchor for its version,
 * direction, and state, then scrolls the already-loaded page when the anchor
 * changes without reloading it. Unmounting the tab tears the webview down.
 */
export function WikiTab({ packet, wikiUrl }: { packet: PacketSummary; wikiUrl: string }) {
  const openExternal = useAppStore((state) => state.openExternal);
  const [supported, setSupported] = useState<boolean>(hasWebviewElement);
  const [frameReady, setFrameReady] = useState(false);
  const packetId = packet.id;
  const packetVersion = packet.version;
  const packetState = packet.state;
  const packetDirection = packet.direction;
  const packetBaseName = wikiBasePacketName(packet.name);
  const currentKey = wikiTargetCacheKey(
    packetVersion,
    packetState,
    packetDirection,
    packetBaseName,
  );
  const [targetState, setTargetState] = useState<WikiTargetState>(() => {
    const cached = wikiTargetCache.get(currentKey);
    return cached
      ? { key: currentKey, status: "ready", target: cached, error: null }
      : { key: currentKey, status: "loading", target: null, error: null };
  });
  // Last URL the webview is showing (or should show). Kept across packet
  // changes so a new anchor on the same page scrolls instead of reloading.
  const [renderedUrl, setRenderedUrl] = useState<string | null>(
    () => wikiTargetCache.get(currentKey)?.url ?? null,
  );
  const webviewRef = useRef<ElectrobunWebviewElement | null>(null);
  const loadedPageRef = useRef<string | null>(null);
  const desiredUrlRef = useRef(wikiUrl);
  const targetIsCurrent = targetState.key === currentKey;
  const target = targetIsCurrent && targetState.status === "ready" ? targetState.target : null;
  const effectiveStatus = targetIsCurrent ? targetState.status : "loading";
  const openUrl = target?.url ?? wikiUrl;
  desiredUrlRef.current = renderedUrl ?? wikiUrl;

  // The element is normally registered by the preload before React mounts. If
  // it is registered slightly later, upgrade to the real embedded webview.
  useEffect(() => {
    if (supported || typeof customElements === "undefined") return;
    let cancelled = false;
    void customElements
      .whenDefined("electrobun-webview")
      .then(() => {
        if (!cancelled) setSupported(true);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [supported]);

  // Resolve the packet's wiki section lazily when the tab mounts or the selected
  // packet changes. Results are cached by version/state/direction/name.
  useEffect(() => {
    let cancelled = false;
    const key = wikiTargetCacheKey(packetVersion, packetState, packetDirection, packetBaseName);
    const cached = wikiTargetCache.get(key);
    if (cached) {
      setTargetState({ key, status: "ready", target: cached, error: null });
      setRenderedUrl(cached.url);
      return;
    }
    setTargetState({ key, status: "loading", target: null, error: null });
    void action("getPacketWikiTarget", { id: packetId }, { timeoutMs: 10_000 }).then((result) => {
      if (cancelled) return;
      if (!result.ok) {
        setTargetState({ key, status: "error", target: null, error: result.error.message });
        setRenderedUrl(wikiUrl);
        return;
      }
      wikiTargetCache.set(key, result.data.target);
      setTargetState({ key, status: "ready", target: result.data.target, error: null });
      setRenderedUrl(result.data.target.url);
    });
    return () => {
      cancelled = true;
    };
  }, [packetId, packetVersion, packetState, packetDirection, packetBaseName, wikiUrl]);

  const webviewReadyToMount = supported && renderedUrl !== null;

  // Attach load listeners once the webview element is rendered. The element is
  // created only after the lazy target request settles, so `src` can be set
  // with the final anchor before its init frame.
  useEffect(() => {
    if (!webviewReadyToMount) return;
    const webview = webviewRef.current;
    if (!webview?.on || !webview.off) return;
    const handleReady = () => setFrameReady(true);
    const handleStarted = () => setFrameReady(false);
    webview.on("dom-ready", handleReady);
    webview.on("load-finished", handleReady);
    webview.on("load-started", handleStarted);
    return () => {
      webview.off?.("dom-ready", handleReady);
      webview.off?.("load-finished", handleReady);
      webview.off?.("load-started", handleStarted);
    };
  }, [webviewReadyToMount]);

  const mountWebview = useCallback((element: HTMLElement | null) => {
    const webview = element as ElectrobunWebviewElement | null;
    webviewRef.current = webview;
    loadedPageRef.current = null;
    if (!webview) return;
    // Set attributes imperatively: `sandbox` is a read-only property on the
    // custom element, and both attributes must exist before its init frame.
    webview.setAttribute("sandbox", "");
    const url = desiredUrlRef.current;
    webview.setAttribute("src", url);
    loadedPageRef.current = wikiPageBase(url);
  }, []);

  // Navigate to a different wiki page when needed; for anchor changes on the
  // same page, scroll the existing document instead of reloading it.
  useEffect(() => {
    if (!webviewReadyToMount) return;
    const webview = webviewRef.current;
    if (!webview || !supported || renderedUrl === null) return;
    const url = renderedUrl;
    const base = wikiPageBase(url);
    const anchor = wikiPageAnchor(url);
    if (loadedPageRef.current !== base) {
      loadedPageRef.current = base;
      setFrameReady(false);
      if (typeof webview.loadURL === "function") webview.loadURL(url);
      else webview.setAttribute("src", url);
      return;
    }
    if (!frameReady) return;
    webview.executeJavascript?.(scrollToAnchorScript(anchor));
  }, [renderedUrl, frameReady, supported, webviewReadyToMount]);

  const matchMeta = target ? MATCH_META[target.match] : null;
  const fallbackNote =
    effectiveStatus === "error" && targetIsCurrent
      ? `Couldn't resolve this packet's wiki section${targetState.error ? `: ${targetState.error}` : ""}. Showing the general protocol page.`
      : "";
  const note = target?.note || fallbackNote;

  return (
    <div
      role="tabpanel"
      id="detail-panel-wiki"
      aria-labelledby="detail-tab-wiki"
      className="flex min-h-0 flex-1 flex-col"
    >
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line/70 px-4 py-2 sm:px-5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[12px]">
          <BookOpen className="size-3.5 shrink-0 text-cheese-soft" aria-hidden="true" />
          <span className="font-medium text-cream-dim">Minecraft Wiki</span>
          <span
            className="rounded-[4px] border border-line bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-cream-faint"
            title={`Wiki page snapshot documents Java ${target?.pageVersion ?? WIKI_PAGE.version} (protocol ${target?.pageProtocol ?? WIKI_PAGE.protocol})`}
          >
            Java {target?.pageVersion ?? WIKI_PAGE.version} · protocol{" "}
            {target?.pageProtocol ?? WIKI_PAGE.protocol}
          </span>
          {target?.heading ? (
            <span
              className="inline-flex max-w-[220px] items-center gap-1 rounded-[4px] border border-sky-400/25 bg-sky-400/[0.07] px-1.5 py-0.5 font-mono text-[10.5px] text-sky-200"
              title={`#${target.anchor ?? ""}`}
            >
              <span className="truncate">{target.heading}</span>
            </span>
          ) : null}
          {matchMeta ? (
            <span
              title={matchMeta.title}
              className={cn(
                "inline-flex items-center gap-1 rounded-[4px] border px-1.5 py-0.5 text-[10px] font-medium leading-none",
                matchMeta.className,
              )}
            >
              {matchMeta.label}
            </span>
          ) : effectiveStatus === "loading" ? (
            <span className="inline-flex items-center gap-1.5 text-[10.5px] text-cream-faint">
              <Spinner className="size-3" />
              Resolving section…
            </span>
          ) : null}
          <span
            className="hidden max-w-[180px] shrink-0 truncate rounded-[4px] border border-line bg-surface-2 px-1.5 py-0.5 font-mono text-[10.5px] text-cream-faint sm:inline"
            title={packet.name}
          >
            {packet.name}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {target?.developmentUrl ? (
            <Button
              variant="outline"
              size="xs"
              icon={<ExternalLink className="size-3.5" aria-hidden="true" />}
              onClick={() => void openExternal(target.developmentUrl as string)}
              title="Open the Java Edition protocol development version page"
              className="gap-1.5 border-line text-cream-dim hover:border-line-strong hover:bg-transparent hover:text-cream"
            >
              Dev changes
            </Button>
          ) : null}
          <Button
            variant="outline"
            size="xs"
            icon={<ExternalLink className="size-3.5" aria-hidden="true" />}
            onClick={() => void openExternal(openUrl)}
            title={
              target?.anchor
                ? `Open #${target.anchor} in your browser`
                : "Open the wiki in your browser"
            }
            className="gap-1.5 border-line text-cream-dim hover:border-line-strong hover:bg-transparent hover:text-cream"
          >
            Open in browser
          </Button>
        </div>
      </div>

      {note ? (
        <div
          role="status"
          className="mx-4 mb-2 mt-2 flex shrink-0 items-start gap-2 rounded-md border border-sky-400/20 bg-sky-400/[0.05] px-2.5 py-2 text-[11.5px] leading-snug text-sky-100/85 sm:mx-5"
        >
          <CircleAlert className="mt-px size-3.5 shrink-0 text-sky-300" aria-hidden="true" />
          <p className="min-w-0 break-words">{note}</p>
        </div>
      ) : null}

      <div className="relative min-h-0 flex-1 bg-[#0d1116]">
        {!supported ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 py-8 text-center">
            <span
              className="inline-flex size-11 items-center justify-center rounded-lg border border-line bg-surface-2 text-cream-faint"
              aria-hidden="true"
            >
              <Globe className="size-5" />
            </span>
            <div>
              <p className="text-[13.5px] font-medium text-cream">Embedded wiki preview</p>
              <p className="mt-1 max-w-[320px] text-[12.5px] leading-relaxed text-cream-dim">
                {target?.heading ? (
                  <>
                    The live Minecraft Wiki opens in an embedded webview inside the Cheese desktop
                    app at <span className="font-mono text-cream-dim">{target.heading}</span>.
                  </>
                ) : (
                  "The live Minecraft Wiki opens in an embedded webview inside the Cheese desktop app."
                )}
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              icon={<ExternalLink className="size-3.5" aria-hidden="true" />}
              onClick={() => void openExternal(openUrl)}
              className="gap-1.5"
            >
              Open in browser
            </Button>
          </div>
        ) : !webviewReadyToMount ? (
          <div className="flex h-full flex-col items-center justify-center gap-2.5 px-6 text-center">
            <Spinner className="size-5 text-cheese-soft" />
            <p className="text-[12.5px] text-cream-dim">Resolving this packet's wiki section…</p>
            <p className="text-[11px] text-cream-faint">
              Matching Java {packet.version} · {packet.state} · {packet.direction}
            </p>
          </div>
        ) : (
          <>
            <electrobun-webview ref={mountWebview} className="wiki-frame" />
            {!frameReady ? (
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2.5 bg-[#0d1116] px-6 text-center">
                <Spinner className="size-5 text-cheese-soft" />
                <p className="text-[12.5px] text-cream-dim">
                  {target?.heading ? `Opening ${target.heading}…` : "Loading Minecraft Wiki…"}
                </p>
                <p className="text-[11px] text-cream-faint">
                  If the page stays blank, open it in your browser.
                </p>
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
