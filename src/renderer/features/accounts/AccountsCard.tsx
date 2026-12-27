import type { Account } from "@shared/contracts/models";
import { Check, Plus, Trash2, UserRound, UsersRound } from "lucide-react";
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
        icon={UsersRound}
        tone="accent"
        title="Accounts"
        trailing={
          <span
            role="status"
            className="rounded-full border border-line bg-surface-2 px-2 py-0.5 font-mono text-[10.5px] leading-none text-cream-dim"
            aria-label={`${accounts.length} ${accounts.length === 1 ? "account" : "accounts"}`}
          >
            {accounts.length}
          </span>
        }
        description="The identity Cheese presents to the target server."
      />

      <div className="flex-1 px-5 pb-4">
        {accounts.length === 0 ? (
          <div
            role="status"
            className="flex flex-col items-center rounded-xl border border-dashed border-line-strong/70 bg-surface-2/25 px-4 py-4 text-center"
          >
            <span
              className="inline-flex size-9 items-center justify-center rounded-xl border border-line bg-surface-2 text-cream-faint"
              aria-hidden="true"
            >
              <UserRound className="size-4" />
            </span>
            <p className="mt-2 text-[12.5px] font-medium text-cream">No accounts yet.</p>
            <p className="mt-1 max-w-[270px] text-[11.5px] leading-relaxed text-cream-dim">
              Add an offline username or sign in with Microsoft to choose how servers see you.
            </p>
          </div>
        ) : (
          <div
            role="radiogroup"
            aria-label="Accounts"
            className="-mr-1 max-h-[min(300px,36vh)] space-y-1.5 overflow-y-auto pr-1"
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

      <div className="border-t border-line/70 px-5 pb-4 pt-3">
        <Button
          variant="outline"
          size="sm"
          icon={<Plus className="size-3.5" aria-hidden="true" />}
          onClick={() => setAddAccountOpen(true)}
          className="h-9 w-full border-dashed bg-transparent text-[12.5px] hover:bg-white/[0.03]"
        >
          Add New Account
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
        "group relative flex items-center gap-1.5 rounded-xl border pr-1.5 transition-colors",
        selected
          ? "border-cheese/40 bg-surface-3/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]"
          : "border-line/80 bg-surface-2/40 hover:border-line-strong hover:bg-surface-2/70",
      )}
    >
      {selected ? (
        <span
          aria-hidden="true"
          className="absolute inset-y-2.5 left-0 w-[3px] rounded-r-full bg-cheese"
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
        className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl py-1.5 pl-3 pr-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-cheese/55"
      >
        <AccountAvatar
          mode={account.mode}
          username={account.username}
          uuid={account.uuid}
          size={36}
          className={cn(selected && "border-cheese/35")}
        />
        <span className="min-w-0 flex-1">
          <span
            className={cn(
              "block truncate text-[13px] font-medium leading-tight",
              selected ? "text-cream" : "text-cream/90",
            )}
            title={displayName}
          >
            {displayName}
          </span>
          <span className="mt-1 flex items-center gap-2">
            <ModeBadge mode={account.mode} />
            {selected ? (
              <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-cheese-soft">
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
