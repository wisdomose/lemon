// The design systems' .pen files that come with Lemon (made by scripts/design-systems.ts), by id. No
// Electron, so the headless CLI starts files from them too.
const FILES = import.meta.glob<string>("./design-systems/*.pen", { eager: true, query: "?raw", import: "default" });

/** The text of design system `id`'s file, or undefined if there is none. */
export const designSystemText = (id: string): string | undefined => FILES[`./design-systems/${id}.pen`];
