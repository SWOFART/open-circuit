import { describe, expect, it } from "vitest";
import { ButtonPresses, MIN_PRESS_STEPS, PressHold } from "./pressHold";

const STOP = "00000000-0000-4000-8000-000000000006";
const START = "00000000-0000-4000-8000-000000000007";

describe("the minimum press of a push button, in model time", () => {
  it("holds a short click until the model has been pressed for 100 steps, then releases", () => {
    const hold = new PressHold();
    hold.press(STOP, 1000);

    // Released 30 model steps after the press: a click that is too short for the model.
    expect(hold.release(STOP, 1030)).toBe(false);
    expect(hold.hasWaiting()).toBe(true);
    expect(hold.due(1060)).toEqual([]);
    expect(hold.due(1000 + MIN_PRESS_STEPS - 1)).toEqual([]);
    expect(hold.due(1000 + MIN_PRESS_STEPS)).toEqual([STOP]);
    expect(hold.hasWaiting()).toBe(false);
    expect(hold.due(5000)).toEqual([]);
  });

  it("releases at once a press that already lasted long enough", () => {
    const hold = new PressHold();
    hold.press(START, 10);
    expect(hold.release(START, 10 + MIN_PRESS_STEPS)).toBe(true);
    expect(hold.hasWaiting()).toBe(false);
  });

  it("keeps a button held when it is pressed again while its release waits", () => {
    const hold = new PressHold();
    hold.press(STOP, 0);
    expect(hold.release(STOP, 20)).toBe(false);
    hold.press(STOP, 40);
    // The second press does not restart the clock, and the pending release is cancelled.
    expect(hold.hasWaiting()).toBe(false);
    expect(hold.due(MIN_PRESS_STEPS)).toEqual([]);
    expect(hold.release(STOP, MIN_PRESS_STEPS + 1)).toBe(true);
  });

  it("releases a button it never saw pressed, and flushes the waiting ones on request", () => {
    const hold = new PressHold();
    expect(hold.release(START, 5)).toBe(true);
    hold.press(STOP, 0);
    hold.press(START, 0);
    expect(hold.release(STOP, 10)).toBe(false);
    expect(hold.release(START, 10)).toBe(false);
    expect(hold.flush().sort()).toEqual([STOP, START].sort());
    expect(hold.hasWaiting()).toBe(false);
  });

  it("forgets everything for a new run", () => {
    const hold = new PressHold();
    hold.press(STOP, 0);
    hold.release(STOP, 1);
    hold.clear();
    expect(hold.hasWaiting()).toBe(false);
    expect(hold.release(STOP, 2)).toBe(true);
  });
});

describe("the buttons the interface holds", () => {
  it("sends a short click's release only when the model has been pressed long enough", () => {
    const presses = new ButtonPresses();
    const sent: string[] = [];
    const send = (id: string) => sent.push(id);

    presses.press(STOP, 200);
    expect(presses.has(STOP)).toBe(true);
    presses.release(STOP, 215, send);
    expect(sent).toEqual([]);
    expect(presses.has(STOP)).toBe(true);

    presses.onStep(260, send);
    expect(sent).toEqual([]);
    presses.onStep(200 + MIN_PRESS_STEPS, send);
    expect(sent).toEqual([STOP]);
    expect(presses.has(STOP)).toBe(false);
    expect(presses.hasWaiting()).toBe(false);
  });

  it("sends a long press's release at once, and flushes the waiting ones when asked", () => {
    const presses = new ButtonPresses();
    const sent: string[] = [];
    const send = (id: string) => sent.push(id);

    presses.press(START, 0);
    presses.release(START, MIN_PRESS_STEPS + 5, send);
    expect(sent).toEqual([START]);

    presses.press(STOP, 1000);
    presses.release(STOP, 1001, send);
    presses.flush(send);
    expect(sent).toEqual([START, STOP]);
    expect(presses.has(STOP)).toBe(false);
  });

  it("forgets every button for a new run", () => {
    const presses = new ButtonPresses();
    presses.press(STOP, 0);
    presses.release(STOP, 1, () => {});
    presses.clear();
    expect(presses.has(STOP)).toBe(false);
    expect(presses.hasWaiting()).toBe(false);
  });
});
