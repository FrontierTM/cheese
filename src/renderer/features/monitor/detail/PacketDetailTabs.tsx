import type { PacketContentMatches } from "@shared/contracts/models";
import type { LucideIcon } from "lucide-react";
import { Binary, BookOpen, Braces, Type } from "lucide-react";
import { type KeyboardEvent as ReactKeyboardEvent, useRef } from "react";
import { cn } from "@/renderer/lib/ui/cn";
import { resolveDetailTabNavigation } from "./packetDetailModel";

export type DetailTab = "hex" | "json" | "strings" | "wiki";

const TABS: { id: DetailTab; label: string; icon: LucideIcon }[] = [
  { id: "hex", label: "Hex", icon: Binary },
  { id: "json", label: "Json", icon: Braces },
  { id: "strings", label: "Strings", icon: Type },
  { id: "wiki", label: "Minecraft.Wiki", icon: BookOpen },
];

const TAB_EYEBROW: Record<DetailTab, string> = {
  hex: "Offset · Hex · ASCII",
  json: "Parsed JSON",
  strings: "Printable strings",
  wiki: "Embedded reference",
};

interface PacketDetailTabsProps {
  activeTab: DetailTab;
  onTabChange: (tab: DetailTab) => void;
  matchesForPacket: PacketContentMatches | null;
}

/** Detail view tab strip with keyboard navigation and search-match count badges. */
export function PacketDetailTabs({
  activeTab,
  onTabChange,
  matchesForPacket,
}: PacketDetailTabsProps) {
  const tabRefs = useRef<Record<DetailTab, HTMLButtonElement | null>>({
    hex: null,
    json: null,
    strings: null,
    wiki: null,
  });

  const handleTabKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    const nextIndex = resolveDetailTabNavigation(index, event.key, TABS.length);
    if (nextIndex === null) return;
    event.preventDefault();
    const next = TABS[nextIndex];
    if (!next) return;
    onTabChange(next.id);
    tabRefs.current[next.id]?.focus();
  };

  return (
    <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line/70 px-4 py-2.5 sm:px-5">
      <div
        role="tablist"
        aria-label="Packet detail views"
        className="inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-lg border border-line/80 bg-ink/40 p-0.5"
      >
        {TABS.map((tabEntry, index) => {
          const active = activeTab === tabEntry.id;
          const Icon = tabEntry.icon;
          const badgeCount =
            tabEntry.id === "wiki" ? 0 : (matchesForPacket?.counts[tabEntry.id] ?? 0);
          return (
            <button
              key={tabEntry.id}
              ref={(element) => {
                tabRefs.current[tabEntry.id] = element;
              }}
              type="button"
              role="tab"
              id={`detail-tab-${tabEntry.id}`}
              aria-selected={active}
              aria-controls={`detail-panel-${tabEntry.id}`}
              tabIndex={active ? 0 : -1}
              onClick={() => onTabChange(tabEntry.id)}
              onKeyDown={(event) => handleTabKeyDown(event, index)}
              className={cn(
                "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-cheese/50",
                active
                  ? "bg-surface-4 text-cream shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
                  : "text-cream-dim hover:bg-white/[0.04] hover:text-cream",
              )}
            >
              <Icon
                className={cn("size-3.5", active ? "text-cheese-soft" : "text-cream-faint")}
                aria-hidden="true"
              />
              {tabEntry.label}
              {badgeCount > 0 ? (
                <span
                  title={`${badgeCount} search ${badgeCount === 1 ? "match" : "matches"} in ${tabEntry.label}`}
                  className="ml-0.5 inline-flex h-[16px] min-w-[16px] items-center justify-center rounded-full bg-cheese/20 px-1 font-mono text-[9.5px] font-medium leading-none tabular-nums text-cheese-soft"
                >
                  {badgeCount > 99 ? "99+" : badgeCount}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      <span className="hidden shrink-0 font-mono text-[10px] uppercase tracking-[0.16em] text-cream-faint lg:inline">
        {TAB_EYEBROW[activeTab]}
      </span>
    </div>
  );
}
