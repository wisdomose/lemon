// The devices a prototype can be shown in (Present and shared files): how much room each takes around
// the screen, in the window's pixels (the screen scales, the device's body doesn't), and its shape.
import type { Device } from "../doc/store.js";

export interface DeviceShape {
  /** Room around the screen: left/right, top, bottom. */
  side: number;
  top: number;
  bottom: number;
  /** Corner radius of the body and of the screen. */
  body: number;
  screen: number;
}

export const SHAPES: Record<Exclude<Device, "none">, DeviceShape> = {
  phone: { side: 12, top: 12, bottom: 12, body: 54, screen: 42 },
  tablet: { side: 18, top: 18, bottom: 18, body: 34, screen: 18 },
  // The lid's bezel; the base sits below it.
  laptop: { side: 14, top: 18, bottom: 32, body: 14, screen: 4 },
  // A window's bar above the page.
  browser: { side: 0, top: 36, bottom: 0, body: 10, screen: 0 },
};

export const DEVICE_LABELS: Record<Device, string> = { none: "No device", phone: "Phone", tablet: "Tablet", laptop: "Laptop", browser: "Browser window" };

/** The room a device takes (none: nothing), plus a margin so it doesn't touch the window's edges. */
export function deviceRoom(device: Device): { w: number; h: number } {
  if (device === "none") return { w: 0, h: 0 };
  const s = SHAPES[device];
  return { w: s.side * 2 + 48, h: s.top + s.bottom + 48 };
}
