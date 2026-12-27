import { Eye, EyeOff, RotateCcw, SearchX } from "lucide-react";
import { CheeseMark } from "@/branding";
import { Button } from "@/renderer/components/ui/actions/Button";
import { Spinner } from "@/renderer/components/ui/feedback/Spinner";
import { formatEndpoint } from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";
import { useAppStore } from "@/renderer/store/appStore";

export function ListEmptyAll() {
  const proxy = useAppStore((state) => state.proxy);
  const settings = useAppStore((state) => state.settings);
  const listen = proxy.listen ?? { host: settings.listenHost, port: settings.listenPort };

  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 py-10 text-center">
      <div
        className="relative mb-5 flex size-16 items-center justify-center rounded-2xl border border-white/[0.07] bg-surface-2/70 shadow-card"
        aria-hidden="true"
      >
        <CheeseMark size={30} className="opacity-70" />
      </div>

      <h3 className="text-[16px] font-semibold tracking-[-0.015em] text-cream">No packets yet</h3>
      <p className="mt-1.5 max-w-[270px] text-[12.5px] leading-relaxed text-cream-dim">
        Start a Minecraft session through Cheese and captured packets will show up here.
      </p>

      <div className="mt-4 inline-flex items-center gap-2 rounded-full border border-line bg-surface-2/60 px-3 py-1.5 text-[11px] text-cream-faint">
        <span className="relative inline-flex size-1.5 rounded-full bg-cheese" aria-hidden="true" />
        <span>
          Waiting on{" "}
          <span className="font-mono text-cream-dim">
            {formatEndpoint(listen.host, listen.port)}
          </span>
        </span>
      </div>
    </div>
  );
}

export function ListSearching({ query }: { query: string }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 py-10 text-center">
      <span
        className="mb-4 inline-flex size-12 items-center justify-center rounded-xl border border-line bg-surface-2 text-cheese-soft"
        aria-hidden="true"
      >
        <Spinner className="size-5" />
      </span>
      <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-cream">
        Searching packet contents…
      </h3>
      <p className="mt-1.5 max-w-[280px] text-[12.5px] leading-relaxed text-cream-dim">
        Scanning payloads for <span className="font-mono text-cream">{query}</span>.
      </p>
    </div>
  );
}

export function ListEmptyHidden({
  count,
  onShowAll,
  onReset,
}: {
  count: number;
  onShowAll: () => void;
  onReset: () => void;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 py-10 text-center">
      <span
        className="mb-4 inline-flex size-12 items-center justify-center rounded-xl border border-sky-400/25 bg-sky-400/10 text-sky-300"
        aria-hidden="true"
      >
        <EyeOff className="size-5" />
      </span>
      <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-cream">
        All matching packets are hidden
      </h3>
      <p className="mt-1.5 max-w-[290px] text-[12.5px] leading-relaxed text-cream-dim">
        {count.toLocaleString("en-US")} matching {count === 1 ? "packet is" : "packets are"} hidden
        by view-only packet types. They are still captured and counted in Stats.
      </p>
      <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
        <Button
          variant="outline"
          size="sm"
          icon={<Eye className="size-3.5" aria-hidden="true" />}
          onClick={onShowAll}
        >
          Show all hidden
        </Button>
        <Button
          variant="ghost"
          size="sm"
          icon={<RotateCcw className="size-3.5" aria-hidden="true" />}
          onClick={onReset}
        >
          Reset view
        </Button>
      </div>
    </div>
  );
}

export function ListEmptyNoMatches({ error, onReset }: { error?: string; onReset: () => void }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 py-10 text-center">
      <span
        className={cn(
          "mb-4 inline-flex size-12 items-center justify-center rounded-xl border bg-surface-2",
          error ? "border-rose-400/30 text-rose-300" : "border-line text-cream-faint",
        )}
        aria-hidden="true"
      >
        <SearchX className="size-5" />
      </span>
      <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-cream">
        {error ? "Search failed" : "No packets match your search"}
      </h3>
      <p className="mt-1.5 max-w-[280px] text-[12.5px] leading-relaxed text-cream-dim">
        {error ?? "Try a different packet name, ID, direction, or content term."}
      </p>
      <Button
        variant="outline"
        size="sm"
        icon={<RotateCcw className="size-3.5" aria-hidden="true" />}
        onClick={onReset}
        className="mt-4"
      >
        Reset view
      </Button>
    </div>
  );
}
