import { ArrowUpToLine } from "lucide-react";
import { cn } from "@/renderer/lib/ui/cn";
import { useAppStore } from "@/renderer/store/appStore";

/** List footer control: jumps to the newest packet and toggles follow-tail. */
export function FollowTailButton({ onJumpToTop }: { onJumpToTop: () => void }) {
  const followTail = useAppStore((state) => state.followTail);
  const setFollowTail = useAppStore((state) => state.setFollowTail);

  const handleClick = () => {
    setFollowTail(true);
    onJumpToTop();
  };

  return (
    <button
      type="button"
      aria-pressed={followTail}
      aria-label="Follow tail and jump to top"
      title={
        followTail
          ? "Following tail — the newest packets stay at the top. Scroll down to pause."
          : "Jump to the newest packet at the top and follow new packets."
      }
      onClick={handleClick}
      className={cn(
        "inline-flex h-7 items-center gap-1.5 rounded-lg border px-2 text-[11.5px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-cheese/50",
        followTail
          ? "border-cheese/35 bg-cheese/[0.08] text-cheese-soft hover:border-cheese/50 hover:bg-cheese/[0.12]"
          : "border-line/80 bg-surface-2/60 text-cream-dim hover:border-line-strong hover:text-cream",
      )}
    >
      <ArrowUpToLine className="size-3.5" aria-hidden="true" />
      Follow tail
    </button>
  );
}
