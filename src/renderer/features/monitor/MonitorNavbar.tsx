import { parseTargetAddress } from "@shared/validation/validation";
import type { LucideIcon } from "lucide-react";
import {
  ArrowRight,
  Braces,
  Bug,
  ChartColumn,
  CircleStop,
  House,
  ListFilter,
  Server,
  Settings,
} from "lucide-react";
import { useState } from "react";
import { IconButton } from "@/renderer/components/ui/actions/IconButton";
import { GithubIcon } from "@/renderer/components/ui/feedback/GithubIcon";
import { Spinner } from "@/renderer/components/ui/feedback/Spinner";
import { REPO_URL } from "@/renderer/lib/platform/links";
import { action } from "@/renderer/lib/platform/rpc";
import { formatEndpoint, formatSessions } from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";
import { type MonitorView, useAppStore } from "@/renderer/store/appStore";

const NAV_ITEM =
  "inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-cheese/50 disabled:pointer-events-none disabled:opacity-60";
const NAV_LABEL = "hidden min-[1080px]:inline";

const VIEW_ITEMS: { view: MonitorView; label: string; icon: LucideIcon }[] = [
  { view: "packets", label: "Monitor", icon: Server },
  { view: "stats", label: "Stats", icon: ChartColumn },
  { view: "entities", label: "Entities", icon: Bug },
  { view: "filters", label: "Filters", icon: ListFilter },
  { view: "codecs", label: "Codecs", icon: Braces },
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
  const sessions = proxy.activeSessions ?? 0;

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
    <header className="flex h-[60px] shrink-0 items-center gap-3 border-b border-line/70 bg-surface/75 px-3 backdrop-blur-xl sm:px-4">
      <span
        aria-hidden="true"
        title={listening ? "Listening" : "Stopped"}
        className={cn(
          "inline-flex size-2 shrink-0 rounded-full md:hidden",
          listening ? "live-dot bg-mint" : "bg-cream-faint",
        )}
      />

      <div className="hidden min-w-0 flex-1 items-center gap-3 md:flex" aria-live="polite">
        <span
          className={cn(
            "relative inline-flex size-8 shrink-0 items-center justify-center rounded-full border bg-surface-2/70",
            listening ? "border-mint/25" : "border-line",
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              "inline-flex size-2 rounded-full",
              listening ? "live-dot bg-mint" : "bg-cream-faint",
            )}
          />
        </span>
        <div className="min-w-0 leading-[1.4]">
          <p className="flex min-w-0 items-center gap-1.5 truncate font-mono text-[12px] text-cream/90">
            <span className="truncate">{formatEndpoint(listen.host, listen.port)}</span>
            <ArrowRight className="size-3 shrink-0 text-cream-faint" aria-hidden="true" />
            <span className="truncate">{formatEndpoint(target.host, target.port)}</span>
          </p>
          <p className="mt-0.5 flex min-w-0 items-center gap-1.5 truncate text-[10.5px] text-cream-faint">
            <span className={listening ? "text-mint/90" : undefined}>
              {listening ? "Listening" : "Stopped"}
            </span>
            <span className="text-line-strong">·</span>
            <span>Java {version || "—"}</span>
            <span className="text-line-strong">·</span>
            <span className={sessions > 0 ? "text-mint" : undefined}>
              {formatSessions(sessions)}
            </span>
            {account ? (
              <>
                <span className="text-line-strong">·</span>
                <span className="truncate">
                  {account.mode === "microsoft"
                    ? `Microsoft Account (${account.username})`
                    : account.username}
                </span>
              </>
            ) : null}
          </p>
        </div>
      </div>

      <nav aria-label="Primary" className="ml-auto flex shrink-0 items-center gap-2">
        <div className="flex items-center gap-0.5 rounded-xl border border-line/80 bg-surface-2/60 p-1">
          {VIEW_ITEMS.map((item) => {
            const active = monitorView === item.view;
            const Icon = item.icon;
            return (
              <button
                key={item.view}
                type="button"
                aria-label={item.label}
                aria-current={active ? "page" : undefined}
                title={item.label}
                onClick={() => setMonitorView(item.view)}
                className={cn(
                  NAV_ITEM,
                  active
                    ? "bg-surface-4 text-cream shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
                    : "text-cream-dim hover:bg-white/[0.05] hover:text-cream",
                )}
              >
                <Icon
                  className={cn("size-[15px]", active && "text-cheese-soft")}
                  aria-hidden="true"
                />
                <span className={NAV_LABEL}>{item.label}</span>
              </button>
            );
          })}
        </div>

        <span className="mx-0.5 hidden h-5 w-px bg-line sm:block" aria-hidden="true" />

        {listening ? (
          <button
            type="button"
            aria-label="Disconnect"
            title="Disconnect and stop listening"
            onClick={() => void handleDisconnect()}
            disabled={stopping}
            className={cn(
              NAV_ITEM,
              "border border-rose-400/20 bg-rose-500/[0.06] text-rose-300 hover:border-rose-400/35 hover:bg-rose-500/[0.12] hover:text-rose-200",
            )}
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
            className={cn(
              NAV_ITEM,
              "border border-line-strong/80 bg-surface-2/80 text-cream hover:bg-surface-3",
            )}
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
