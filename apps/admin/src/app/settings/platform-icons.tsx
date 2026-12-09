/** A platform's mark: its name in a small chip, the same on every app screen. */
import { cn } from "@openodeon/ui";
import { useT } from "../../i18n/i18n.tsx";
import { AS } from "./shared.tsx";

export function PlatformMark({
  platform,
  className,
}: {
  platform: "ios" | "android";
  className?: string;
}) {
  const t = useT();
  return (
    <span
      className={cn(
        "inline-flex h-5 items-center rounded border px-1.5 text-[11px] font-semibold tracking-wide whitespace-nowrap",
        platform === "ios"
          ? "border-border bg-muted text-foreground"
          : "border-success/30 bg-success-soft text-success",
        className,
      )}
    >
      {t(platform === "ios" ? AS.ios : AS.android)}
    </span>
  );
}
