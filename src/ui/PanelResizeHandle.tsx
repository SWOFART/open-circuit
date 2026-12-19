import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import {
  heightForDrag,
  heightForKey,
  maxPanelHeight,
  MIN_PANEL_HEIGHT,
  viewportHeight,
} from "./panelHeight";

export interface PanelResizeHandleProps {
  /** What the handle resizes, for assistive technology. */
  readonly label: string;
  /** The panel's height now, in pixels. */
  readonly height: number;
  /** The panel's height as drawn, read when a drag starts or a key is pressed. */
  readonly measure: () => number;
  readonly onResize: (height: number) => void;
  /** Called when a drag or a key press has settled on a height, to remember it. */
  readonly onCommit: (height: number) => void;
}

/**
 * The upper edge of a bottom panel: drag it up to make the panel taller, down to make it shorter.
 * It is also a keyboard control (arrow keys, Home, End), so the size never rests on a pointer.
 */
export function PanelResizeHandle({
  label,
  height,
  measure,
  onResize,
  onCommit,
}: PanelResizeHandleProps) {
  const drag = useRef<{ y: number; height: number; last: number } | null>(null);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const start = measure();
    drag.current = { y: event.clientY, height: start, last: start };
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    if (!state) return;
    const next = heightForDrag(
      state.height,
      state.y,
      event.clientY,
      viewportHeight(),
    );
    state.last = next;
    onResize(next);
  };
  const end = (event: PointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    if (!state) return;
    drag.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    onCommit(state.last);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = heightForKey(event.key, measure(), viewportHeight());
    if (next === null) return;
    event.preventDefault();
    onResize(next);
    onCommit(next);
  };

  return (
    <div
      className="panel-resize-handle"
      role="separator"
      aria-orientation="horizontal"
      aria-label={label}
      aria-valuemin={MIN_PANEL_HEIGHT}
      aria-valuemax={maxPanelHeight(viewportHeight())}
      aria-valuenow={Math.round(height)}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onKeyDown={onKeyDown}
    />
  );
}
