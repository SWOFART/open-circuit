import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EditorCore } from "../../editor/EditorCore";
import type { EditorStatus } from "../../editor/interaction";
import { DEFAULT_DRAWER_PREFERENCES } from "./drawerPreferences";
import { usePartsDrawer } from "./usePartsDrawer";

vi.mock("react", () => ({
  useCallback: (callback: unknown) => callback,
  useEffect: (effect: () => void) => effect(),
  useRef: (current: unknown) => ({ current }),
  useState: vi.fn((initial: unknown) => [initial, vi.fn()]),
}));

const select: EditorStatus = {
  tool: { kind: "select" },
  routing: false,
  railStarted: false,
  rejected: null,
  selection: null,
  selections: [],
};

function floatingDrawer(status = select) {
  const setOpen = vi.fn();
  const setPreferences = vi.fn();
  const setTool = vi.fn();
  const ids: string[] = [];
  const placeAt = vi.fn(() => {
    ids.push("added");
    return true;
  });
  const focusCanvas = vi.fn();
  const selectPart = vi.fn();
  const core = { setTool, placeAt, select: selectPart, focusCanvas };
  const canvasHost = {
    current: { contains: () => true } as unknown as HTMLElement,
  };
  const events = new EventTarget();
  vi.stubGlobal("window", events);
  vi.stubGlobal("document", {
    querySelector: () => null,
    elementFromPoint: () => canvasHost.current,
  });
  vi.mocked(useState)
    .mockReturnValueOnce([true, setOpen])
    .mockReturnValueOnce([DEFAULT_DRAWER_PREFERENCES, setPreferences]);
  const drawer = usePartsDrawer({
    catalog: null,
    editor: { current: core as unknown as EditorCore },
    canvasHost,
    status,
    componentIds: () => ids,
  });
  return { drawer, setOpen, setPreferences, setTool, placeAt, events };
}

function escape(events: EventTarget) {
  const event = Object.assign(new Event("keydown"), { key: "Escape" });
  events.dispatchEvent(event);
}

afterEach(() => vi.unstubAllGlobals());

describe("floating parts drawer", () => {
  it("keeps the drawer open after choosing or placing a part", () => {
    const { drawer, setOpen, setPreferences, setTool, placeAt } =
      floatingDrawer();
    drawer.choose("resistor");
    drawer.placeAtCenter("capacitor");
    drawer.drop("inductor", 25, 30);

    expect(drawer.open).toBe(true);
    expect(setOpen).not.toHaveBeenCalled();
    expect(setTool).toHaveBeenCalledWith({
      kind: "place",
      typeId: "resistor",
      rotationDeg: 0,
    });
    expect(placeAt).toHaveBeenCalledTimes(2);
    expect(setPreferences).toHaveBeenCalledTimes(3);
  });

  it("closes from the Close action or Escape when the canvas has nothing to cancel", () => {
    const { drawer, events, setOpen } = floatingDrawer();
    drawer.close();
    escape(events);
    expect(setOpen.mock.calls).toEqual([[false], [false]]);
  });

  it("leaves Escape to an active placement tool or wire route", () => {
    const placement = floatingDrawer({
      ...select,
      tool: { kind: "place", typeId: "resistor", rotationDeg: 0 },
    });
    const route = floatingDrawer({ ...select, routing: true });
    escape(placement.events);
    escape(route.events);
    expect(placement.setOpen).not.toHaveBeenCalled();
    expect(route.setOpen).not.toHaveBeenCalled();
  });
});
