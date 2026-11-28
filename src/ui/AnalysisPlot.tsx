import { useId, useRef, useState } from "react";
import {
  axisRange,
  cursorAfterKey,
  fraction,
  nearestIndex,
  plotTicks,
  pointerMovesCursor,
  type PlotSpec,
} from "./analysisPlotModel";
import { formatWithSymbol } from "./units";

const WIDTH = 560;
const HEIGHT = 220;
const MARGIN_LEFT = 64;
const MARGIN_RIGHT = 14;
const MARGIN_TOP = 12;
const MARGIN_BOTTOM = 40;

function formatValue(value: number | null, symbol: string): string {
  if (value === null) return "not defined";
  return symbol === "°" || symbol === "V/V"
    ? `${Number(value.toPrecision(5))} ${symbol}`
    : formatWithSymbol(value, symbol);
}

export interface AnalysisPlotProps {
  readonly spec: PlotSpec;
  /** The result is out of date: it is drawn dimmed and says so. */
  readonly stale?: boolean;
}

/**
 * One plot of a result: both axes labelled with their quantity and unit, ticks on round numbers
 * (decades on a logarithmic axis), and a cursor that reads the value of one point. The cursor
 * moves with the pointer and with the keyboard (Left and Right by one point, Shift by ten, Home
 * and End to the ends), and its reading is announced as it changes.
 */
export function AnalysisPlot({ spec, stale = false }: AnalysisPlotProps) {
  const titleId = useId();
  const readoutId = useId();
  const [cursor, setCursor] = useState(0);
  const control = useRef<HTMLDivElement>(null);
  // Once the cursor control has the focus, the keyboard owns the cursor and a hover leaves it.
  const [held, setHeld] = useState(false);
  const count = spec.x.length;
  const index = Math.min(cursor, Math.max(count - 1, 0));

  const xRange = spec.xLog
    ? { min: spec.x[0] ?? 1, max: spec.x[count - 1] ?? 10 }
    : axisRange(spec.x);
  const yRange = axisRange(spec.y, spec.bars);
  const plotWidth = WIDTH - MARGIN_LEFT - MARGIN_RIGHT;
  const plotHeight = HEIGHT - MARGIN_TOP - MARGIN_BOTTOM;
  const px = (value: number) =>
    MARGIN_LEFT +
    fraction(value, xRange.min, xRange.max, spec.xLog) * plotWidth;
  const py = (value: number) =>
    MARGIN_TOP +
    (1 - fraction(value, yRange.min, yRange.max, false)) * plotHeight;
  const xTicks = plotTicks(xRange.min, xRange.max, spec.xLog);
  const yTicks = plotTicks(yRange.min, yRange.max, false);

  // A line is drawn in segments, so a point without a value leaves a gap and is not joined.
  const segments: string[] = [];
  let current: string[] = [];
  spec.y.forEach((value, at) => {
    const x = spec.x[at];
    if (value === null || x === undefined || !Number.isFinite(value)) {
      if (current.length > 0) segments.push(current.join(" "));
      current = [];
    } else {
      current.push(`${px(x).toFixed(2)},${py(value).toFixed(2)}`);
    }
  });
  if (current.length > 0) segments.push(current.join(" "));

  const cursorX = spec.x[index];
  const cursorY = spec.y[index];
  const reading =
    cursorX === undefined
      ? "No points."
      : `Point ${index + 1} of ${count}: ${spec.xLabel} ${formatValue(cursorX, spec.xSymbol)}, ${spec.yLabel} ${formatValue(cursorY ?? null, spec.ySymbol)}.`;

  const onPointer = (event: React.PointerEvent<SVGSVGElement>): void => {
    if (
      !pointerMovesCursor(
        event.type as "pointerdown" | "pointermove",
        held,
        event.buttons !== 0,
      )
    )
      return;
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width <= 0) return;
    const across = ((event.clientX - box.left) / box.width) * WIDTH;
    const position = (across - MARGIN_LEFT) / plotWidth;
    setCursor(
      nearestIndex(spec.x, position, xRange.min, xRange.max, spec.xLog),
    );
  };

  const onKeyDown = (event: React.KeyboardEvent): void => {
    const next = cursorAfterKey(index, count, event.key, event.shiftKey);
    if (next !== null) {
      event.preventDefault();
      setCursor(next);
    }
  };

  return (
    <figure
      className={stale ? "analysis-plot analysis-stale" : "analysis-plot"}
    >
      <figcaption id={titleId}>{spec.title}</figcaption>
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="group"
        aria-labelledby={titleId}
        onPointerMove={onPointer}
        onPointerDown={onPointer}
        onClick={() => control.current?.focus({ preventScroll: true })}
      >
        <rect
          className="analysis-plot-area"
          x={MARGIN_LEFT}
          y={MARGIN_TOP}
          width={plotWidth}
          height={plotHeight}
        />
        {yTicks.map((tick) => (
          <g key={`y${tick}`}>
            <line
              className="analysis-grid"
              x1={MARGIN_LEFT}
              x2={WIDTH - MARGIN_RIGHT}
              y1={py(tick)}
              y2={py(tick)}
            />
            <text
              className="analysis-tick"
              x={MARGIN_LEFT - 6}
              y={py(tick) + 4}
              textAnchor="end"
            >
              {Number(tick.toPrecision(6))}
            </text>
          </g>
        ))}
        {xTicks.map((tick) => (
          <g key={`x${tick}`}>
            <line
              className="analysis-grid"
              y1={MARGIN_TOP}
              y2={HEIGHT - MARGIN_BOTTOM}
              x1={px(tick)}
              x2={px(tick)}
            />
            <text
              className="analysis-tick"
              x={px(tick)}
              y={HEIGHT - MARGIN_BOTTOM + 14}
              textAnchor="middle"
            >
              {Number(tick.toPrecision(6))}
            </text>
          </g>
        ))}
        <text
          className="analysis-axis"
          x={MARGIN_LEFT + plotWidth / 2}
          y={HEIGHT - 6}
          textAnchor="middle"
        >
          {spec.xLabel} ({spec.xSymbol})
        </text>
        <text
          className="analysis-axis"
          transform={`translate(14 ${MARGIN_TOP + plotHeight / 2}) rotate(-90)`}
          textAnchor="middle"
        >
          {spec.yLabel} ({spec.ySymbol})
        </text>
        {spec.bars
          ? spec.x.map((x, at) => {
              const y = spec.y[at];
              return y === null ||
                y === undefined ||
                !Number.isFinite(y) ? null : (
                <line
                  key={at}
                  className="analysis-bar"
                  x1={px(x)}
                  x2={px(x)}
                  y1={py(Math.max(0, yRange.min))}
                  y2={py(y)}
                />
              );
            })
          : segments.map((points, at) => (
              <polyline key={at} className="analysis-line" points={points} />
            ))}
        {cursorX !== undefined && cursorY !== null && cursorY !== undefined && (
          <g aria-hidden="true">
            <line
              className="analysis-cursor"
              x1={px(cursorX)}
              x2={px(cursorX)}
              y1={MARGIN_TOP}
              y2={HEIGHT - MARGIN_BOTTOM}
            />
            <circle
              className="analysis-cursor-dot"
              cx={px(cursorX)}
              cy={py(cursorY)}
              r={4}
            />
          </g>
        )}
      </svg>
      <div
        className="analysis-cursor-control"
        ref={control}
        role="slider"
        tabIndex={0}
        aria-label={`${spec.title}: cursor`}
        aria-valuemin={1}
        aria-valuemax={Math.max(count, 1)}
        aria-valuenow={index + 1}
        aria-valuetext={reading}
        aria-describedby={readoutId}
        onKeyDown={onKeyDown}
        onFocus={() => setHeld(true)}
        onBlur={() => setHeld(false)}
      >
        Cursor: use Left and Right to move by one point, Shift for ten, Home and
        End for the ends.
      </div>
      <p id={readoutId} className="analysis-readout" role="status">
        {reading}
      </p>
    </figure>
  );
}
