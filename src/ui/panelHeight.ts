/** Where the height of the oscilloscope panel is remembered: a per-user preference. */
export const SCOPE_HEIGHT_KEY = "open-circuit.scope.height";

/** The least height of the panel in pixels: the header and a few lines. */
export const MIN_PANEL_HEIGHT = 104;
/** The most the panel may take of the window, so the canvas always keeps room. */
export const MAX_PANEL_FRACTION = 0.6;
/** One arrow key press moves the edge by this many pixels. */
export const PANEL_KEY_STEP = 16;

/** The largest height the window allows. */
export function maxPanelHeight(windowHeight: number): number {
  return Math.max(
    MIN_PANEL_HEIGHT,
    Math.floor(windowHeight * MAX_PANEL_FRACTION),
  );
}

/** A height held between the least and the most; a value that is not a number is the least. */
export function clampPanelHeight(height: number, windowHeight: number): number {
  if (!Number.isFinite(height)) return MIN_PANEL_HEIGHT;
  return Math.round(
    Math.min(Math.max(height, MIN_PANEL_HEIGHT), maxPanelHeight(windowHeight)),
  );
}

/** The stored height, or null when none was stored or it cannot be read. */
export function readPanelHeight(
  storage: Pick<Storage, "getItem"> | null,
): number | null {
  try {
    const stored = storage?.getItem(SCOPE_HEIGHT_KEY);
    if (stored === null || stored === undefined) return null;
    const value = Number(stored);
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

/** Stores the height; a storage that refuses the write leaves the choice for the session. */
export function writePanelHeight(
  storage: Pick<Storage, "setItem"> | null,
  height: number,
): void {
  try {
    storage?.setItem(SCOPE_HEIGHT_KEY, String(Math.round(height)));
  } catch {
    // The height lives for the session only.
  }
}

/** The height a key asks for, or null for a key that does not resize. */
export function heightForKey(
  key: string,
  current: number,
  windowHeight: number,
): number | null {
  switch (key) {
    case "ArrowUp":
      return clampPanelHeight(current + PANEL_KEY_STEP, windowHeight);
    case "ArrowDown":
      return clampPanelHeight(current - PANEL_KEY_STEP, windowHeight);
    case "Home":
      return MIN_PANEL_HEIGHT;
    case "End":
      return maxPanelHeight(windowHeight);
    default:
      return null;
  }
}

/** The height of a drag that started at `startY` with `startHeight`: up is taller. */
export function heightForDrag(
  startHeight: number,
  startY: number,
  clientY: number,
  windowHeight: number,
): number {
  return clampPanelHeight(startHeight + (startY - clientY), windowHeight);
}

/** The height of the window, or a usual one where there is no window (server rendering, tests). */
export function viewportHeight(): number {
  return typeof window === "undefined" ? 1080 : window.innerHeight;
}
