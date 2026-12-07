import { describe, expect, it } from "vitest";
import { TOKEN_NAMES, traceVariable } from "../theme/tokens";
import {
  dashBackground,
  TRACE_DASHES,
  traceDash,
  traceStyle,
} from "./traceStyle";

// Two traces on one oscilloscope axis differ by more than color (issue #433).

describe("the dash patterns of the traces", () => {
  const colorSlots = TOKEN_NAMES.filter((name) => name.startsWith("trace-"));

  it("are as many as the colors, and every one differs from every other", () => {
    expect(TRACE_DASHES).toHaveLength(colorSlots.length);
    expect(new Set(TRACE_DASHES).size).toBe(TRACE_DASHES.length);
  });

  it("start with a solid line and have no other solid line", () => {
    expect(TRACE_DASHES[0]).toBeUndefined();
    expect(TRACE_DASHES.slice(1).every((dash) => dash !== undefined)).toBe(
      true,
    );
  });

  it("are written as positive lengths a stroke-dasharray accepts", () => {
    for (const dash of TRACE_DASHES.slice(1)) {
      const lengths = dash!.split(" ").map(Number);
      expect(lengths.length).toBeGreaterThanOrEqual(2);
      expect(lengths.every((length) => length > 0)).toBe(true);
    }
  });

  it("keep the dots of one pattern clearly apart from the dashes and dots of the others", () => {
    // The period (dash plus gap) and the share of the line that is ink: two patterns whose
    // numbers are close look alike on a 1.5 px stroke, so no two of them may be.
    const features = TRACE_DASHES.slice(1).map((dash) => {
      const lengths = dash!.split(" ").map(Number);
      const cycle =
        lengths.length % 2 === 1 ? [...lengths, ...lengths] : lengths;
      const period = cycle.reduce((sum, length) => sum + length, 0);
      const ink = cycle.reduce(
        (sum, length, index) => sum + (index % 2 === 0 ? length : 0),
        0,
      );
      return { dash, period, share: ink / period, marks: cycle.length / 2 };
    });

    for (const [i, a] of features.entries()) {
      for (const b of features.slice(i + 1)) {
        const alike =
          a.marks === b.marks &&
          Math.abs(a.period - b.period) < 2 &&
          Math.abs(a.share - b.share) < 0.15;
        expect(alike, `${a.dash} and ${b.dash} look alike`).toBe(false);
      }
    }
  });

  it("draw the legend swatch as a solid bar, or as the same dashes and gaps as the trace", () => {
    expect(dashBackground("var(--trace-1)", undefined)).toBe("var(--trace-1)");
    expect(dashBackground("red-ish", "6 3")).toBe(
      "repeating-linear-gradient(to right, red-ish 0px 6px, transparent 6px 9px)",
    );
    // An odd pattern is repeated once to make it even, as in SVG.
    expect(dashBackground("c", "4 2 1")).toBe(
      "repeating-linear-gradient(to right, c 0px 4px, transparent 4px 6px, c 6px 7px, transparent 7px 11px, c 11px 13px, transparent 13px 14px)",
    );
    for (const [index, dash] of TRACE_DASHES.entries()) {
      expect(dashBackground(`c${index}`, dash)).toContain(`c${index}`);
    }
  });

  it("wrap round after the last slot, as the colors do", () => {
    expect(traceDash(TRACE_DASHES.length)).toBe(TRACE_DASHES[0]);
    expect(traceStyle(9)).toEqual({
      color: traceVariable(9),
      dash: TRACE_DASHES[9 % TRACE_DASHES.length],
    });
  });
});
