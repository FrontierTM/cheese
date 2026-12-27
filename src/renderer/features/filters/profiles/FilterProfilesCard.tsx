import type { FilterProfile } from "@shared/contracts/models";
import {
  type FilterProfileFieldErrors,
  MAX_PROFILE_DESCRIPTION,
  MAX_PROFILE_NAME,
} from "@shared/filters/filterProfiles";
import { Save } from "lucide-react";
import { type SyntheticEvent, useState } from "react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { Input } from "@/renderer/components/ui/forms/Input";
import { Modal } from "@/renderer/components/ui/overlays/Modal";
import { ModalHeader } from "@/renderer/components/ui/overlays/ModalHeader";
import { FieldError } from "@/renderer/features/filters/FiltersControls";
import { useAppStore } from "@/renderer/store/appStore";
import { FilterProfileRow } from "./FilterProfileRow";
import { firstProfileError, validateProfileDraft } from "./filterProfilesModel";

/**
 * Named filter profiles modal: save the current rules, hidden packet types,
 * and capture detail levels as a snapshot and switch between workflows.
 */
export function FilterProfilesModal({ onClose }: { onClose: () => void }) {
  const profiles = useAppStore((state) => state.profiles);
  const activeProfileId = useAppStore((state) => state.activeProfileId);
  const createFilterProfile = useAppStore((state) => state.createFilterProfile);
  const duplicateFilterProfile = useAppStore((state) => state.duplicateFilterProfile);
  const updateFilterProfile = useAppStore((state) => state.updateFilterProfile);
  const deleteFilterProfile = useAppStore((state) => state.deleteFilterProfile);
  const activateFilterProfile = useAppStore((state) => state.activateFilterProfile);
  const overwriteFilterProfile = useAppStore((state) => state.overwriteFilterProfile);
  const pushToast = useAppStore((state) => state.pushToast);

  const activeProfile = profiles.find((profile) => profile.id === activeProfileId) ?? null;

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [createErrors, setCreateErrors] = useState<FilterProfileFieldErrors>({});
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  const busy = creating || busyId !== null || savingEdit;

  const handleCreate = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (creating) return;
    const { input, errors } = validateProfileDraft(name, description, profiles);
    setCreateErrors(errors);
    if (errors.name || errors.description) return;
    setCreating(true);
    const result = await createFilterProfile(input);
    setCreating(false);
    if (!result.ok) {
      pushToast({
        kind: "error",
        title: "Couldn't save profile",
        description: result.error.message,
      });
      return;
    }
    setName("");
    setDescription("");
    setCreateErrors({});
    pushToast({
      kind: "success",
      title: "Profile saved",
      description: `“${result.data.profile.name}” is active and tracks live filter edits.`,
    });
  };

  const startEdit = (profile: FilterProfile) => {
    setEditingId(profile.id);
    setEditName(profile.name);
    setEditDescription(profile.description);
    setEditError(null);
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditError(null);
  };

  const handleSaveEdit = async (profile: FilterProfile) => {
    if (savingEdit) return;
    const { input, errors } = validateProfileDraft(editName, editDescription, profiles, profile.id);
    const message = firstProfileError(errors);
    if (message) {
      setEditError(message);
      return;
    }
    setSavingEdit(true);
    const result = await updateFilterProfile(profile.id, input);
    setSavingEdit(false);
    if (!result.ok) {
      setEditError(result.error.message);
      return;
    }
    setEditingId(null);
    setEditError(null);
    pushToast({ kind: "success", title: "Profile updated", description: result.data.profile.name });
  };

  const handleActivate = async (profile: FilterProfile) => {
    if (busy) return;
    setBusyId(profile.id);
    const result = await activateFilterProfile(profile.id);
    setBusyId(null);
    if (!result.ok) {
      pushToast({
        kind: "error",
        title: "Couldn't apply profile",
        description: result.error.message,
      });
      return;
    }
    pushToast({
      kind: "success",
      title: "Profile applied",
      description: `Rules, hidden types, and detail levels switched to “${profile.name}”.`,
    });
  };

  const handleOverwrite = async (profile: FilterProfile) => {
    if (busy) return;
    setBusyId(profile.id);
    const result = await overwriteFilterProfile(profile.id);
    setBusyId(null);
    if (!result.ok) {
      pushToast({
        kind: "error",
        title: "Couldn't update profile",
        description: result.error.message,
      });
      return;
    }
    pushToast({
      kind: "success",
      title: "Profile updated from current",
      description: result.data.profile.name,
    });
  };

  const handleDuplicate = async (profile: FilterProfile) => {
    if (busy) return;
    setBusyId(profile.id);
    const result = await duplicateFilterProfile(profile.id);
    setBusyId(null);
    if (!result.ok) {
      pushToast({
        kind: "error",
        title: "Couldn't duplicate profile",
        description: result.error.message,
      });
      return;
    }
    pushToast({
      kind: "success",
      title: "Profile duplicated",
      description: result.data.profile.name,
    });
  };

  const handleDelete = async (profile: FilterProfile) => {
    if (busy) return;
    setBusyId(profile.id);
    const result = await deleteFilterProfile(profile.id);
    setBusyId(null);
    if (!result.ok) {
      pushToast({
        kind: "error",
        title: "Couldn't delete profile",
        description: result.error.message,
      });
      return;
    }
    if (editingId === profile.id) cancelEdit();
    pushToast({ kind: "success", title: "Profile deleted", description: profile.name });
  };

  const nameError = createErrors.name;
  const descriptionError = createErrors.description;

  return (
    <Modal
      open
      onClose={onClose}
      labelledBy="filter-profiles-title"
      describedBy="filter-profiles-description"
      className="max-w-[760px]"
    >
      <ModalHeader
        eyebrow="Filters"
        title={
          <span className="flex flex-wrap items-center gap-2">
            Filter profiles
            <span className="inline-flex h-6 items-center rounded-full border border-cheese/25 bg-cheese/[0.08] px-2 font-mono text-[10.5px] tabular-nums text-cheese-soft">
              {activeProfile ? `Active · ${activeProfile.name}` : "Working set"}
            </span>
          </span>
        }
        titleId="filter-profiles-title"
        description="Named snapshots of saved rules, hidden packet types, and capture detail levels. Live edits update the active profile automatically; filters.json is hot-reloaded when edited externally."
        descriptionId="filter-profiles-description"
        closeLabel="Close filter profiles"
        onClose={onClose}
      />

      <div className="flex max-h-[min(68vh,620px)] flex-col gap-3 overflow-y-auto px-5 pb-5 sm:px-6 sm:pb-6">
        <form
          onSubmit={(event) => void handleCreate(event)}
          noValidate
          aria-label="Save current configuration as a profile"
          className="flex flex-col gap-2 rounded-lg border border-line/70 bg-surface-2/35 p-3"
        >
          <div className="flex flex-col gap-2 lg:flex-row lg:items-start">
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <Input
                type="text"
                value={name}
                onValueChange={(value) => {
                  setName(value);
                  if (nameError) setCreateErrors((prev) => ({ ...prev, name: undefined }));
                }}
                maxLength={MAX_PROFILE_NAME}
                placeholder="Profile name (e.g. PvP triage)"
                aria-label="New profile name"
                aria-invalid={nameError ? true : undefined}
                aria-describedby={nameError ? "profile-name-error" : undefined}
                autoComplete="off"
                spellCheck={false}
                disabled={creating}
                className="h-9 px-2.5 text-[12.5px]"
              />
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <Input
                type="text"
                value={description}
                onValueChange={(value) => {
                  setDescription(value);
                  if (descriptionError) {
                    setCreateErrors((prev) => ({ ...prev, description: undefined }));
                  }
                }}
                maxLength={MAX_PROFILE_DESCRIPTION}
                placeholder="Description (optional)"
                aria-label="New profile description"
                aria-invalid={descriptionError ? true : undefined}
                aria-describedby={descriptionError ? "profile-description-error" : undefined}
                autoComplete="off"
                spellCheck={false}
                disabled={creating}
                className="h-9 px-2.5 text-[12.5px]"
              />
            </div>
            <Button
              type="submit"
              variant="outline"
              size="sm"
              loading={creating}
              icon={<Save className="size-3.5" aria-hidden="true" />}
              className="h-9 shrink-0"
              title="Capture the current rules, hidden types, and detail levels as a new active profile"
            >
              {creating ? "Saving…" : "Save current as profile"}
            </Button>
          </div>
          {nameError ? <FieldError id="profile-name-error" message={nameError} /> : null}
          {descriptionError ? (
            <FieldError id="profile-description-error" message={descriptionError} />
          ) : null}
        </form>

        {profiles.length === 0 ? (
          <p className="rounded-lg border border-dashed border-line/80 px-4 py-6 text-center text-[11.5px] leading-relaxed text-cream-faint">
            No saved profiles yet. Name the current rules, hidden types, and detail levels to keep
            separate workflows ready to switch between.
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-line/70 overflow-hidden rounded-lg border border-line/80 bg-surface-2/30">
            {profiles.map((profile) => (
              <FilterProfileRow
                key={profile.id}
                profile={profile}
                active={profile.id === activeProfileId}
                busy={busy}
                rowBusy={busyId === profile.id}
                editing={editingId === profile.id}
                savingEdit={savingEdit}
                editName={editName}
                editDescription={editDescription}
                editError={editError}
                onStartEdit={() => startEdit(profile)}
                onCancelEdit={cancelEdit}
                onEditNameChange={(value) => {
                  setEditName(value);
                  if (editError) setEditError(null);
                }}
                onEditDescriptionChange={(value) => {
                  setEditDescription(value);
                  if (editError) setEditError(null);
                }}
                onSaveEdit={() => void handleSaveEdit(profile)}
                onActivate={() => void handleActivate(profile)}
                onOverwrite={() => void handleOverwrite(profile)}
                onDuplicate={() => void handleDuplicate(profile)}
                onDelete={() => void handleDelete(profile)}
              />
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}
