import type { PacketContentMatches } from "@shared/contracts/models";
import type { LucideIcon } from "lucide-react";
import { Binary, BookOpen, Braces, Clapperboard, Type } from "lucide-react";
import { type KeyboardEvent as ReactKeyboardEvent, useRef } from "react";
import { cn } from "@/renderer/lib/ui/cn";
import { type DetailTab, resolveDetailTabNavigation } from "./packetDetailModel";

const TABS: { id: DetailTab; label: string; icon: LucideIcon }[] = [
  { id: "hex", label: "Hex", icon: Binary },
  { id: "json", label: "Json", icon: Braces },
  { id: "render", label: "Render", icon: Clapperboard },
  { id: "strings", label: "Strings", icon: Type },
  { id: "wiki", label: "Minecraft.Wiki", icon: BookOpen },
];

interface PacketDetailTabsProps {
  activeTab: DetailTab;
  onTabChange: (tab: DetailTab) => void;
  matchesForPacket: PacketContentMatches | null;
  showRender?: boolean;
}

/** Detail view tab strip with keyboard navigation and search-match count badges. */
export function PacketDetailTabs({
  activeTab,
  onTabChange,
  matchesForPacket,
  showRender = true,
}: PacketDetailTabsProps) {
  const tabRefs = useRef<Record<DetailTab, HTMLButtonElement | null>>({
    hex: null,
    json: null,
    render: null,
    strings: null,
    wiki: null,
  });
  const visibleTabs = showRender ? TABS : TABS.filter((tab) => tab.id !== "render");

  const handleTabKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    const nextIndex = resolveDetailTabNavigation(index, event.key, visibleTabs.length);
    if (nextIndex === null) return;
    event.preventDefault();
    const next = visibleTabs[nextIndex];
    if (!next) return;
    onTabChange(next.id);
    tabRefs.current[next.id]?.focus();
  };

  return (
    <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-line px-4 sm:px-5">
      <div role="tablist" aria-label="Packet detail views" className="flex items-center gap-1">
        {visibleTabs.map((tabEntry, index) => {
          const active = activeTab === tabEntry.id;
          const Icon = tabEntry.icon;
          const badgeCount =
            tabEntry.id === "wiki" || tabEntry.id === "render"
              ? 0
              : (matchesForPacket?.counts[tabEntry.id] ?? 0);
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
                "relative inline-flex h-9 shrink-0 items-center gap-1.5 px-2.5 text-label font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cheese/50",
                active ? "text-cream" : "text-cream-dim hover:text-cream",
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
                  className="ml-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded bg-cheese/20 px-1 font-mono text-micro font-medium leading-none tabular-nums text-cheese-soft"
                >
                  {badgeCount > 99 ? "99+" : badgeCount}
                </span>
              ) : null}
              {active ? (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-1.5 -bottom-px h-0.5 bg-cheese"
                />
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
