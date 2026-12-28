import { EditorState, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import CodeMirror, { type ReactCodeMirrorRef } from "@uiw/react-codemirror";
import { type Ref, useCallback, useImperativeHandle, useMemo, useRef } from "react";
import {
  cheeseCodeMirrorTheme,
  codeMirrorLanguageExtension,
  type SyntaxLanguage,
} from "@/renderer/lib/syntax";
import { cn } from "@/renderer/lib/ui/cn";
import "./syntax-highlight.css";

export interface CodeEditorHandle {
  focus(): void;
}

export interface CodeEditorProps {
  language: SyntaxLanguage;
  value: string;
  onValueChange?: (value: string) => void;
  invalid?: boolean;
  showLineNumbers?: boolean;
  /** CSS height (for example "420px"); when omitted, `rows` sets the height. */
  height?: string;
  rows?: number;
  id?: string;
  placeholder?: string;
  ariaLabel?: string;
  ariaDescribedBy?: string;
  readOnly?: boolean;
  disabled?: boolean;
  /** Soft-wrap long lines at the editor width instead of scrolling horizontally. */
  wrapLines?: boolean;
  maxLength?: number;
  autoFocus?: boolean;
  className?: string;
  onKeyDown?: (event: KeyboardEvent) => void;
  ref?: Ref<CodeEditorHandle>;
}

const DEFAULT_ROWS = 4;

/**
 * CodeMirror 6 editor wrapped for Cheese: Lezer/StreamLanguage highlighting,
 * line numbers, history, bracket matching, and placeholder support inside the
 * shared flat frame style.
 */
export function CodeEditor({
  language,
  value,
  onValueChange,
  invalid = false,
  showLineNumbers = false,
  height,
  rows = DEFAULT_ROWS,
  id,
  placeholder,
  ariaLabel,
  ariaDescribedBy,
  readOnly = false,
  disabled = false,
  wrapLines = false,
  maxLength,
  autoFocus = false,
  className,
  onKeyDown,
  ref,
}: CodeEditorProps) {
  const editorRef = useRef<ReactCodeMirrorRef | null>(null);
  const onValueChangeRef = useRef(onValueChange);
  onValueChangeRef.current = onValueChange;
  const maxLengthRef = useRef(maxLength);
  maxLengthRef.current = maxLength;
  const onKeyDownRef = useRef(onKeyDown);
  onKeyDownRef.current = onKeyDown;

  useImperativeHandle(
    ref,
    () => ({
      focus: () => editorRef.current?.view?.focus(),
    }),
    [],
  );

  const handleChange = useCallback((next: string) => {
    const limit = maxLengthRef.current;
    onValueChangeRef.current?.(
      limit !== undefined && next.length > limit ? next.slice(0, limit) : next,
    );
  }, []);

  const contentAttributes = useMemo(
    () =>
      EditorView.contentAttributes.of({
        ...(id ? { id } : {}),
        ...(ariaLabel ? { "aria-label": ariaLabel } : {}),
        ...(ariaDescribedBy ? { "aria-describedby": ariaDescribedBy } : {}),
        ...(invalid ? { "aria-invalid": "true" } : {}),
        ...(readOnly ? { "aria-readonly": "true" } : {}),
      }),
    [id, ariaLabel, ariaDescribedBy, invalid, readOnly],
  );

  const keydownExtension = useMemo(
    () =>
      EditorView.domEventHandlers({
        keydown(event) {
          onKeyDownRef.current?.(event);
          return event.defaultPrevented;
        },
      }),
    [],
  );

  const extensions = useMemo<Extension[]>(
    () => [
      codeMirrorLanguageExtension(language),
      contentAttributes,
      keydownExtension,
      EditorState.tabSize.of(2),
      ...(wrapLines ? [EditorView.lineWrapping] : []),
    ],
    [language, contentAttributes, keydownExtension, wrapLines],
  );

  const basicSetup = useMemo(
    () => ({
      lineNumbers: showLineNumbers,
      foldGutter: false,
      highlightActiveLine: false,
      highlightActiveLineGutter: false,
      autocompletion: false,
      searchKeymap: false,
      lintKeymap: false,
      highlightSelectionMatches: false,
      allowMultipleSelections: false,
      drawSelection: true,
      dropCursor: true,
      indentOnInput: true,
      bracketMatching: true,
      closeBrackets: true,
      history: true,
    }),
    [showLineNumbers],
  );

  return (
    <div
      data-syntax-language={language}
      className={cn(
        "relative min-w-0 overflow-hidden rounded-md border bg-ink transition-colors duration-150 focus-within:ring-2",
        invalid
          ? "border-rose-500/70 focus-within:border-rose-400 focus-within:ring-rose-500/20"
          : "border-line hover:border-line-strong focus-within:border-cheese focus-within:ring-cheese/20",
        disabled && "pointer-events-none opacity-50",
        className,
      )}
    >
      <CodeMirror
        ref={editorRef}
        value={value}
        height={height ?? `${rows * 22 + 20}px`}
        theme={cheeseCodeMirrorTheme}
        extensions={extensions}
        basicSetup={basicSetup}
        placeholder={placeholder}
        onChange={handleChange}
        editable={!disabled && !readOnly}
        readOnly={readOnly || disabled}
        indentWithTab={false}
        autoFocus={autoFocus}
      />
    </div>
  );
}
