import { useMemo } from "react";
import { type HighlightNode, highlightNodes, type SyntaxLanguage } from "@/renderer/lib/syntax";
import { cn } from "@/renderer/lib/ui/cn";
import "./syntax-highlight.css";

function HighlightedNodes({ nodes }: { nodes: readonly HighlightNode[] }) {
  return (
    <>
      {nodes.map((node, index) =>
        node.type === "text" ? (
          node.value
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: lowlight token trees are immutable and never reordered
          <span key={index} className={node.className}>
            <HighlightedNodes nodes={node.children} />
          </span>
        ),
      )}
    </>
  );
}

export interface CodeBlockProps {
  code: string;
  language: SyntaxLanguage;
  className?: string;
}

/** Read-only lowlight (highlight.js) code block; pass layout classes via `className`. */
export function CodeBlock({ code, language, className }: CodeBlockProps) {
  const nodes = useMemo(() => highlightNodes(code, language), [code, language]);
  return (
    <pre data-syntax-language={language} className={cn("m-0 font-mono", className)}>
      <code className={`hljs language-${language}`}>
        <HighlightedNodes nodes={nodes} />
      </code>
    </pre>
  );
}

export interface InlineCodeProps {
  code: string;
  language: SyntaxLanguage;
  className?: string;
}

/** Inline highlighted text for single-line or flowing displays. */
export function InlineCode({ code, language, className }: InlineCodeProps) {
  const nodes = useMemo(() => highlightNodes(code, language), [code, language]);
  return (
    <span
      data-syntax-language={language}
      className={cn("hljs font-mono", `language-${language}`, className)}
    >
      <HighlightedNodes nodes={nodes} />
    </span>
  );
}
