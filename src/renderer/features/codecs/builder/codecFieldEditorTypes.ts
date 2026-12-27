import type { ComponentType } from "react";
import type { CodecDraftField } from "./codecDraft";

export interface CodecFieldEditorProps {
  field: CodecDraftField;
  /** Top-level and struct members are named; array items, optional values, and cases are not. */
  named: boolean;
  depth: number;
  priorNames: readonly string[];
  idPrefix: string;
  badge?: string;
  roleLabel?: string;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  onRemove?: () => void;
  removeLabel?: string;
  onChange: (next: CodecDraftField) => void;
}

export type CodecFieldEditorComponent = ComponentType<CodecFieldEditorProps>;
