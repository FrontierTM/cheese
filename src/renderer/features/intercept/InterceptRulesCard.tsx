import type { InterceptRule } from "@shared/intercept";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { IconButton } from "@/renderer/components/ui/actions/IconButton";
import { Switch } from "@/renderer/components/ui/forms/Switch";
import { PanelHeader } from "@/renderer/components/ui/layout/Card";
import { STATS_CARD } from "@/renderer/features/monitor/stats/StatsUi";
import {
  formatRuleScope,
  type InterceptRuleDraft,
  isRuleDraftDirty,
  newInterceptRuleDraft,
  patternsToText,
  ruleDraftFromRecord,
  ruleDraftToInput,
} from "@/renderer/lib/intercept/interceptUi";
import { cn } from "@/renderer/lib/ui/cn";
import { useAppStore } from "@/renderer/store/appStore";
import { InterceptRuleForm } from "./InterceptRuleForm";

/** Pause-rule list plus inline create/edit form. */
export function InterceptRulesCard() {
  const rules = useAppStore((state) => state.intercept.config.rules);
  const saveInterceptRule = useAppStore((state) => state.saveInterceptRule);
  const deleteInterceptRule = useAppStore((state) => state.deleteInterceptRule);
  const setInterceptRuleEnabled = useAppStore((state) => state.setInterceptRuleEnabled);
  const pushToast = useAppStore((state) => state.pushToast);

  const [draft, setDraft] = useState<InterceptRuleDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [togglingIds, setTogglingIds] = useState<ReadonlySet<string>>(new Set());
  const [formError, setFormError] = useState<string | null>(null);

  const editingRecord = draft?.id ? (rules.find((rule) => rule.id === draft.id) ?? null) : null;
  const draftDirty = draft ? (draft.id ? isRuleDraftDirty(draft, editingRecord) : true) : false;
  const enabledCount = rules.filter((rule) => rule.enabled).length;

  // Close the editor if its rule disappears through another surface.
  useEffect(() => {
    if (draft?.id && !rules.some((rule) => rule.id === draft.id)) {
      setDraft(null);
      setFormError(null);
    }
  }, [rules, draft?.id]);

  const closeEditor = () => {
    setDraft(null);
    setFormError(null);
  };

  const openEditor = (rule: InterceptRule) => {
    setDraft(ruleDraftFromRecord(rule));
    setFormError(null);
  };

  const startNew = () => {
    setDraft(newInterceptRuleDraft(rules));
    setFormError(null);
  };

  const patchDraft = (patch: Partial<InterceptRuleDraft>) => {
    setDraft((current) => (current ? { ...current, ...patch } : current));
    if (formError) setFormError(null);
  };

  const handleSave = async () => {
    if (!draft || saving) return;
    setSaving(true);
    setFormError(null);
    const result = await saveInterceptRule(ruleDraftToInput(draft), draft.id);
    setSaving(false);
    if (!result.ok) {
      setFormError(result.error.message);
      return;
    }
    setDraft(null);
    pushToast({
      kind: "success",
      title: draft.id ? "Pause rule saved" : "Pause rule created",
      description: result.data.rule.name,
    });
  };

  const handleDelete = async (rule: InterceptRule) => {
    if (deletingId) return;
    setDeletingId(rule.id);
    const result = await deleteInterceptRule(rule.id);
    setDeletingId(null);
    if (!result.ok) {
      pushToast({
        kind: "error",
        title: "Couldn't delete pause rule",
        description: result.error.message,
      });
      return;
    }
    pushToast({ kind: "success", title: "Pause rule deleted", description: rule.name });
  };

  const handleToggle = async (rule: InterceptRule, enabled: boolean) => {
    setTogglingIds((previous) => new Set(previous).add(rule.id));
    const result = await setInterceptRuleEnabled(rule.id, enabled);
    setTogglingIds((previous) => {
      const next = new Set(previous);
      next.delete(rule.id);
      return next;
    });
    if (!result.ok) {
      pushToast({
        kind: "error",
        title: "Couldn't update pause rule",
        description: result.error.message,
      });
    }
  };

  return (
    <section aria-label="Pause rules" className={cn(STATS_CARD, "flex min-w-0 flex-col")}>
      <PanelHeader
        title="Pause rules"
        badge={
          <span className="font-mono text-caption tabular-nums text-cream-faint">
            {enabledCount} / {rules.length} on
          </span>
        }
        description="Matching packets pause in Monitor; later packets wait behind them in arrival order."
        trailing={
          <Button
            variant="outline"
            size="xs"
            icon={<Plus className="size-3" aria-hidden="true" />}
            onClick={startNew}
            disabled={saving}
          >
            New rule
          </Button>
        }
      />

      {draft ? (
        <InterceptRuleForm
          draft={draft}
          saving={saving}
          dirty={draftDirty}
          error={formError}
          onPatch={patchDraft}
          onCancel={closeEditor}
          onSubmit={() => void handleSave()}
        />
      ) : null}

      {rules.length === 0 ? (
        <div className="px-4 py-6">
          <p className="font-minecraft text-label leading-relaxed text-cream-faint">
            No pause rules yet. Create one to choose which packets should stop for review.
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-line">
          {rules.map((rule) => {
            const selected = draft?.id === rule.id;
            return (
              <li
                key={rule.id}
                className={cn(
                  "flex items-start gap-2 px-4 py-3 transition-colors",
                  selected ? "bg-surface-2" : "hover:bg-white/[0.02]",
                )}
              >
                <button
                  type="button"
                  aria-current={selected ? "true" : undefined}
                  onClick={() => openEditor(rule)}
                  className="min-w-0 flex-1 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-cheese/50"
                >
                  <span
                    className={cn(
                      "block truncate text-body font-medium",
                      rule.enabled ? "text-cream" : "text-cream-dim",
                    )}
                    title={rule.description || rule.name}
                  >
                    {rule.name}
                  </span>
                  <span className="mt-0.5 block truncate font-mono text-caption text-cream-faint">
                    {formatRuleScope(rule)}
                  </span>
                  <span className="mt-0.5 block truncate font-mono text-caption text-cheese-soft/90">
                    {patternsToText(rule.patterns)}
                  </span>
                </button>

                <div className="flex shrink-0 items-center gap-0.5">
                  <Switch
                    checked={rule.enabled}
                    label={`${rule.enabled ? "Disable" : "Enable"} ${rule.name}`}
                    disabled={togglingIds.has(rule.id)}
                    onChange={(checked) => void handleToggle(rule, checked)}
                    className="mr-1"
                  />
                  <IconButton
                    label={`Edit ${rule.name}`}
                    icon={<Pencil className="size-3.5" aria-hidden="true" />}
                    size="xs"
                    onClick={() => openEditor(rule)}
                  />
                  <IconButton
                    label={`Delete ${rule.name}`}
                    icon={<Trash2 className="size-3.5" aria-hidden="true" />}
                    tone="danger"
                    size="xs"
                    disabled={deletingId === rule.id}
                    onClick={() => void handleDelete(rule)}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
