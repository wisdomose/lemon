// The tab's own commands, from the menu bar (main process) and from the Lemon ⌄ menu (in the page): both
// go to the one handler the page sets up, so a command does the same thing whichever menu ran it.
import type { WindowCommand } from "../../main/menu.js";
import { bridge } from "../bridge.js";

/** The menu bar's commands, and the few the Lemon ⌄ menu adds (they have keys but no native item). */
export type PageCommand = WindowCommand | "duplicate" | "shortcuts" | "zoom-in" | "zoom-out" | "zoom-fit" | "zoom-selection" | "zoom-design" | "zoom-50" | "zoom-100" | "zoom-200";

let handler: ((command: PageCommand) => void) | undefined;

/** Sets the page's handler, for both menus. */
export function onPageCommand(fn: (command: PageCommand) => void): void {
  handler = fn;
  bridge.onMenuCommand(fn);
}

/** Runs a command as the menu bar would. */
export function pageCommand(command: PageCommand): void {
  handler?.(command);
}

/** macOS shows ⌘ ⇧ ⌥ glyphs; Windows and Linux spell Ctrl, Shift and Alt. */
export const MAC = bridge.platform === "darwin";

/**
 * A shortcut written once ("Mod+Shift+S") as this computer shows it: "⇧⌘S" on macOS, "Ctrl+Shift+S"
 * elsewhere.
 */
export function keys(spec: string): string {
  const parts = spec.split("+");
  if (!MAC) return parts.map((p) => (p === "Mod" ? "Ctrl" : p)).join("+");
  const order = ["Ctrl", "Alt", "Shift", "Mod"];
  const glyph: Record<string, string> = { Ctrl: "⌃", Alt: "⌥", Shift: "⇧", Mod: "⌘" };
  const mods = parts.filter((p) => order.includes(p)).sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return mods.map((m) => glyph[m]).join("") + parts.filter((p) => !order.includes(p)).join("");
}
