import {
  CODEC_COUNT_PREFIXES,
  CODEC_MANIFEST_EXAMPLE,
  CODEC_MANIFEST_FORMAT,
  CODEC_PRIMITIVE_TYPES,
  MAX_CUSTOM_CODECS,
} from "@shared/codecs";
import { Braces, Copy } from "lucide-react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { PanelHeader } from "@/renderer/components/ui/layout/Card";
import { STATS_CARD } from "@/renderer/features/monitor/stats/StatsUi";
import { cn } from "@/renderer/lib/ui/cn";

export function CodecReferenceCard({ onCopyExample }: { onCopyExample: () => void }) {
  return (
    <section
      aria-label="Codec manifest reference"
      className={cn(STATS_CARD, "flex min-w-0 flex-col overflow-hidden")}
    >
      <PanelHeader
        icon={Braces}
        title="Manifest format"
        badge={
          <span className="font-mono text-[10.5px] text-cream-faint">{CODEC_MANIFEST_FORMAT}</span>
        }
        trailing={
          <Button
            variant="outline"
            size="xs"
            icon={<Copy className="size-3" aria-hidden="true" />}
            onClick={onCopyExample}
          >
            Copy example
          </Button>
        }
      />

      <div className="flex flex-col gap-3 p-4">
        <p className="text-[11.5px] leading-relaxed text-cream-dim">
          Name each channel and describe its binary body from first byte to last. Fields use
          big-endian by default; add <code className="font-mono text-cream">"endian": "le"</code>{" "}
          for little-endian numbers or counts. Arrays can use fixed counts or a prefix with{" "}
          <code className="font-mono text-cream">u8</code>,{" "}
          <code className="font-mono text-cream">u16</code>,{" "}
          <code className="font-mono text-cream">u32</code>, or{" "}
          <code className="font-mono text-cream">varint</code>.
        </p>

        <div>
          <p className="mb-1.5 text-[10px] font-medium uppercase tracking-[0.14em] text-cream-faint">
            Primitive field types
          </p>
          <div className="flex flex-wrap gap-1">
            {CODEC_PRIMITIVE_TYPES.map((type) => (
              <span
                key={type}
                className="inline-flex items-center rounded-[4px] border border-line bg-ink/40 px-1.5 py-[3px] font-mono text-[10px] leading-none text-cream-dim"
              >
                {type}
              </span>
            ))}
            {["array", "struct", "optional", "switch"].map((type) => (
              <span
                key={type}
                className="inline-flex items-center rounded-[4px] border border-sky-400/25 bg-sky-400/[0.07] px-1.5 py-[3px] font-mono text-[10px] leading-none text-sky-300"
              >
                {type}
              </span>
            ))}
          </div>
          <p className="mt-1.5 text-[10.5px] leading-relaxed text-cream-faint">
            Count prefixes: {CODEC_COUNT_PREFIXES.join(", ")}. Composite fields nest up to 6 levels;{" "}
            <code className="font-mono text-cream">switch</code> reads an earlier sibling field and
            picks a matching case.
          </p>
        </div>

        <div>
          <p className="mb-1.5 text-[10px] font-medium uppercase tracking-[0.14em] text-cream-faint">
            Example
          </p>
          <pre className="max-h-[360px] overflow-auto rounded-md border border-line bg-ink/55 p-2.5 font-mono text-[10.5px] leading-relaxed text-cream-dim">
            {CODEC_MANIFEST_EXAMPLE}
          </pre>
        </div>

        <div className="rounded-md border border-line/80 bg-surface-2/45 px-2.5 py-2 text-[11px] leading-relaxed text-cream-faint">
          Unknown channel or undecodable body? The packet keeps its raw bytes and JSON data; a
          failed codec shows an error badge instead of ending the session. Limits:{" "}
          {MAX_CUSTOM_CODECS} custom codecs, 128 fields per codec, 4096 array items.
        </div>
      </div>
    </section>
  );
}
