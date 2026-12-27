import {
  SCRIPT_API_NOTES,
  SCRIPT_API_REFERENCE,
  SCRIPT_EVENTS,
  SCRIPT_EXAMPLE,
  SCRIPT_LIMITS,
} from "@shared/scripts";
import { Copy } from "lucide-react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { Modal } from "@/renderer/components/ui/overlays/Modal";
import { ModalHeader } from "@/renderer/components/ui/overlays/ModalHeader";
import { CodeBlock } from "@/renderer/components/ui/viewers/code/CodeBlock";
import { copyToClipboard } from "@/renderer/lib/platform/clipboard";
import { useAppStore } from "@/renderer/store/appStore";

const SECTION_TITLE = "text-caption font-medium uppercase tracking-wide text-cream-faint";
const ROW = "grid gap-0.5 px-3 py-1.5 sm:grid-cols-[250px_minmax(0,1fr)] sm:gap-3";

export interface ScriptReferenceModalProps {
  onClose: () => void;
}

/** Scripting reference dialog: events, API, example, limits, and notes. */
export function ScriptReferenceModal({ onClose }: ScriptReferenceModalProps) {
  const pushToast = useAppStore((state) => state.pushToast);

  const handleCopyExample = async () => {
    if (await copyToClipboard(SCRIPT_EXAMPLE)) {
      pushToast({ kind: "success", title: "Example copied" });
      return;
    }
    pushToast({
      kind: "error",
      title: "Couldn't copy example",
      description: "Cheese couldn't write to the clipboard. Try again.",
    });
  };

  return (
    <Modal
      open
      onClose={onClose}
      labelledBy="script-reference-title"
      describedBy="script-reference-description"
      className="max-w-[980px]"
    >
      <ModalHeader
        title="Scripting reference"
        titleId="script-reference-title"
        description="Events, API, limits, and a starter example for Cheese scripts."
        descriptionId="script-reference-description"
        closeLabel="Close scripting reference"
        onClose={onClose}
      />

      <div className="flex max-h-[min(74vh,720px)] flex-col gap-4 overflow-y-auto px-5 pb-5 sm:px-6 sm:pb-6">
        <section aria-label="Events">
          <h3 className={SECTION_TITLE}>Events</h3>
          <div className="mt-2 divide-y divide-line overflow-hidden rounded-md border border-line bg-ink">
            {SCRIPT_EVENTS.map((event) => (
              <div key={event.name} className={ROW}>
                <code className="font-mono text-caption text-cheese-soft">{event.name}</code>
                <p className="text-caption leading-relaxed text-cream-dim">{event.summary}</p>
              </div>
            ))}
          </div>
        </section>

        <section aria-label="Script API">
          <h3 className={SECTION_TITLE}>Script API</h3>
          <div className="mt-2 divide-y divide-line/70 rounded-md border border-line bg-ink">
            {SCRIPT_API_REFERENCE.map((entry) => (
              <div key={entry.signature} className={ROW}>
                <code className="break-words font-mono text-caption text-cream">
                  {entry.signature}
                </code>
                <p className="text-caption leading-relaxed text-cream-dim">{entry.summary}</p>
              </div>
            ))}
          </div>
        </section>

        <section aria-label="Example">
          <div className="flex items-center justify-between gap-2">
            <h3 className={SECTION_TITLE}>Example</h3>
            <Button
              variant="outline"
              size="xs"
              icon={<Copy className="size-3" aria-hidden="true" />}
              onClick={() => void handleCopyExample()}
            >
              Copy example
            </Button>
          </div>
          <CodeBlock
            code={SCRIPT_EXAMPLE}
            language="javascript"
            className="mt-2 max-h-[280px] overflow-auto rounded-md border border-line bg-ink p-3 text-caption leading-relaxed text-cream-dim"
          />
        </section>

        <div className="grid gap-4 sm:grid-cols-2">
          <section aria-label="Limits">
            <h3 className={SECTION_TITLE}>Limits</h3>
            <ul className="mt-2 list-disc space-y-1 pl-4 font-minecraft text-label leading-relaxed text-cream-faint">
              {SCRIPT_LIMITS.map((limit) => (
                <li key={limit}>{limit}</li>
              ))}
            </ul>
          </section>
          <section aria-label="Notes">
            <h3 className={SECTION_TITLE}>Good to know</h3>
            <ul className="mt-2 list-disc space-y-1 pl-4 font-minecraft text-label leading-relaxed text-cream-faint">
              {SCRIPT_API_NOTES.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </Modal>
  );
}
