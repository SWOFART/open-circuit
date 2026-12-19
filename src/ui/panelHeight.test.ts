import { describe, expect, it } from "vitest";
import {
  clampPanelHeight,
  heightForKey,
  MIN_PANEL_HEIGHT,
  maxPanelHeight,
  PANEL_KEY_STEP,
  readPanelHeight,
  SCOPE_HEIGHT_KEY,
  writePanelHeight,
} from "./panelHeight";

describe("the height of a bottom panel", () => {
  it("is held between the least height and 60 % of the window", () => {
    expect(clampPanelHeight(10, 1000)).toBe(MIN_PANEL_HEIGHT);
    expect(clampPanelHeight(5000, 1000)).toBe(600);
    expect(clampPanelHeight(300.4, 1000)).toBe(300);
    expect(clampPanelHeight(Number.NaN, 1000)).toBe(MIN_PANEL_HEIGHT);
  });

  it("never has a largest height below the least, in a very low window", () => {
    expect(maxPanelHeight(100)).toBe(MIN_PANEL_HEIGHT);
    expect(clampPanelHeight(400, 100)).toBe(MIN_PANEL_HEIGHT);
  });

  it("moves by a step on the arrow keys and jumps on Home and End", () => {
    expect(heightForKey("ArrowUp", 200, 1000)).toBe(200 + PANEL_KEY_STEP);
    expect(heightForKey("ArrowDown", 200, 1000)).toBe(200 - PANEL_KEY_STEP);
    expect(heightForKey("Home", 200, 1000)).toBe(MIN_PANEL_HEIGHT);
    expect(heightForKey("End", 200, 1000)).toBe(600);
    expect(heightForKey("ArrowDown", MIN_PANEL_HEIGHT, 1000)).toBe(
      MIN_PANEL_HEIGHT,
    );
    expect(heightForKey("a", 200, 1000)).toBeNull();
  });

  it("is remembered, and a storage that fails or holds rubbish gives no height", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    };
    expect(readPanelHeight(storage)).toBeNull();

    writePanelHeight(storage, 240.6);
    expect(store.get(SCOPE_HEIGHT_KEY)).toBe("241");
    expect(readPanelHeight(storage)).toBe(241);

    store.set(SCOPE_HEIGHT_KEY, "tall");
    expect(readPanelHeight(storage)).toBeNull();
    store.set(SCOPE_HEIGHT_KEY, "-5");
    expect(readPanelHeight(storage)).toBeNull();

    const failing = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(readPanelHeight(failing)).toBeNull();
    expect(() => writePanelHeight(failing, 200)).not.toThrow();
    expect(readPanelHeight(null)).toBeNull();
  });
});
