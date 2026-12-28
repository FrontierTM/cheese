import { parseTargetAddress } from "@shared/validation/validation";
import type { LucideIcon } from "lucide-react";
import {
  ArrowRight,
  Braces,
  Bug,
  ChartColumn,
  CircleStop,
  FileCode2,
  House,
  ListFilter,
  Server,
  Settings,
  ShieldAlert,
} from "lucide-react";
import { useState } from "react";
import { IconButton } from "@/renderer/components/ui/actions/IconButton";
import { GithubIcon } from "@/renderer/components/ui/feedback/GithubIcon";
import { Spinner } from "@/renderer/components/ui/feedback/Spinner";
import { REPO_URL } from "@/renderer/lib/platform/links";
import { action } from "@/renderer/lib/platform/rpc";
import { formatEndpoint } from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";
import { type MonitorView, useAppStore } from "@/renderer/store/appStore";

const NAV_ITEM =
  "relative inline-flex h-full items-center gap-1.5 px-3 text-label font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cheese/50 disabled:pointer-events-none disabled:opacity-60";
const NAV_LABEL = "hidden min-[1080px]:inline";

const VIEW_ITEMS: { view: MonitorView; label: string; icon: LucideIcon }[] = [
  { view: "packets", label: "Monitor", icon: Server },
  { view: "stats", label: "Stats", icon: ChartColumn },
  { view: "entities", label: "Entities", icon: Bug },
  { view: "filters", label: "Filters", icon: ListFilter },
  { view: "codecs", label: "Codecs", icon: Braces },
  { view: "scripts", label: "Scripts", icon: FileCode2 },
  { view: "intercept", label: "Intercept", icon: ShieldAlert },
  { view: "settings", label: "Settings", icon: Settings },
];

export function MonitorNavbar() {
  const proxy = useAppStore((state) => state.proxy);
  const settings = useAppStore((state) => state.settings);
  const monitorView = useAppStore((state) => state.monitorView);
  const setMonitorView = useAppStore((state) => state.setMonitorView);
  const setView = useAppStore((state) => state.setView);
  const applyProxy = useAppStore((state) => state.applyProxy);
  const pushToast = useAppStore((state) => state.pushToast);
  const openExternal = useAppStore((state) => state.openExternal);
  const heldCount = useAppStore((state) => state.intercept.queue.length);
  const [stopping, setStopping] = useState(false);

  const listening = proxy.status === "listening";
  const listen = proxy.listen ?? { host: settings.listenHost, port: settings.listenPort };
  const parsedTarget = parseTargetAddress(settings.targetHost);
  const target =
    proxy.target ??
    (parsedTarget.ok
      ? { host: parsedTarget.host, port: parsedTarget.port ?? settings.targetPort }
      : { host: settings.targetHost, port: settings.targetPort });
  const version = proxy.version ?? settings.version;
  const account = proxy.account;
  const sessionActive = proxy.sessionActive;

  const handleDisconnect = async () => {
    if (stopping) return;
    setStopping(true);
    const result = await action("stopListening", {}, { timeoutMs: 20_000 });
    if (result.ok) {
      applyProxy(result.data.proxy);
      setStopping(false);
      return;
    }
    setStopping(false);
    pushToast({
      kind: "error",
      title: "Couldn't stop listening",
      description: result.error.message,
    });
  };

  return (
    <header className="flex h-[52px] shrink-0 items-center gap-3 border-b border-line bg-surface pl-3 pr-3 sm:pl-4">
      <span
        aria-hidden="true"
        title={listening ? "Listening" : "Stopped"}
        className={cn(
          "inline-flex size-2 shrink-0 rounded-full md:hidden",
          listening ? "bg-mint" : "bg-cream-faint",
        )}
      />

      <div className="hidden min-w-0 flex-1 items-center gap-2.5 md:flex" aria-live="polite">
        <span
          aria-hidden="true"
          className={cn(
            "inline-flex size-2 shrink-0 rounded-full",
            listening ? "bg-mint" : "bg-cream-faint",
          )}
        />
        <div className="min-w-0 leading-tight">
          <p className="flex min-w-0 items-center gap-1.5 truncate font-mono text-label text-cream">
            <span className="truncate">{formatEndpoint(listen.host, listen.port)}</span>
            <ArrowRight className="size-3 shrink-0 text-cream-faint" aria-hidden="true" />
            <span className="truncate">{formatEndpoint(target.host, target.port)}</span>
          </p>
          <p className="mt-0.5 flex min-w-0 items-center gap-1.5 truncate text-caption text-cream-faint">
            <span className={listening ? "text-mint" : undefined}>
              {listening ? "Listening" : "Stopped"}
            </span>
            <span>·</span>
            <span>Java {version || "—"}</span>
            <span>·</span>
            <span className={sessionActive ? "text-mint" : undefined}>
              {sessionActive ? "Session active" : "No active session"}
            </span>
            {account ? (
              <>
                <span>·</span>
                <span className="truncate">
                  {account.mode === "microsoft"
                    ? `Microsoft account (${account.username})`
                    : account.username}
                </span>
              </>
            ) : null}
          </p>
        </div>
      </div>

      <nav aria-label="Primary" className="ml-auto flex h-full shrink-0 items-center gap-1">
        <div className="flex h-full items-center">
          {VIEW_ITEMS.map((item) => {
            const active = monitorView === item.view;
            const Icon = item.icon;
            const heldBadge = item.view === "intercept" && heldCount > 0 ? heldCount : null;
            return (
              <button
                key={item.view}
                type="button"
                aria-label={item.label}
                aria-current={active ? "page" : undefined}
                title={
                  heldBadge
                    ? `${item.label} — ${heldBadge} ${heldBadge === 1 ? "packet" : "packets"} held`
                    : item.label
                }
                onClick={() => setMonitorView(item.view)}
                className={cn(
                  NAV_ITEM,
                  active ? "text-cream" : "text-cream-dim hover:bg-white/[0.04] hover:text-cream",
                )}
              >
                <Icon
                  className={cn("size-[15px]", active ? "text-cheese-soft" : "text-cream-faint")}
                  aria-hidden="true"
                />
                <span className={NAV_LABEL}>{item.label}</span>
                {heldBadge ? (
                  <span
                    aria-hidden="true"
                    className="inline-flex h-4 min-w-4 items-center justify-center rounded bg-amber-400/15 px-1 font-mono text-micro font-medium leading-none tabular-nums text-amber-200"
                  >
                    {heldBadge}
                  </span>
                ) : null}
                {active ? (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-2 bottom-0 h-0.5 rounded-t bg-cheese"
                  />
                ) : null}
              </button>
            );
          })}
        </div>

        <span className="mx-1.5 hidden h-5 w-px bg-line sm:block" aria-hidden="true" />

        {listening ? (
          <button
            type="button"
            aria-label="Disconnect"
            title="Disconnect and stop listening"
            onClick={() => void handleDisconnect()}
            disabled={stopping}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-rose-400/30 px-2.5 text-label font-medium text-rose-300 outline-none transition-colors hover:border-rose-400 hover:bg-rose-500/10 hover:text-rose-200 focus-visible:ring-2 focus-visible:ring-cheese/50 disabled:pointer-events-none disabled:opacity-60"
          >
            {stopping ? (
              <Spinner className="size-[15px]" />
            ) : (
              <CircleStop className="size-[15px]" aria-hidden="true" />
            )}
            <span className={NAV_LABEL}>{stopping ? "Stopping…" : "Disconnect"}</span>
          </button>
        ) : (
          <button
            type="button"
            aria-label="Home"
            title="Back to Home"
            onClick={() => setView("home")}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line-strong bg-surface-2 px-2.5 text-label font-medium text-cream outline-none transition-colors hover:bg-surface-3 focus-visible:ring-2 focus-visible:ring-cheese/50"
          >
            <House className="size-[15px]" aria-hidden="true" />
            <span className={NAV_LABEL}>Home</span>
          </button>
        )}

        <IconButton
          label="Open FrontierTM on GitHub"
          title="Open FrontierTM on GitHub"
          icon={<GithubIcon className="size-[15px]" />}
          onClick={() => void openExternal(REPO_URL)}
          className="hover:text-cream"
        />
      </nav>
    </header>
  );
}
