import { traceVariable } from "../theme/tokens";

// The traces of the oscilloscope differ by more than color: each of the eight trace slots has a
// dash pattern of its own, drawn on the trace and on the swatch of the legend, so two signals on
// one axis can be told apart by a student who cannot tell the colors apart (issue 433).

/** The `stroke-dasharray` of each trace slot, in order; the first slot is a solid line. */
export const TRACE_DASHES: readonly (string | undefined)[] = [
  undefined,
  "6 3",
  "2 3",
  "8 3 2 3",
  "12 4",
  "3 7",
  "4 3 1.5 3 1.5 3",
  "10 3 3 3",
];

/** The dash pattern of the trace in `index`, wrapping round like the colors do. */
export function traceDash(index: number): string | undefined {
  return TRACE_DASHES[index % TRACE_DASHES.length];
}

/**
 * The CSS `background` of a legend swatch drawn in `color` with the dash pattern `dash`: a solid
 * bar for a solid trace, otherwise the same dashes and gaps as the trace, in pixels. As in SVG, a
 * pattern of an odd number of lengths is repeated once to make it even.
 */
export function dashBackground(
  color: string,
  dash: string | undefined,
): string {
  if (dash === undefined) {
    return color;
  }
  const lengths = dash.split(" ").map(Number);
  const cycle = lengths.length % 2 === 1 ? [...lengths, ...lengths] : lengths;
  const stops: string[] = [];
  let at = 0;
  cycle.forEach((length, index) => {
    const end = at + length;
    stops.push(`${index % 2 === 0 ? color : "transparent"} ${at}px ${end}px`);
    at = end;
  });
  return `repeating-linear-gradient(to right, ${stops.join(", ")})`;
}

/** The color and dash pattern of the trace in `index`. */
export function traceStyle(index: number): {
  readonly color: string;
  readonly dash: string | undefined;
} {
  return { color: traceVariable(index), dash: traceDash(index) };
}
