import { CircleAlert, TriangleAlert, Upload } from "lucide-react";
import { type ReactNode, type SyntheticEvent, useRef, useState } from "react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { Label } from "@/renderer/components/ui/forms/Label";
import { Radio } from "@/renderer/components/ui/forms/Radio";
import { Textarea } from "@/renderer/components/ui/forms/Textarea";
import { cn } from "@/renderer/lib/ui/cn";
import { Modal } from "./Modal.tsx";
import { ModalHeader } from "./ModalHeader.tsx";

export type ImportJsonResult =
  { ok: true; imported: number; skipped: string[] } | { ok: false; message: string };

export interface ImportJsonMode<Mode extends string = string> {
  value: Mode;
  label: string;
  description: string;
}

export interface ImportJsonModalProps<Mode extends string = string> {
  idPrefix: string;
  eyebrow: string;
  title: string;
  description: ReactNode;
  jsonLabel: string;
  placeholder: string;
  rows?: number;
  example?: { label: string; text: string };
  modes: readonly ImportJsonMode<Mode>[];
  existingCount: number;
  replaceWarning: (existingCount: number) => ReactNode;
  onClose: () => void;
  onImported: (summary: { imported: number; skipped: string[] }) => void;
  onSubmit: (text: string, mode: Mode) => Promise<ImportJsonResult>;
  className?: string;
}

/** Shared paste-and-validate import dialog for JSON manifest formats. */
export function ImportJsonModal<Mode extends string = string>({
  idPrefix,
  eyebrow,
  title,
  description,
  jsonLabel,
  placeholder,
  rows = 8,
  example,
  modes,
  existingCount,
  replaceWarning,
  onClose,
  onImported,
  onSubmit,
  className,
}: ImportJsonModalProps<Mode>) {
  const [text, setText] = useState("");
  const [mode, setMode] = useState<Mode>(() => modes[0]?.value as Mode);
  const [error, setError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const titleId = `${idPrefix}-title`;
  const descriptionId = `${idPrefix}-description`;
  const jsonId = `${idPrefix}-json`;
  const errorId = `${idPrefix}-error`;

  const requestClose = () => {
    if (importing) return;
    onClose();
  };

  const handleSubmit = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (importing) return;

    setError(null);
    setImporting(true);
    const result = await onSubmit(text, mode);
    setImporting(false);
    if (!result.ok) {
      setError(result.message);
      textareaRef.current?.focus();
      return;
    }
    onImported({ imported: result.imported, skipped: result.skipped });
  };

  return (
    <Modal
      open
      onClose={requestClose}
      labelledBy={titleId}
      describedBy={descriptionId}
      initialFocusRef={textareaRef}
      layer="base"
      className={className}
    >
      <form onSubmit={handleSubmit} noValidate className="relative overflow-hidden">
        <ModalHeader
          eyebrow={eyebrow}
          title={title}
          titleId={titleId}
          description={description}
          descriptionId={descriptionId}
          closeLabel="Close import dialog"
          onClose={requestClose}
          closeDisabled={importing}
        />

        <div className="flex flex-col gap-3.5 px-5 pb-5 pt-4 sm:px-6 sm:pb-6">
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor={jsonId}>{jsonLabel}</Label>
              {example ? (
                <button
                  type="button"
                  onClick={() => {
                    setText(example.text);
                    if (error) setError(null);
                    textareaRef.current?.focus();
                  }}
                  className="rounded-sm text-[11px] font-medium text-cheese-soft outline-none hover:text-cream focus-visible:ring-2 focus-visible:ring-cheese/50"
                >
                  {example.label}
                </button>
              ) : null}
            </div>
            <Textarea
              ref={textareaRef}
              id={jsonId}
              value={text}
              onValueChange={(value) => {
                setText(value);
                if (error) setError(null);
              }}
              rows={rows}
              spellCheck={false}
              autoComplete="off"
              placeholder={placeholder}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errorId : undefined}
              className="rounded-lg bg-ink-deep/70 p-3 font-mono text-[11.5px] leading-relaxed placeholder:text-cream-faint/60 selection:bg-cheese/30"
            />
          </div>

          <fieldset className="min-w-0">
            <legend className="text-[12px] font-medium leading-none text-cream-dim">
              Import mode
            </legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {modes.map((option) => {
                const active = mode === option.value;
                const inputId = `${idPrefix}-mode-${option.value}`;
                return (
                  <Label
                    key={option.value}
                    htmlFor={inputId}
                    className={cn(
                      "cursor-pointer flex-col items-stretch gap-1 rounded-lg border px-3 py-2.5 leading-snug focus-within:ring-2 focus-within:ring-cheese/50",
                      active
                        ? "border-cheese/50 bg-cheese/[0.08]"
                        : "border-line bg-surface-2/50 hover:border-line-strong hover:bg-surface-2",
                    )}
                  >
                    <span className="flex items-center gap-2 text-[12px] font-medium text-cream">
                      <Radio
                        id={inputId}
                        name={`${idPrefix}-mode`}
                        value={option.value}
                        checked={active}
                        showFocusRing={false}
                        onChange={() => {
                          setMode(option.value);
                          if (error) setError(null);
                        }}
                      />
                      {option.label}
                    </span>
                    <span className="pl-[22px] text-[11px] leading-snug text-cream-faint">
                      {option.description}
                    </span>
                  </Label>
                );
              })}
            </div>
          </fieldset>

          {mode === "replace" ? (
            <div className="flex items-start gap-2 rounded-lg border border-amber-400/25 bg-amber-400/[0.06] px-3 py-2.5 text-[11.5px] leading-snug text-amber-100/90">
              <TriangleAlert
                className="mt-px size-3.5 shrink-0 text-amber-300"
                aria-hidden="true"
              />
              <span>{replaceWarning(existingCount)}</span>
            </div>
          ) : null}

          {error ? (
            <p
              id={errorId}
              role="alert"
              className="flex items-start gap-1.5 text-[11.5px] leading-snug text-rose-300"
            >
              <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-words">{error}</span>
            </p>
          ) : null}

          <div className="mt-1 flex items-center justify-end gap-2">
            <Button variant="outline" size="sm" onClick={requestClose} disabled={importing}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              loading={importing}
              icon={<Upload className="size-3.5" aria-hidden="true" />}
              className="min-w-[124px]"
            >
              {importing ? "Importing\u2026" : "Import"}
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
