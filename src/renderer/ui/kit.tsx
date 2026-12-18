// Shared UI pieces, styled from the design tokens (theme.css).
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { Tooltip as T } from "radix-ui";
import type { LucideIcon } from "lucide-react";

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

/** A floating panel on the canvas. */
export function Island({ className, children, ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cx("island pointer-events-auto", className)} {...rest}>
      {children}
    </div>
  );
}

/** Icon size and stroke used across the chrome (Lucide). */
export const ICON = { size: 16, strokeWidth: 1.5 } as const;

/** An ink tooltip (inverted: light in dark mode) with an optional key hint. A label with line breaks shows as several lines. */
export function Tip({
  label,
  keys,
  side = "bottom",
  hoverOnly,
  children,
}: {
  label: string;
  keys?: string;
  side?: "top" | "bottom" | "left" | "right";
  /** Shown on hover but not when the button gets keyboard focus (the chat box's footer, as in Pen). */
  hoverOnly?: boolean;
  children: ReactNode;
}) {
  return (
    // Not hoverable (as Pen's): it goes as soon as the pointer leaves its button.
    <T.Root delayDuration={400} disableHoverableContent>
      <T.Trigger asChild onFocus={hoverOnly ? (e) => e.preventDefault() : undefined}>
        {children}
      </T.Trigger>
      <T.Portal>
        <T.Content
          side={side}
          sideOffset={4}
          className="z-50 flex min-h-[24px] items-center gap-2 rounded-[6px] bg-ink px-2 py-[4px] text-[11.5px] leading-4 whitespace-pre-line text-canvas shadow-md data-[state=closed]:animate-[tip-out_100ms_ease-in_forwards] data-[state=delayed-open]:animate-[tip-in_150ms_ease-out] data-[state=instant-open]:animate-[tip-in_150ms_ease-out]"
        >
          {label}
          {keys && <span className="font-mono text-[10.5px] opacity-60">{keys}</span>}
        </T.Content>
      </T.Portal>
    </T.Root>
  );
}

export const TipProvider = T.Provider;

/** Small buttons: hover colours ease in over ~150ms; keyboard focus shows the select colour's ring. */
export const FOOTER_BUTTON =
  "outline-none transition-[background-color,color,opacity] duration-150 ease-[var(--ease-ui)] focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-select";

type IconButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: LucideIcon;
  active?: boolean;
  round?: boolean;
  size?: number;
};

/** A square (or round) icon-only button. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { icon: Icon, active, round, size = 28, className, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type="button"
      className={cx(
        "inline-flex shrink-0 items-center justify-center transition-colors duration-150 ease-[var(--ease-ui)]",
        "outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-select",
        round ? "rounded-full" : "rounded-[6px]",
        active ? "bg-island3 text-foreground" : "hover:bg-hover",
        className ?? (active ? "" : "text-ink2 hover:text-foreground"),
      )}
      style={{ width: size, height: size }}
      {...rest}
    >
      <Icon {...ICON} />
    </button>
  );
});

export function Divider({ className }: { className?: string }) {
  return <span className={cx("inline-block h-[16px] w-px shrink-0 bg-hairline", className)} />;
}

/** The main action: white in dark mode, black in light (the accent stays for selection and focus). */
export const BUTTON_PRIMARY =
  "flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-[6px] bg-primary px-3.5 text-[12.5px] font-semibold text-primary-foreground outline-none transition-colors duration-150 hover:bg-primary-hover active:bg-primary-press focus-visible:ring-2 focus-visible:ring-select focus-visible:ring-offset-1 focus-visible:ring-offset-island disabled:cursor-default disabled:opacity-40";
/** A quiet action beside the main one. */
export const BUTTON_GHOST =
  "flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-[6px] border border-hairline bg-island2 px-3.5 text-[12.5px] font-semibold text-foreground outline-none transition-colors duration-150 hover:bg-hover focus-visible:ring-1 focus-visible:ring-select disabled:cursor-default disabled:opacity-40";
/** An action that removes something for good. */
export const BUTTON_DANGER =
  "flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-[6px] bg-danger px-3.5 text-[12.5px] font-semibold text-white outline-none transition-opacity duration-150 hover:opacity-90 focus-visible:ring-2 focus-visible:ring-select focus-visible:ring-offset-1 focus-visible:ring-offset-island disabled:cursor-default disabled:opacity-40";
/** A one-line text field. */
export const TEXT_INPUT =
  "h-8 w-full rounded-[6px] border border-hairline bg-island2 px-2.5 text-[13px] text-foreground outline-none placeholder:text-ink3 focus:border-select";
/** A dialog's dimmed backdrop and its panel (centred; give it a width). */
export const DIALOG_OVERLAY = "fixed inset-0 z-40 bg-black/45";
export const DIALOG_PANEL = "fixed top-1/2 left-1/2 z-50 -translate-x-1/2 -translate-y-1/2 rounded-[12px] bg-island p-5 text-foreground shadow-island outline-none";
