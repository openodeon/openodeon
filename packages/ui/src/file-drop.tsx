import { useRef, useState, type ReactNode } from "react";
import { buttonVariants } from "./button.tsx";
import { cn } from "./cn.ts";

export interface FileDropProps {
  /** Called with the files dropped or picked. */
  onFiles: (files: File[]) => void;
  /** The `accept` of the file picker (`image/*,application/pdf`, `.csv,.ics`). */
  accept?: string;
  multiple?: boolean;
  disabled?: boolean;
  /** The text inside the zone: what to drop, and the picker's button label. */
  children: ReactNode;
  /** Label of the picker button, for screen readers and the visible button. */
  pickLabel: string;
  className?: string;
}

/**
 * A drop zone with a file picker button: drag files onto it, or press the button (it is a real
 * button, so the keyboard reaches it). The zone has no text of its own.
 */
export function FileDrop({
  onFiles,
  accept,
  multiple,
  disabled,
  children,
  pickLabel,
  className,
}: FileDropProps) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const take = (list: FileList | null) => {
    const files = [...(list ?? [])];
    if (files.length) onFiles(multiple ? files : files.slice(0, 1));
  };
  return (
    <div
      data-over={over || undefined}
      onDragOver={(e) => {
        if (disabled) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        if (!disabled) take(e.dataTransfer.files);
      }}
      className={cn(
        "flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-input bg-surface p-6 text-center text-sm text-muted-foreground transition-[background-color,border-color] duration-150 data-[over]:border-solid data-[over]:border-primary data-[over]:bg-muted",
        disabled && "opacity-60",
        className,
      )}
    >
      {children}
      <button
        type="button"
        disabled={disabled}
        onClick={() => input.current?.click()}
        className={buttonVariants({ variant: "outline" })}
      >
        {pickLabel}
      </button>
      <input
        ref={input}
        type="file"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        accept={accept}
        multiple={multiple}
        disabled={disabled}
        onChange={(e) => {
          take(e.target.files);
          e.target.value = "";
        }}
      />
    </div>
  );
}
