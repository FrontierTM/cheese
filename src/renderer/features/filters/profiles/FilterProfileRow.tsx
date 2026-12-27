import type { FilterProfile } from "@shared/contracts/models";
import { MAX_PROFILE_DESCRIPTION, MAX_PROFILE_NAME } from "@shared/filters/filterProfiles";
import { Check, CircleAlert, Copy, Pencil, Play, RefreshCw, Trash2, X } from "lucide-react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { IconButton } from "@/renderer/components/ui/actions/IconButton";
import { Input } from "@/renderer/components/ui/forms/Input";
import { cn } from "@/renderer/lib/ui/cn";
import { formatProfileCounts } from "./filterProfilesModel";

interface FilterProfileRowProps {
  profile: FilterProfile;
  active: boolean;
  busy: boolean;
  rowBusy: boolean;
  editing: boolean;
  savingEdit: boolean;
  editName: string;
  editDescription: string;
  editError: string | null;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onEditNameChange: (value: string) => void;
  onEditDescriptionChange: (value: string) => void;
  onSaveEdit: () => void;
  onActivate: () => void;
  onOverwrite: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

/** One saved profile: summary + actions, or its inline rename/description form. */
export function FilterProfileRow({
  profile,
  active,
  busy,
  rowBusy,
  editing,
  savingEdit,
  editName,
  editDescription,
  editError,
  onStartEdit,
  onCancelEdit,
  onEditNameChange,
  onEditDescriptionChange,
  onSaveEdit,
  onActivate,
  onOverwrite,
  onDuplicate,
  onDelete,
}: FilterProfileRowProps) {
  return (
    <li className={cn("min-w-0 px-3 py-2.5 transition-colors", active && "bg-cheese/[0.045]")}>
      {editing ? (
        <div className="flex flex-col gap-2">
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              type="text"
              value={editName}
              onValueChange={onEditNameChange}
              maxLength={MAX_PROFILE_NAME}
              aria-label={`Rename profile ${profile.name}`}
              autoComplete="off"
              spellCheck={false}
              disabled={savingEdit}
              className="h-8 px-2 text-[12px]"
            />
            <Input
              type="text"
              value={editDescription}
              onValueChange={onEditDescriptionChange}
              maxLength={MAX_PROFILE_DESCRIPTION}
              aria-label={`Description for profile ${profile.name}`}
              placeholder="Description (optional)"
              autoComplete="off"
              spellCheck={false}
              disabled={savingEdit}
              className="h-8 px-2 text-[12px]"
            />
          </div>
          {editError ? (
            <p
              role="alert"
              className="flex items-start gap-1.5 text-[11.5px] leading-snug text-rose-300"
            >
              <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-words">{editError}</span>
            </p>
          ) : null}
          <div className="flex items-center gap-1.5">
            <Button
              variant="primary"
              size="xs"
              loading={savingEdit}
              icon={<Check className="size-3" aria-hidden="true" />}
              onClick={onSaveEdit}
            >
              Save
            </Button>
            <Button
              variant="ghost"
              size="xs"
              icon={<X className="size-3" aria-hidden="true" />}
              disabled={savingEdit}
              onClick={onCancelEdit}
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
          <div className="min-w-0 flex-1 basis-[220px]">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h4 className="min-w-0 break-words text-[12.5px] font-medium text-cream">
                {profile.name}
              </h4>
              {active ? (
                <span className="inline-flex items-center gap-1 rounded-[4px] border border-cheese/30 bg-cheese/10 px-1.5 py-[2px] text-[9.5px] font-medium leading-none text-cheese-soft">
                  <Check className="size-2.5" aria-hidden="true" />
                  Active · synced
                </span>
              ) : null}
            </div>
            {profile.description ? (
              <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-cream-faint">
                {profile.description}
              </p>
            ) : null}
            <p className="mt-1 font-mono text-[10.5px] tabular-nums text-cream-faint">
              {formatProfileCounts(profile)}
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
            {!active ? (
              <Button
                variant="outline"
                size="xs"
                loading={rowBusy}
                disabled={busy}
                icon={<Play className="size-3" aria-hidden="true" />}
                onClick={onActivate}
                aria-label={`Apply profile ${profile.name}`}
                title="Apply this profile's rules, hidden types, and detail levels"
              >
                Apply
              </Button>
            ) : null}
            {!active ? (
              <IconButton
                label={`Overwrite profile ${profile.name} from current`}
                title="Replace this profile's snapshot with the current working configuration"
                icon={<RefreshCw className="size-3.5" aria-hidden="true" />}
                disabled={busy}
                onClick={onOverwrite}
              />
            ) : null}
            <IconButton
              label={`Edit profile ${profile.name}`}
              title="Rename or edit description"
              icon={<Pencil className="size-3.5" aria-hidden="true" />}
              disabled={busy}
              onClick={onStartEdit}
            />
            <IconButton
              label={`Duplicate profile ${profile.name}`}
              title="Duplicate profile"
              icon={<Copy className="size-3.5" aria-hidden="true" />}
              disabled={busy}
              onClick={onDuplicate}
            />
            <IconButton
              label={`Delete profile ${profile.name}`}
              title="Delete profile"
              icon={<Trash2 className="size-3.5" aria-hidden="true" />}
              tone="danger"
              disabled={busy}
              onClick={onDelete}
            />
          </div>
        </div>
      )}
    </li>
  );
}
