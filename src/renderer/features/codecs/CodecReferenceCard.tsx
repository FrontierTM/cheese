import {
  CODEC_COUNT_PREFIXES,
  CODEC_MANIFEST_EXAMPLE,
  CODEC_MANIFEST_FORMAT,
  CODEC_PRIMITIVE_TYPES,
  MAX_CUSTOM_CODECS,
} from "@shared/codecs";
import { Copy } from "lucide-react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { PanelHeader } from "@/renderer/components/ui/layout/Card";
import { CodeBlock } from "@/renderer/components/ui/viewers/code/CodeBlock";
import { STATS_CARD } from "@/renderer/features/monitor/stats/StatsUi";
import { cn } from "@/renderer/lib/ui/cn";

export function CodecReferenceCard({ onCopyExample }: { onCopyExample: () => void }) {
  return (
    <section
      aria-label="Codec manifest reference"
      className={cn(STATS_CARD, "flex min-w-0 flex-col overflow-hidden")}
    >
      <PanelHeader
        title="Manifest format"
        badge={
          <span className="font-mono text-caption text-cream-faint">{CODEC_MANIFEST_FORMAT}</span>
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

      <div className="flex flex-col gap-4 p-4">
        <p className="font-minecraft text-body leading-relaxed text-cream-dim">
          Name each channel and describe its binary body from first byte to last. Fields use
          big-endian by default; add <code className="font-mono text-cream">"endian": "le"</code>{" "}
          for little-endian numbers or counts. Arrays can use fixed counts or a prefix with{" "}
          <code className="font-mono text-cream">u8</code>,{" "}
          <code className="font-mono text-cream">u16</code>,{" "}
          <code className="font-mono text-cream">u32</code>, or{" "}
          <code className="font-mono text-cream">varint</code>.
        </p>

        <div>
          <h4 className="text-caption font-medium text-cream-faint">Primitive field types</h4>
          <p className="mt-1.5 font-mono text-caption leading-relaxed text-cream-dim">
            {CODEC_PRIMITIVE_TYPES.join(" · ")}
          </p>
          <p className="mt-1 font-mono text-caption leading-relaxed text-cream-dim">
            {["array", "struct", "optional", "switch"].join(" · ")}
          </p>
          <p className="mt-2 font-minecraft text-label leading-relaxed text-cream-faint">
            Count prefixes: {CODEC_COUNT_PREFIXES.join(", ")}. Composite fields nest up to 6 levels;{" "}
            <code className="font-mono text-cream">switch</code> reads an earlier sibling field and
            picks a matching case.
          </p>
        </div>

        <div>
          <h4 className="text-caption font-medium text-cream-faint">Example</h4>
          <CodeBlock
            code={CODEC_MANIFEST_EXAMPLE}
            language="json"
            className="mt-1.5 max-h-[360px] overflow-auto rounded-md border border-line bg-ink p-3 text-caption leading-relaxed text-cream-dim"
          />
        </div>

        <p className="font-minecraft text-label leading-relaxed text-cream-faint">
          Unknown channel or undecodable body? The packet keeps its raw bytes and JSON data; a
          failed codec shows an error label instead of ending the session. Limits:{" "}
          {MAX_CUSTOM_CODECS} custom codecs, 128 fields per codec, 4096 array items.
        </p>
      </div>
    </section>
  );
}
