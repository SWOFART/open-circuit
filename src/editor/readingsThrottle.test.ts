import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { READINGS_INTERVAL_MS, ReadingsThrottle } from "./readingsThrottle";

describe("the redraw rate of meter readings", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const setup = () => {
    let shown = "";
    const drawn: string[] = [];
    const throttle = new ReadingsThrottle((readings) => {
      const next = [...readings.values()].join();
      if (next === shown) return false;
      shown = next;
      drawn.push(next);
      return true;
    });
    return { drawn, throttle };
  };

  it("draws a value that changes every frame once per interval", () => {
    const { drawn, throttle } = setup();

    for (let frame = 0; frame < 120; frame += 1) {
      throttle.push(new Map([["a", `${frame}`]]));
      vi.advanceTimersByTime(READINGS_INTERVAL_MS / 15);
    }

    // 120 frames span eight intervals.
    expect(drawn.length).toBeGreaterThanOrEqual(8);
    expect(drawn.length).toBeLessThanOrEqual(9);
  });

  it("draws the last value after the frames stop, and clears at once", () => {
    const { drawn, throttle } = setup();

    throttle.push(new Map([["a", "1"]]));
    throttle.push(new Map([["a", "2"]]));
    vi.advanceTimersByTime(READINGS_INTERVAL_MS);
    expect(drawn).toEqual(["1", "2"]);

    throttle.push(new Map([["a", "3"]]));
    throttle.push(new Map());
    expect(drawn).toEqual(["1", "2", ""]);

    vi.advanceTimersByTime(READINGS_INTERVAL_MS * 4);
    expect(drawn).toEqual(["1", "2", ""]);
  });
});
