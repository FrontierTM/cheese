import type { Account } from "@shared/contracts/models";
import { Check, Plus, Trash2 } from "lucide-react";
import { type KeyboardEvent, useState } from "react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { IconButton } from "@/renderer/components/ui/actions/IconButton";
import { ModeBadge } from "@/renderer/components/ui/feedback/Badges";
import { Spinner } from "@/renderer/components/ui/feedback/Spinner";
import { AccountAvatar } from "@/renderer/components/ui/identity/AccountAvatar";
import { Card, CardHeader } from "@/renderer/components/ui/layout/Card";
import { accountDisplayName } from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";
import { useAppStore } from "@/renderer/store/appStore";

export function AccountsCard() {
  const accounts = useAppStore((state) => state.accounts);
  const selectedAccountId = useAppStore((state) => state.settings.selectedAccountId);
  const listening = useAppStore((state) => state.proxy.status === "listening");
  const selectAccount = useAppStore((state) => state.selectAccount);
  const deleteAccount = useAppStore((state) => state.deleteAccount);
  const setAddAccountOpen = useAppStore((state) => state.setAddAccountOpen);

  const [deletingId, setDeletingId] = useState<string | null>(null);
  const hasActiveSelection = accounts.some((account) => account.id === selectedAccountId);

  const handleDelete = async (id: string) => {
    if (listening || deletingId !== null) return;
    setDeletingId(id);
    await deleteAccount(id);
    setDeletingId(null);
  };

  const handleOptionKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    if (accounts.length === 0) return;
    event.preventDefault();
    const step = event.key === "ArrowDown" ? 1 : -1;
    const next = accounts[(index + step + accounts.length) % accounts.length];
    if (!next) return;
    selectAccount(next.id);
    window.requestAnimationFrame(() => {
      document.getElementById(`account-option-${next.id}`)?.focus();
    });
  };

  return (
    <Card className="flex flex-col">
      <CardHeader
        title="Accounts"
        description="The identity Cheese presents to the target server."
        trailing={
          <span
            role="status"
            className="font-mono text-caption tabular-nums text-cream-faint"
            aria-label={`${accounts.length} ${accounts.length === 1 ? "account" : "accounts"}`}
          >
            {accounts.length}
          </span>
        }
      />

      <div className="flex-1 px-4 pb-4">
        {accounts.length === 0 ? (
          <div role="status" className="rounded-md border border-line px-4 py-5 text-center">
            <p className="text-body font-medium text-cream">No accounts yet</p>
            <p className="mx-auto mt-1 max-w-[280px] font-minecraft text-body leading-relaxed text-cream-dim">
              Add an offline username or sign in with Microsoft to choose how servers see you.
            </p>
          </div>
        ) : (
          <div
            role="radiogroup"
            aria-label="Accounts"
            className="max-h-[min(300px,36vh)] divide-y divide-line overflow-y-auto rounded-md border border-line"
          >
            {accounts.map((account, index) => (
              <AccountRow
                key={account.id}
                account={account}
                tabIndex={
                  account.id === selectedAccountId || (!hasActiveSelection && index === 0) ? 0 : -1
                }
                selected={account.id === selectedAccountId}
                listening={listening}
                deleting={deletingId === account.id}
                deleteDisabled={listening || deletingId !== null}
                onSelect={() => selectAccount(account.id)}
                onDelete={() => void handleDelete(account.id)}
                onKeyDown={(event) => handleOptionKeyDown(event, index)}
              />
            ))}
          </div>
        )}
      </div>

      <div className="border-t border-line px-4 py-3">
        <Button
          variant="outline"
          size="sm"
          icon={<Plus className="size-3.5" aria-hidden="true" />}
          onClick={() => setAddAccountOpen(true)}
          className="h-9 w-full"
        >
          Add account
        </Button>
      </div>
    </Card>
  );
}

function AccountRow({
  account,
  tabIndex,
  selected,
  listening,
  deleting,
  deleteDisabled,
  onSelect,
  onDelete,
  onKeyDown,
}: {
  account: Account;
  tabIndex: number;
  selected: boolean;
  listening: boolean;
  deleting: boolean;
  deleteDisabled: boolean;
  onSelect: () => void;
  onDelete: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
}) {
  const displayName = accountDisplayName(account);
  const trashTitle = listening
    ? "Disconnect before removing an account."
    : deleting
      ? "Removing account…"
      : `Remove ${displayName}`;

  return (
    <div
      className={cn(
        "group relative flex items-center gap-1.5 pr-1.5 transition-colors",
        selected ? "bg-surface-2" : "hover:bg-white/[0.04]",
      )}
    >
      {selected ? (
        <span
          aria-hidden="true"
          className="absolute inset-y-2 left-0 w-0.5 rounded-r-full bg-cheese"
        />
      ) : null}

      <button
        type="button"
        id={`account-option-${account.id}`}
        role="radio"
        aria-checked={selected}
        tabIndex={tabIndex}
        onClick={onSelect}
        onKeyDown={onKeyDown}
        className="flex min-w-0 flex-1 items-center gap-2.5 py-2 pl-3 pr-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cheese/50"
      >
        <AccountAvatar
          mode={account.mode}
          username={account.username}
          uuid={account.uuid}
          size={36}
          className={cn(selected && "border-cheese/50")}
        />
        <span className="min-w-0 flex-1">
          <span
            className={cn(
              "block truncate text-body font-medium leading-tight",
              selected ? "text-cream" : "text-cream",
            )}
            title={displayName}
          >
            {displayName}
          </span>
          <span className="mt-1 flex items-center gap-2">
            <ModeBadge mode={account.mode} />
            {selected ? (
              <span className="inline-flex items-center gap-1 text-caption font-medium text-cheese-soft">
                <Check className="size-3" aria-hidden="true" />
                Selected
              </span>
            ) : null}
          </span>
        </span>
      </button>

      <span className="inline-flex shrink-0" title={trashTitle}>
        <IconButton
          label={`Remove ${displayName}`}
          icon={
            deleting ? (
              <Spinner className="size-3.5" />
            ) : (
              <Trash2 className="size-4" aria-hidden="true" />
            )
          }
          onClick={onDelete}
          disabled={deleteDisabled}
          tone="danger"
          size="md"
          className="opacity-60 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
        />
      </span>
    </div>
  );
}
