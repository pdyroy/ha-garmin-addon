"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Info } from "lucide-react";

interface InfoButtonProps {
  title: string;
  description: string;
}

export function InfoButton({ title, description }: InfoButtonProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!open) return;
    function handleClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    }
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") close();
    }
    document.addEventListener("mousedown", handleClick);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleClick);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open, close]);

  return (
    <div className="relative inline-block" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={`Info: ${title}`}
        aria-expanded={open}
        className="text-muted-foreground hover:text-foreground focus-visible:ring-ring ml-1 inline-flex size-6 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:ring-2 focus-visible:outline-none"
      >
        <Info className="size-3.5" aria-hidden />
      </button>
      {open && (
        // Phones: pinned to the viewport so it can never run off the edge of
        // a right-hand card. Larger screens: anchored under the button.
        <div
          role="note"
          className="bg-popover text-popover-foreground fixed inset-x-4 bottom-24 z-(--z-sheet) rounded-xl border p-4 shadow-xl sm:absolute sm:inset-x-auto sm:top-7 sm:bottom-auto sm:left-0 sm:w-80"
        >
          <p className="mb-1 text-sm font-medium">{title}</p>
          <p className="text-muted-foreground text-xs leading-relaxed">
            {description}
          </p>
        </div>
      )}
    </div>
  );
}

interface SectionHeaderProps {
  title: string;
  info: string;
  subtitle?: string;
  className?: string;
}

export function SectionHeader({
  title,
  info,
  subtitle,
  className,
}: SectionHeaderProps) {
  return (
    <div className={className}>
      <div className="flex items-center">
        <h2 className="text-sm font-medium">{title}</h2>
        <InfoButton title={title} description={info} />
      </div>
      {subtitle && (
        <p className="text-muted-foreground mt-0.5 text-xs">{subtitle}</p>
      )}
    </div>
  );
}
