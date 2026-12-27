import { Eye, EyeOff, RotateCcw, SearchX } from "lucide-react";
import { CheeseMark } from "@/branding";
import { Button } from "@/renderer/components/ui/actions/Button";
import { Spinner } from "@/renderer/components/ui/feedback/Spinner";
import { formatEndpoint } from "@/renderer/lib/text/format";
import { useAppStore } from "@/renderer/store/appStore";

export function ListEmptyAll() {
  const proxy = useAppStore((state) => state.proxy);
  const settings = useAppStore((state) => state.settings);
  const listen = proxy.listen ?? { host: settings.listenHost, port: settings.listenPort };

  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 py-10 text-center">
      <CheeseMark size={28} className="opacity-60" />
      <h3 className="mt-4 text-title font-semibold text-cream">No packets yet</h3>
      <p className="mt-1.5 max-w-[280px] font-minecraft text-body leading-relaxed text-cream-dim">
        Start a Minecraft session through Cheese and captured packets will show up here.
      </p>
      <p className="mt-4 flex items-center gap-2 text-caption text-cream-faint">
        <span className="size-1.5 rounded-full bg-cheese" aria-hidden="true" />
        Waiting on{" "}
        <span className="font-mono text-cream-dim">{formatEndpoint(listen.host, listen.port)}</span>
      </p>
    </div>
  );
}

export function ListSearching({ query }: { query: string }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 py-10 text-center">
      <Spinner className="size-5 text-cream-faint" />
      <h3 className="mt-4 text-title font-semibold text-cream">Searching packet contents…</h3>
      <p className="mt-1.5 max-w-[280px] font-minecraft text-body leading-relaxed text-cream-dim">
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
      <EyeOff className="size-5 text-cream-faint" aria-hidden="true" />
      <h3 className="mt-4 text-title font-semibold text-cream">All matching packets are hidden</h3>
      <p className="mt-1.5 max-w-[300px] font-minecraft text-body leading-relaxed text-cream-dim">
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
      <SearchX
        className={error ? "size-5 text-rose-300" : "size-5 text-cream-faint"}
        aria-hidden="true"
      />
      <h3 className="mt-4 text-title font-semibold text-cream">
        {error ? "Search failed" : "No packets match your search"}
      </h3>
      <p className="mt-1.5 max-w-[290px] font-minecraft text-body leading-relaxed text-cream-dim">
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
