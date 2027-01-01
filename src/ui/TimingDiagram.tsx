import type { ComponentTypeId } from "../generated/ComponentTypeId";

/** `#` is energized or closed, `.` is released or open, as in the contracts. */
interface Trace {
  readonly name: string;
  readonly levels: string;
}

interface Diagram {
  readonly summary: string;
  readonly traces: readonly Trace[];
}

const trace = (name: string, levels: string): Trace => ({ name, levels });

/** The diagrams of the Stage 14 functions and of section 4 of the Stage 20 contract. */
const DIAGRAMS: Partial<Record<ComponentTypeId, Diagram>> = {
  relay_on_delay: {
    summary:
      "The output closes after the delay while the coil stays energized, and opens at once on release.",
    traces: [
      trace("Coil", "..########...##....."),
      trace("Output", ".....#####.........."),
    ],
  },
  relay_off_delay: {
    summary:
      "The output closes with the coil and opens after the delay once the coil is released.",
    traces: [
      trace("Coil", "..####......##....."),
      trace("Output", "..#######...#####.."),
    ],
  },
  relay_pulse_on: {
    summary:
      "An energizing edge closes the output for one pulse. A release ends it.",
    traces: [
      trace("Coil", "..##########....###....."),
      trace("Output", "..####..........###....."),
    ],
  },
  relay_pulse_off: {
    summary:
      "A releasing edge closes the output for one pulse. Energizing ends it.",
    traces: [
      trace("Coil", "..####..........##..#..."),
      trace("Output", "......####........##.###"),
    ],
  },
  relay_on_off_delay: {
    summary:
      "The output closes after the on-delay and opens after the off-delay.",
    traces: [
      trace("Coil", "..########......##......"),
      trace("Output", ".....##########........."),
    ],
  },
  relay_flasher: {
    summary:
      "While the coil is energized the output alternates, starting closed or open.",
    traces: [
      trace("Coil", "..###########...."),
      trace("Closed first", "..###..###..#...."),
      trace("Open first", "....###..###....."),
    ],
  },
  relay_star_delta: {
    summary:
      "Star closes first, opens after the star time, and delta closes after the changeover pause.",
    traces: [
      trace("Coil", "..############...."),
      trace("Star", "..#####..........."),
      trace("Delta", ".........#####...."),
    ],
  },
  relay_control_off_delay: {
    summary:
      "The output closes with B1 and opens after the delay once B1 is released. Losing the supply opens it.",
    traces: [
      trace("Supply", ".################.."),
      trace("B1", "...###....###...###"),
      trace("Output", "...######.#######.."),
    ],
  },
  relay_control_pulse: {
    summary:
      "A rising edge on B1 closes the output for one pulse. Losing the supply opens it.",
    traces: [
      trace("Supply", ".###############.."),
      trace("B1", "...#....######.#.."),
      trace("Output", "...####.####...#.."),
    ],
  },
};

const STEP = 8;
const NAME_WIDTH = 76;
const ROW = 22;
const HIGH = 14;

/** The outline of one trace: a level per step, with a vertical edge where it changes. */
function points(levels: string, top: number): string {
  return [...levels]
    .flatMap((level, index) => {
      const y = level === "#" ? top : top + HIGH;
      return [
        `${NAME_WIDTH + index * STEP},${y}`,
        `${NAME_WIDTH + (index + 1) * STEP},${y}`,
      ];
    })
    .join(" ");
}

/**
 * The function of a time relay as a small timing diagram. It shows how the function behaves,
 * not the measured run.
 */
export function TimingDiagram({ typeId }: { typeId: ComponentTypeId }) {
  const diagram = DIAGRAMS[typeId];
  if (!diagram) return null;
  const width =
    NAME_WIDTH + Math.max(...diagram.traces.map((t) => t.levels.length)) * STEP;

  return (
    <figure className="timing-diagram">
      <svg
        role="img"
        aria-label="Timing diagram"
        viewBox={`0 0 ${width} ${diagram.traces.length * ROW}`}
        width="100%"
      >
        {diagram.traces.map(({ name, levels }, row) => (
          <g key={name}>
            <text x={0} y={row * ROW + HIGH} fontSize={11} fill="currentColor">
              {name}
            </text>
            <polyline
              points={points(levels, row * ROW + 3)}
              fill="none"
              stroke="currentColor"
              strokeWidth={1.5}
            />
          </g>
        ))}
      </svg>
      <figcaption className="parameter-hint">{diagram.summary}</figcaption>
    </figure>
  );
}
