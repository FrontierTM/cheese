import type { AccountMode } from "@shared/contracts/models";
import { useEffect, useState } from "react";
import { avatarUrl } from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";

type AvatarStatus = "loading" | "loaded" | "error";

const AVATAR_TIMEOUT_MS = 8000;

export interface AccountAvatarProps {
  mode: AccountMode;
  username: string;
  uuid?: string;
  size?: number;
  className?: string;
}

/**
 * mc-heads avatar: the monogram is always the base layer, and the remote face
 * fades in over it once loaded. Failed or slow requests keep the monogram
 * instead of blocking the row on a spinner.
 */
export function AccountAvatar({ mode, username, uuid, size = 40, className }: AccountAvatarProps) {
  const url = avatarUrl(mode, username, uuid, size);
  const [status, setStatus] = useState<AvatarStatus>("loading");

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset loading state when the avatar source changes
  useEffect(() => {
    setStatus("loading");
    const timer = window.setTimeout(() => {
      setStatus((current) => (current === "loading" ? "error" : current));
    }, AVATAR_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [url]);

  return (
    <span
      role="img"
      aria-label={`${username} avatar`}
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-md border border-line bg-surface-2 text-cream-dim",
        className,
      )}
      style={{ width: size, height: size }}
    >
      <span
        aria-hidden="true"
        className="font-semibold leading-none"
        style={{ fontSize: Math.round(size * 0.42) }}
      >
        {username.trim().charAt(0).toUpperCase() || "?"}
      </span>
      {status !== "error" ? (
        <img
          src={url}
          alt=""
          draggable={false}
          onLoad={() => setStatus("loaded")}
          onError={() => setStatus("error")}
          className={cn(
            "absolute inset-0 h-full w-full object-cover transition-opacity duration-200",
            status === "loaded" ? "opacity-100" : "opacity-0",
          )}
          style={{ imageRendering: "pixelated" }}
        />
      ) : null}
    </span>
  );
}
