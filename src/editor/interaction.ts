import type { ComponentTypeId } from "../generated/ComponentTypeId";
import type { GridPoint } from "../generated/GridPoint";
import type { StableId } from "../generated/StableId";
import type { ClipboardSchematic } from "./clipboard";
import { EMPTY_GEOMETRY, type EditorGeometry } from "./connectivity";
import type { Rotation } from "./geometry";
import {
  hitTest,
  objectsInBox,
  railHandleAt,
  sceneContains,
  type RailHandle,
  type SelectionTarget,
} from "./hitTest";
import { operatingTargetAt, type OperatingTarget } from "./operate";
import { DEFAULT_RAIL_LENGTH, isLegalRail, orderedExtent } from "./railRules";
import type { SelectionTurn } from "./selectionOps";
import { parseTerminalOwnerId, type TerminalName } from "./supplyTerminals";
import type { SceneModel, ScenePoint } from "./scene";
import {
  fitView,
  panBy,
  screenToGridPoint,
  toGrid,
  zoomAt,
  type Viewport,
  type ViewTransform,
} from "./view";
import {
  extendRoute,
  isValidWirePath,
  moveVertex,
  samePath,
} from "./wireRoute";

/** Pick radius around the pointer, in screen pixels at any zoom. */
export const HIT_TOLERANCE_PX = 6;
// View used before a schematic is set, so the empty canvas still shows a grid.
export const EMPTY_VIEW: ViewTransform = { scale: 24, offsetX: 0, offsetY: 0 };
// One 100 px mouse-wheel notch zooms by a factor of about 1.22.
const WHEEL_ZOOM_PER_PIXEL = 0.002;
const WHEEL_LINE_PX = 16;
// A touchpad pinch arrives as a wheel event with Ctrl set and small deltas.
const PINCH_ZOOM_PER_PIXEL = 0.01;
// A mouse wheel notch reports `wheelDeltaY` in multiples of 120 at every display scale, where
// `deltaY` changes with the scale (80 at 125 %, 66.7 at 150 %). A touchpad reports other values.
const MOUSE_NOTCH_UNITS = 120;
// A touchpad streams events; one that follows another within this time is a touchpad's too.
const TOUCHPAD_STREAM_MS = 250;

// `PointerEvent.button` values.
const LEFT_BUTTON = 0;
const MIDDLE_BUTTON = 1;

/** A pointer event in canvas pixels (origin at the canvas's top-left). */
export interface CanvasPointer {
  readonly x: number;
  readonly y: number;
  readonly button: number;
  readonly pointerId: number;
  /** Shift held: routes bend vertical-first. Absent means "unchanged". */
  readonly shiftKey?: boolean;
  /** The event time in milliseconds; a press without it is never half of a double press. */
  readonly time?: number;
}

/** A second press within this time and distance of the first, on the same object (stage 11, 5.2). */
export const DOUBLE_PRESS_MS = 400;
export const DOUBLE_PRESS_PX = 4;

/** A wheel event in canvas pixels; `deltaMode` follows `WheelEvent`. */
export interface CanvasWheel {
  readonly x: number;
  readonly y: number;
  /** Horizontal travel; non-zero for a two-finger touchpad scroll. */
  readonly deltaX?: number;
  readonly deltaY: number;
  readonly deltaMode: number;
  /** Set by the browser for a touchpad pinch, and by Ctrl held on a wheel. */
  readonly ctrlKey?: boolean;
  /** The legacy `wheelDeltaY`: a multiple of 120 for a mouse notch. Absent when unknown. */
  readonly wheelDeltaY?: number;
  /** `WheelEvent.timeStamp`, in milliseconds. */
  readonly timeStamp?: number;
}

export type WheelKind = "mouse" | "touchpad" | "pinch";

/**
 * What a wheel event is. A mouse notch (or a line or page scroll) zooms, with or without Ctrl; a
 * touchpad scroll pans; a pinch is a wheel event with Ctrl set that is not a notch. When the
 * browser does not tell the notch size, only horizontal travel marks a touchpad, so a mouse keeps
 * zooming as it always did. `lastTouchpadAt` keeps one gesture one kind: the fast part of a flick
 * can look like a notch.
 */
export function wheelKind(
  wheel: CanvasWheel,
  lastTouchpadAt: number | null,
): WheelKind {
  const notch =
    wheel.deltaMode !== 0 ||
    (wheel.wheelDeltaY !== undefined &&
      wheel.wheelDeltaY !== 0 &&
      wheel.wheelDeltaY % MOUSE_NOTCH_UNITS === 0);
  const streaming =
    lastTouchpadAt !== null &&
    wheel.timeStamp !== undefined &&
    wheel.timeStamp - lastTouchpadAt < TOUCHPAD_STREAM_MS;
  if (wheel.ctrlKey === true) {
    return notch && !streaming ? "mouse" : "pinch";
  }
  if (wheel.deltaMode !== 0) return "mouse";
  if (streaming) return "touchpad";
  if (notch) return "mouse";
  const known = wheel.wheelDeltaY !== undefined;
  return known || (wheel.deltaX ?? 0) !== 0 ? "touchpad" : "mouse";
}

/** What a change affects, so the renderer redraws only what it must. */
export type InteractionChange =
  "view" | "selection" | "pointer" | "tool" | "preview";

/**
 * The active canvas tool. Placement and the drawing tools stay active for
 * repeated use until Escape.
 */
export type EditorTool =
  | { readonly kind: "select" }
  | {
      readonly kind: "place";
      readonly typeId: ComponentTypeId;
      readonly rotationDeg: Rotation;
      /** The part is placed mirrored about the vertical axis of its symbol (stage 16, 5.2). */
      readonly mirrored?: boolean;
    }
  | { readonly kind: "wire" }
  | { readonly kind: "junction" }
  | { readonly kind: "reference" }
  /** Draws a vertical DC rail: the first click fixes x and one y, the second the other y. */
  | { readonly kind: "rail" }
  /** Places a text note, a documentation object, at the clicked point. */
  | { readonly kind: "note" }
  | { readonly kind: "terminal" }
  /** Places one terminal of a supply source (L1, L2, L3 or N) at each click. */
  | { readonly kind: "supplyTerminal"; readonly terminal: TerminalName }
  | { readonly kind: "probe" }
  /** A paste is being placed: its preview follows the pointer until a click commits it. */
  | { readonly kind: "paste" };

/** Why the last click of a drawing tool did nothing, until the pointer moves. */
export type Rejection = "crossing" | "attachment";

/** What the tool bar and hint line show. */
export interface EditorStatus {
  readonly tool: EditorTool;
  /** A wire route is being drawn. */
  readonly routing: boolean;
  /** The first click of a rail is made and the second is awaited. */
  readonly railStarted: boolean;
  readonly rejected: Rejection | null;
  /** The selected object when exactly one is selected, so a panel can follow it. */
  readonly selection: SelectionTarget | null;
  /** Every selected object, in the order they were added; the last is the primary one. */
  readonly selections: readonly SelectionTarget[];
}

/**
 * A completed user action, in grid terms. The editor turns it into a document
 * operation; nothing here changes the document directly.
 */
export type InteractionIntent =
  | {
      readonly kind: "place";
      readonly typeId: ComponentTypeId;
      readonly position: GridPoint;
      readonly rotationDeg: Rotation;
      readonly mirrored?: boolean;
    }
  | {
      readonly kind: "move";
      readonly componentId: StableId;
      readonly delta: GridPoint;
    }
  | { readonly kind: "probe"; readonly position: GridPoint }
  | { readonly kind: "rotate"; readonly componentId: StableId }
  | { readonly kind: "delete"; readonly target: SelectionTarget }
  /** Several selected objects move together, as one history entry. */
  | {
      readonly kind: "moveSelection";
      readonly targets: readonly SelectionTarget[];
      readonly delta: GridPoint;
    }
  /** The selection is turned a quarter or a half, or mirrored, as one history entry. */
  | {
      readonly kind: "turnSelection";
      readonly targets: readonly SelectionTarget[];
      readonly turn: SelectionTurn;
    }
  /** Several selected objects are deleted together, as one history entry. */
  | {
      readonly kind: "deleteSelection";
      readonly targets: readonly SelectionTarget[];
    }
  /**
   * A switch is toggled, or a push button is pressed and later released. The host sends
   * the position to the Engine; nothing here decides what conducts.
   */
  | {
      readonly kind: "operate";
      readonly componentId: StableId;
      readonly action: OperateAction;
    }
  /**
   * A double press, or Enter on the canvas, asks for the editor of an object: a component's
   * parameters, or a rail's properties. The host shows it; nothing here changes the document.
   */
  | { readonly kind: "openEditor"; readonly target: SelectionTarget }
  /**
   * Copy, cut, paste or duplicate was asked for. The host owns the system clipboard, so it does
   * the work; `targets` is the selection at that moment (unused by a paste).
   */
  | {
      readonly kind: "clipboard";
      readonly action: ClipboardAction;
      readonly targets: readonly SelectionTarget[];
    }
  /** A placed paste: the copy moved by `delta`, committed as one history entry. */
  | {
      readonly kind: "paste";
      readonly schematic: ClipboardSchematic;
      readonly delta: GridPoint;
    }
  | { readonly kind: "undo" }
  | { readonly kind: "redo" }
  | { readonly kind: "addWire"; readonly points: readonly GridPoint[] }
  | {
      readonly kind: "editWire";
      readonly wireId: StableId;
      readonly points: readonly GridPoint[];
    }
  | {
      readonly kind: "addRail";
      readonly x: number;
      readonly top: number;
      readonly bottom: number;
    }
  | {
      /** A dragged rail or end: the rail's new x and ends. Never a rename. */
      readonly kind: "editRail";
      readonly railId: StableId;
      readonly x: number;
      readonly top: number;
      readonly bottom: number;
    }
  | { readonly kind: "addJunction"; readonly position: GridPoint }
  | {
      readonly kind: "moveJunction";
      readonly id: StableId;
      readonly position: GridPoint;
    }
  | { readonly kind: "addReferenceMarker"; readonly position: GridPoint }
  | {
      readonly kind: "moveReferenceMarker";
      readonly id: StableId;
      readonly position: GridPoint;
    }
  | { readonly kind: "addNote"; readonly position: GridPoint }
  | { readonly kind: "addTerminal"; readonly position: GridPoint }
  | {
      readonly kind: "placeSupplyTerminal";
      readonly terminal: TerminalName;
      readonly position: GridPoint;
      readonly sourceId?: StableId;
    }
  | {
      readonly kind: "moveNote";
      readonly id: StableId;
      readonly position: GridPoint;
    }
  /** R, Shift+R or M while a paste is placed: the host turns the copy and calls `updatePaste`. */
  | { readonly kind: "turnPaste"; readonly turn: SelectionTurn };

export type ClipboardAction = "copy" | "cut" | "paste" | "duplicate";

/** A paste being placed: the copy, the corner of its bounds, and the move from the source. */
export interface PastePlacement {
  readonly schematic: ClipboardSchematic;
  /** The whole grid point at or before the top-left corner of the copy's bounds. */
  readonly anchor: GridPoint;
  /** Where the preview starts: the move applied to the copy until the pointer moves. */
  readonly delta: GridPoint;
}

/** What a press on a switch or a push button asks for. */
export type OperateAction =
  "toggle" | "press" | "release" | "reset" | "left" | "center" | "right";

/** What an uncommitted drag shows. Nothing is committed until release. */
export type DragPreview =
  | {
      /** Every selected object moving by `delta` (a selection of several). */
      readonly kind: "group";
      readonly targets: readonly SelectionTarget[];
      readonly delta: GridPoint;
    }
  | {
      readonly kind: "component";
      readonly componentId: StableId;
      readonly delta: GridPoint;
    }
  | {
      readonly kind: "vertex";
      readonly wireId: StableId;
      readonly index: number;
      readonly to: GridPoint;
    }
  | {
      readonly kind: "marker";
      readonly marker: "junction" | "referenceMarker";
      readonly id: StableId;
      readonly to: GridPoint;
      /** Releasing here would land on a valid target. */
      readonly valid: boolean;
    }
  | {
      /** A note being moved; `to` is its new top-left corner. */
      readonly kind: "note";
      readonly id: StableId;
      readonly to: GridPoint;
    }
  | {
      /** A rail, or one of its ends, being moved or resized; `to` is the rail as dragged. */
      readonly kind: "rail";
      readonly railId: StableId;
      readonly handle: RailHandle;
      readonly x: number;
      readonly top: number;
      readonly bottom: number;
      /** Releasing here would commit a legal rail. */
      readonly valid: boolean;
    };

type DragTarget =
  | {
      /** Every member of a selection of several; `pressed` is the one the press landed on. */
      readonly kind: "group";
      readonly targets: readonly SelectionTarget[];
      readonly pressed: SelectionTarget;
    }
  | {
      readonly kind: "rail";
      readonly id: StableId;
      readonly handle: RailHandle;
      readonly x: number;
      readonly top: number;
      readonly bottom: number;
    }
  | { readonly kind: "component"; readonly id: StableId }
  | {
      readonly kind: "junction" | "referenceMarker" | "note";
      readonly id: StableId;
      readonly origin: GridPoint;
    }
  | {
      readonly kind: "vertex";
      readonly wireId: StableId;
      readonly index: number;
      readonly origin: GridPoint;
    };

type Gesture =
  | { readonly kind: "idle" }
  | {
      // A rectangle drawn from empty canvas; on release it selects what is entirely inside.
      readonly kind: "boxing";
      readonly pointerId: number;
      readonly start: ScenePoint;
      readonly current: ScenePoint;
      readonly additive: boolean;
    }
  | {
      // A push button is held; releasing, leaving, or canceling releases it.
      readonly kind: "operating";
      readonly pointerId: number;
      readonly target: OperatingTarget;
    }
  | {
      readonly kind: "panning";
      readonly pointerId: number;
      readonly last: ScenePoint;
    }
  | {
      // Pressed on a draggable object; it becomes a drag once the snapped
      // point moves.
      readonly kind: "pressing" | "dragging";
      readonly pointerId: number;
      readonly target: DragTarget;
      readonly start: GridPoint;
      readonly delta: GridPoint;
    };

function samePoint(a: GridPoint, b: GridPoint): boolean {
  return a.x === b.x && a.y === b.y;
}

function sameTarget(a: SelectionTarget, b: SelectionTarget): boolean {
  return a.kind === b.kind && a.id === b.id;
}

type RailDragTarget = Extract<DragTarget, { readonly kind: "rail" }>;

/**
 * The rail as a drag leaves it: the line moves both ends by the whole offset, an end moves only
 * vertically at the x of the rail. `valid` is false for a rail the contract does not allow (too
 * short, reversed, too long, off the 32-bit grid); such a drag is canceled on release.
 */
function draggedRail(
  target: RailDragTarget,
  delta: GridPoint,
): { x: number; top: number; bottom: number; valid: boolean } {
  const x = target.handle === "line" ? target.x + delta.x : target.x;
  const top = target.handle === "end" ? target.top : target.top + delta.y;
  const bottom =
    target.handle === "start" ? target.bottom : target.bottom + delta.y;

  return { x, top, bottom, valid: isLegalRail(x, top, bottom) };
}

/**
 * Pointer and keyboard state for the canvas: view transform, pan and zoom
 * gestures, the snapped pointer position, the single selection, the active
 * tool, drags, and the wire route being drawn. Completed actions are reported
 * as intents. It knows nothing about PixiJS, the DOM, or React, so it is
 * tested directly.
 *
 * The view fits the circuit until the user pans or zooms; after that, resizes
 * and edits keep the user's view until `fitToCircuit` is called.
 */
export class CanvasInteraction {
  private currentView: ViewTransform = EMPTY_VIEW;
  private viewport: Viewport = { width: 0, height: 0 };
  private autoFit = true;
  private scene: SceneModel | null = null;
  private geometry: EditorGeometry = EMPTY_GEOMETRY;
  // The switches and push buttons a press operates; empty unless a run is on screen.
  private operable: readonly OperatingTarget[] = [];
  // The selection: an ordered set with no duplicates. The last member is the primary one.
  private selectedSet: SelectionTarget[] = [];
  private gesture: Gesture = { kind: "idle" };
  private panModifier = false;
  private pointer: GridPoint | null = null;
  // Last pointer position in canvas pixels, to re-snap after a view refit.
  private pointerScreen: ScenePoint | null = null;
  private currentTool: EditorTool = { kind: "select" };
  // The committed part of the wire being drawn; its last point is the last
  // waypoint. Null when no route is in progress.
  private route: GridPoint[] | null = null;
  private verticalFirst = false;
  // The first click of the rail tool: the x and one y of the rail being drawn.
  private railStart: GridPoint | null = null;
  private rejected: Rejection | null = null;
  // When the last touchpad scroll arrived, so a gesture keeps one kind (see `wheelKind`).
  private lastTouchpadAt: number | null = null;
  // The paste being placed; set exactly while the Paste tool is active.
  private pasting: PastePlacement | null = null;
  // The last press of the Select tool, to recognize a double press. Cleared by a drag, a tool
  // change and any press that is not a press of the Select tool.
  private lastPress: {
    readonly key: string;
    readonly pointerId: number;
    readonly time: number;
    readonly x: number;
    readonly y: number;
  } | null = null;

  constructor(
    private readonly onChange: (change: InteractionChange) => void = () => {},
    private readonly onIntent: (intent: InteractionIntent) => void = () => {},
  ) {}

  get tool(): EditorTool {
    return this.currentTool;
  }

  /** The primary selected object: the last one added. */
  private get selected(): SelectionTarget | null {
    return this.selectedSet[this.selectedSet.length - 1] ?? null;
  }

  get status(): EditorStatus {
    return {
      tool: this.currentTool,
      routing: this.route !== null,
      railStarted: this.railStart !== null,
      rejected: this.rejected,
      selection: this.selectedSet.length === 1 ? this.selectedSet[0]! : null,
      selections: this.selectedSet,
    };
  }

  /**
   * The rectangle being drawn, in grid units, or null. Nothing is selected until release.
   */
  get boxPreview(): {
    readonly minX: number;
    readonly minY: number;
    readonly maxX: number;
    readonly maxY: number;
  } | null {
    const gesture = this.gesture;
    if (gesture.kind !== "boxing") {
      return null;
    }

    return {
      minX: Math.min(gesture.start.x, gesture.current.x),
      minY: Math.min(gesture.start.y, gesture.current.y),
      maxX: Math.max(gesture.start.x, gesture.current.x),
      maxY: Math.max(gesture.start.y, gesture.current.y),
    };
  }

  /** The paste being placed as a whole, or null. */
  get pastePlacement(): PastePlacement | null {
    return this.pasting;
  }

  /** The paste being placed, with the move its preview shows now, or null. */
  get pastePreview(): {
    readonly schematic: ClipboardSchematic;
    readonly delta: GridPoint;
  } | null {
    return this.pasting
      ? { schematic: this.pasting.schematic, delta: this.pasting.delta }
      : null;
  }

  /** The drag in progress, or null. */
  get dragPreview(): DragPreview | null {
    const gesture = this.gesture;
    if (gesture.kind !== "dragging") {
      return null;
    }

    const { target, delta } = gesture;
    if (target.kind === "group") {
      return { kind: "group", targets: target.targets, delta };
    }
    if (target.kind === "component") {
      return { kind: "component", componentId: target.id, delta };
    }
    if (target.kind === "rail") {
      return {
        kind: "rail",
        railId: target.id,
        handle: target.handle,
        ...draggedRail(target, delta),
      };
    }

    const to = { x: target.origin.x + delta.x, y: target.origin.y + delta.y };
    if (target.kind === "note") {
      return { kind: "note", id: target.id, to };
    }
    return target.kind === "vertex"
      ? { kind: "vertex", wireId: target.wireId, index: target.index, to }
      : {
          kind: "marker",
          marker: target.kind,
          id: target.id,
          to,
          valid: this.isMarkerTarget(target.kind, to),
        };
  }

  /**
   * The rail the next click of the rail tool would draw: a 20-unit line downward from the
   * pointer before the first click, then the line between the two clicks, ordered. `valid`
   * says whether a click would commit it. Null when the tool or the pointer is absent.
   */
  get railPreview(): {
    readonly x: number;
    readonly top: number;
    readonly bottom: number;
    readonly valid: boolean;
  } | null {
    if (this.currentTool.kind !== "rail" || !this.pointer) {
      return null;
    }

    const { x, top, bottom } = this.railStart
      ? {
          x: this.railStart.x,
          ...orderedExtent(this.railStart, {
            x: this.railStart.x,
            y: this.pointer.y,
          }),
        }
      : {
          x: this.pointer.x,
          top: this.pointer.y,
          bottom: this.pointer.y + DEFAULT_RAIL_LENGTH,
        };

    return { x, top, bottom, valid: isLegalRail(x, top, bottom) };
  }

  /** The wire being drawn, with the leg to the pointer; null when idle. */
  get routePreview(): GridPoint[] | null {
    if (!this.route) {
      return null;
    }

    return this.pointer
      ? extendRoute(this.route, this.pointer, this.verticalFirst)
      : [...this.route];
  }

  /** The last waypoint of the wire being drawn. */
  get routeAnchor(): GridPoint | null {
    return this.route?.[this.route.length - 1] ?? null;
  }

  get isDragging(): boolean {
    return this.gesture.kind === "dragging";
  }

  get view(): ViewTransform {
    return this.currentView;
  }

  /** The primary selected object, or null. */
  get selection(): SelectionTarget | null {
    return this.selected;
  }

  /** Every selected object, in the order they were added. */
  get selections(): readonly SelectionTarget[] {
    return this.selectedSet;
  }

  /** The snapped grid point under the pointer, or null off the canvas. */
  get pointerGridPoint(): GridPoint | null {
    return this.pointer;
  }

  get isPanning(): boolean {
    return this.gesture.kind === "panning";
  }

  get isPanModifierHeld(): boolean {
    return this.panModifier;
  }

  setViewport(viewport: Viewport): void {
    this.viewport = { width: viewport.width, height: viewport.height };

    if (this.autoFit) {
      this.fit();
    }
  }

  /**
   * Replaces the drawn scene and the geometry derived from the same
   * schematic; a selection whose object is gone is cleared.
   */
  setScene(scene: SceneModel, geometry: EditorGeometry = EMPTY_GEOMETRY): void {
    const first = this.scene === null;
    this.scene = scene;
    this.geometry = geometry;

    if (first && this.autoFit) {
      this.fit();
    }

    // A selection never refers to an object that is gone.
    const present = this.selectedSet.filter((target) =>
      sceneContains(scene, target),
    );
    if (present.length !== this.selectedSet.length) {
      this.selectedSet = present;
      this.onChange("selection");
    }
  }

  /**
   * Sets the devices a press operates. The host passes none while no run is on screen, and
   * a press then selects and moves a switch like any other part. A button that is held when
   * its area goes away is released.
   */
  setOperable(targets: readonly OperatingTarget[]): void {
    this.operable = targets;

    if (
      this.gesture.kind === "operating" &&
      !targets.some(
        (target) =>
          this.gesture.kind === "operating" &&
          target.componentId === this.gesture.target.componentId,
      )
    ) {
      this.cancelGesture();
    }
  }

  /** The host lost focus: a held push button must not stay pressed. */
  releaseOperated(): void {
    if (this.gesture.kind === "operating") {
      this.cancelGesture();
    }
  }

  /** Frames all schematic geometry and follows resizes until the next pan/zoom. */
  fitToCircuit(): void {
    this.autoFit = true;
    this.fit();
  }

  /** Pans so the center of `bounds` is at the center of the view; the zoom is kept. */
  centerOn(bounds: SceneModel["bounds"]): void {
    const { scale } = this.currentView;
    this.changeView({
      scale,
      offsetX:
        this.viewport.width / 2 - ((bounds.minX + bounds.maxX) / 2) * scale,
      offsetY:
        this.viewport.height / 2 - ((bounds.minY + bounds.maxY) / 2) * scale,
    });
    if (this.pointerScreen) {
      this.updatePointer(this.pointerScreen);
    }
  }

  fitToBounds(bounds: SceneModel["bounds"]): void {
    this.autoFit = false;
    this.changeView(fitView(bounds, this.viewport));
  }

  /** Selects `target` if it is drawn, or clears the selection with null. */
  select(target: SelectionTarget | null): void {
    const next =
      target && this.scene && sceneContains(this.scene, target)
        ? [{ kind: target.kind, id: target.id }]
        : [];

    this.setSelection(next);
  }

  /** Adds `target` to the selection, or removes it when it is already a member (Shift-click). */
  toggleSelection(target: SelectionTarget): void {
    if (!this.scene || !sceneContains(this.scene, target)) {
      return;
    }

    const member = this.selectedSet.some((item) => sameTarget(item, target));
    this.setSelection(
      member
        ? this.selectedSet.filter((item) => !sameTarget(item, target))
        : [...this.selectedSet, { kind: target.kind, id: target.id }],
    );
  }

  /**
   * Selects `targets` (the objects that are drawn, once each), replacing the selection or, with
   * `add`, joining it.
   */
  selectMany(targets: readonly SelectionTarget[], add = false): void {
    const next: SelectionTarget[] = add ? [...this.selectedSet] : [];
    for (const target of targets) {
      if (
        this.scene &&
        sceneContains(this.scene, target) &&
        !next.some((item) => sameTarget(item, target))
      ) {
        next.push({ kind: target.kind, id: target.id });
      }
    }

    this.setSelection(next);
  }

  /** Ctrl+A: every object that a rectangle could select. */
  selectAll(): void {
    if (this.scene) {
      this.selectMany(
        objectsInBox(this.scene, {
          minX: -Infinity,
          minY: -Infinity,
          maxX: Infinity,
          maxY: Infinity,
        }),
      );
    }
  }

  private setSelection(next: readonly SelectionTarget[]): void {
    if (
      next.length === this.selectedSet.length &&
      next.every((item, index) => sameTarget(item, this.selectedSet[index]!))
    ) {
      return;
    }

    this.selectedSet = [...next];
    this.onChange("selection");
  }

  /** Switches tools; any uncommitted gesture is canceled first. */
  setTool(tool: EditorTool): void {
    this.cancelGesture();
    this.currentTool = tool;
    this.lastPress = null;
    this.rejected = null;
    if (tool.kind !== "paste") {
      this.pasting = null;
    }
    if (tool.kind !== "select") {
      this.select(null);
    }
    this.onChange("tool");
  }

  /**
   * Starts placing a paste: the copy is drawn translucent, its top-left corner follows the
   * pointer once it moves, and a click or Enter commits it. Escape cancels it.
   */
  startPaste(placement: PastePlacement): void {
    this.setTool({ kind: "paste" });
    this.pasting = placement;
    this.onChange("preview");
  }

  /** Replaces the paste being placed (the host turned or mirrored it); the tool stays. */
  updatePaste(placement: PastePlacement): void {
    if (this.currentTool.kind !== "paste" || !this.pasting) {
      return;
    }
    this.pasting = placement;
    this.onChange("preview");
  }

  /** Enter: commits the paste where its preview is now. */
  commitPaste(): boolean {
    const pasting = this.pasting;
    if (this.currentTool.kind !== "paste" || !pasting) {
      return false;
    }

    this.pasting = null;
    this.setTool({ kind: "select" });
    this.onIntent({
      kind: "paste",
      schematic: pasting.schematic,
      delta: pasting.delta,
    });
    return true;
  }

  /** Ctrl+C, Ctrl+X, Ctrl+V and Ctrl+D; the host does the work (see `InteractionIntent`). */
  clipboard(action: ClipboardAction): void {
    if (this.gesture.kind !== "idle" || this.route) {
      return;
    }
    if (action === "paste") {
      this.onIntent({ kind: "clipboard", action, targets: [] });
      return;
    }
    if (this.selectedSet.length > 0) {
      this.onIntent({
        kind: "clipboard",
        action,
        targets: [...this.selectedSet],
      });
    }
  }

  /** Shift: new bends go vertical-first instead of horizontal-first. */
  setVerticalFirst(held: boolean): void {
    if (held !== this.verticalFirst) {
      this.verticalFirst = held;
      if (this.route) {
        this.onChange("preview");
      }
    }
  }

  /**
   * Returns true when a pan or a press on a draggable object starts, so the
   * caller captures the pointer.
   */
  pointerDown(pointer: CanvasPointer): boolean {
    this.noteShift(pointer);
    this.updatePointer(pointer);
    // A new press from the gesture's own pointer means its release was missed
    // (for example, released off the canvas without capture).
    this.endGesture(pointer.pointerId);

    if (this.gesture.kind !== "idle") {
      return false;
    }

    if (
      pointer.button === MIDDLE_BUTTON ||
      (pointer.button === LEFT_BUTTON && this.panModifier)
    ) {
      this.gesture = {
        kind: "panning",
        pointerId: pointer.pointerId,
        last: { x: pointer.x, y: pointer.y },
      };
      this.onChange("pointer");
      return true;
    }

    if (pointer.button !== LEFT_BUTTON) {
      return false;
    }

    const at = screenToGridPoint(pointer, this.currentView);

    if (this.currentTool.kind !== "select") {
      this.lastPress = null;
    }

    switch (this.currentTool.kind) {
      case "place":
        this.onIntent({
          kind: "place",
          typeId: this.currentTool.typeId,
          position: at,
          rotationDeg: this.currentTool.rotationDeg,
          ...(this.currentTool.mirrored === true ? { mirrored: true } : {}),
        });
        return false;
      case "wire":
        this.routeClick(at);
        return false;
      case "rail":
        this.railClick(at);
        return false;
      case "junction":
        if (this.geometry.isJunctionSpot(at)) {
          this.setRejected(null);
          this.onIntent({ kind: "addJunction", position: at });
        } else {
          this.setRejected("crossing");
        }
        return false;
      case "reference":
        if (
          this.geometry.isAttachment(at) &&
          !this.geometry.hasReferenceMarkerAt(at)
        ) {
          this.setRejected(null);
          this.onIntent({ kind: "addReferenceMarker", position: at });
        } else {
          this.setRejected("attachment");
        }
        return false;
      case "note":
        this.onIntent({ kind: "addNote", position: at });
        return false;
      case "terminal":
        if (this.geometry.isAttachment(at)) {
          this.setRejected(null);
          this.onIntent({ kind: "addTerminal", position: at });
        } else {
          this.setRejected("attachment");
        }
        return false;
      case "supplyTerminal": {
        // A selected terminal names the source the next one joins.
        const chosen = this.selectedSet.find(
          (target) => target.kind === "supplyTerminal",
        );
        const source =
          chosen === undefined ? null : parseTerminalOwnerId(chosen.id);
        this.onIntent({
          kind: "placeSupplyTerminal",
          terminal: this.currentTool.terminal,
          position: at,
          ...(source === null ? {} : { sourceId: source.sourceId }),
        });
        return false;
      }
      case "probe":
        this.onIntent({ kind: "probe", position: at });
        return false;
      case "paste":
        this.followPaste(at);
        this.commitPaste();
        return false;
      case "select":
        return this.selectPress(pointer, at);
    }
  }

  /** The paste's top-left corner goes to the pointer's grid point. */
  private followPaste(at: GridPoint): void {
    const pasting = this.pasting;
    if (
      pasting &&
      (pasting.delta.x !== at.x - pasting.anchor.x ||
        pasting.delta.y !== at.y - pasting.anchor.y)
    ) {
      this.pasting = {
        ...pasting,
        delta: { x: at.x - pasting.anchor.x, y: at.y - pasting.anchor.y },
      };
      this.onChange("preview");
    }
  }

  /** Select mode: pick an object and arm a drag when it can be dragged. */
  private selectPress(pointer: CanvasPointer, at: GridPoint): boolean {
    const exact = toGrid(pointer, this.currentView);
    const tolerance = HIT_TOLERANCE_PX / this.currentView.scale;

    // The handles of the selected wire sit above everything else.
    const vertex = this.vertexUnder(exact, tolerance);
    if (vertex) {
      return this.armDrag(pointer, at, vertex);
    }

    // So do the end handles of the selected rail (its line is picked in the usual order, so a
    // marker on the line stays directly selectable).
    const end = this.railEndUnder(exact, tolerance);
    if (end) {
      return this.armDrag(pointer, at, end);
    }

    const operated = operatingTargetAt(this.operable, exact, tolerance);
    if (operated) {
      // The second press of a double press on an operating area is ignored: a switch toggles
      // once and the editor does not open (stage 11, 5.3).
      if (this.isDoublePress(pointer, `operate:${operated.componentId}`)) {
        this.lastPress = null;
        return false;
      }
      this.rememberPress(pointer, `operate:${operated.componentId}`);
      return this.operate(pointer, operated);
    }

    const hit = this.scene ? hitTest(this.scene, exact, tolerance) : null;

    // Shift toggles an object in or out of the selection, and starts no drag. On empty canvas
    // it starts an additive rectangle.
    if (pointer.shiftKey === true) {
      this.lastPress = null;
      if (hit) {
        this.toggleSelection(hit);
        return false;
      }
      return this.startBox(pointer, exact, true);
    }

    // A press on a member of a selection of several keeps the selection and arms a drag of the
    // whole group; a click that does not drag then selects that one object.
    if (
      hit &&
      this.selectedSet.length > 1 &&
      this.selectedSet.some((item) => sameTarget(item, hit))
    ) {
      this.lastPress = null;
      return this.armDrag(pointer, at, {
        kind: "group",
        targets: [...this.selectedSet],
        pressed: hit,
      });
    }

    const hitKey = hit ? `${hit.kind}:${hit.id}` : null;
    const double =
      hit !== null &&
      (hit.kind === "component" ||
        hit.kind === "rail" ||
        hit.kind === "note") &&
      hitKey !== null &&
      this.isDoublePress(pointer, hitKey);

    this.select(hit);

    if (double && hit) {
      this.lastPress = null;
      this.onIntent({ kind: "openEditor", target: hit });
      return false;
    }
    if (hitKey !== null) {
      this.rememberPress(pointer, hitKey);
    } else {
      this.lastPress = null;
    }

    if (hit === null) {
      // Empty canvas: the selection is cleared by the press above; a drag draws a rectangle.
      return this.startBox(pointer, exact, false);
    }

    if (hit?.kind === "component") {
      return this.armDrag(pointer, at, { kind: "component", id: hit.id });
    }

    if (hit?.kind === "rail") {
      const line = this.railTarget(hit.id, "line");
      return line ? this.armDrag(pointer, at, line) : false;
    }

    if (
      hit?.kind === "junction" ||
      hit?.kind === "referenceMarker" ||
      hit?.kind === "note"
    ) {
      const origin = (
        hit.kind === "junction"
          ? this.geometry.junctions
          : hit.kind === "note"
            ? this.geometry.notes
            : this.geometry.referenceMarkers
      ).get(hit.id);

      return origin
        ? this.armDrag(pointer, at, { kind: hit.kind, id: hit.id, origin })
        : false;
    }

    return false;
  }

  private startBox(
    pointer: CanvasPointer,
    exact: ScenePoint,
    additive: boolean,
  ): boolean {
    this.gesture = {
      kind: "boxing",
      pointerId: pointer.pointerId,
      start: exact,
      current: exact,
      additive,
    };
    return true;
  }

  private rememberPress(pointer: CanvasPointer, key: string): void {
    this.lastPress =
      pointer.time === undefined
        ? null
        : {
            key,
            pointerId: pointer.pointerId,
            time: pointer.time,
            x: pointer.x,
            y: pointer.y,
          };
  }

  private isDoublePress(pointer: CanvasPointer, key: string): boolean {
    const last = this.lastPress;

    return (
      last !== null &&
      pointer.time !== undefined &&
      last.key === key &&
      last.pointerId === pointer.pointerId &&
      pointer.time - last.time <= DOUBLE_PRESS_MS &&
      pointer.time >= last.time &&
      Math.hypot(pointer.x - last.x, pointer.y - last.y) <= DOUBLE_PRESS_PX
    );
  }

  /**
   * Enter on the canvas: asks for the editor of the selected component or note. Nothing
   * happens for any other selection, or while a gesture or a route is in progress.
   */
  openEditorForSelection(): boolean {
    if (
      (this.selected?.kind !== "component" && this.selected?.kind !== "note") ||
      this.gesture.kind !== "idle" ||
      this.route !== null
    ) {
      return false;
    }

    this.onIntent({ kind: "openEditor", target: this.selected });
    return true;
  }

  /**
   * A press on a lever or an actuator. A switch toggles at once. A push button is pressed
   * now and released by the matching release, so the pointer is captured.
   */
  private operate(pointer: CanvasPointer, target: OperatingTarget): boolean {
    this.select({ kind: "component", id: target.componentId });

    if (target.kind !== "pushButton") {
      this.onIntent({
        kind: "operate",
        componentId: target.componentId,
        action: target.kind === "switch" ? "toggle" : "press",
      });
      return false;
    }

    this.gesture = {
      kind: "operating",
      pointerId: pointer.pointerId,
      target,
    };
    this.onIntent({
      kind: "operate",
      componentId: target.componentId,
      action: "press",
    });
    return true;
  }

  private vertexUnder(point: ScenePoint, tolerance: number): DragTarget | null {
    if (this.selected?.kind !== "wire") {
      return null;
    }

    const points = this.geometry.wires.get(this.selected.id);
    const index =
      points?.findIndex(
        (vertex) =>
          Math.hypot(vertex.x - point.x, vertex.y - point.y) <= tolerance,
      ) ?? -1;
    const origin = points?.[index];

    return origin
      ? { kind: "vertex", wireId: this.selected.id, index, origin }
      : null;
  }

  private railTarget(id: StableId, handle: RailHandle): RailDragTarget | null {
    const rail = this.geometry.rails.get(id);

    return rail
      ? {
          kind: "rail",
          id,
          handle,
          x: rail[0].x,
          top: rail[0].y,
          bottom: rail[1].y,
        }
      : null;
  }

  private railEndUnder(
    point: ScenePoint,
    tolerance: number,
  ): RailDragTarget | null {
    if (this.selected?.kind !== "rail") {
      return null;
    }

    const rail = this.geometry.rails.get(this.selected.id);
    const handle = rail
      ? railHandleAt({ start: rail[0], end: rail[1] }, point, tolerance)
      : null;

    return handle === "start" || handle === "end"
      ? this.railTarget(this.selected.id, handle)
      : null;
  }

  private armDrag(
    pointer: CanvasPointer,
    at: GridPoint,
    target: DragTarget,
  ): boolean {
    this.gesture = {
      kind: "pressing",
      pointerId: pointer.pointerId,
      target,
      start: at,
      delta: { x: 0, y: 0 },
    };
    return true;
  }

  /**
   * A click with the Wire tool: start a route, add a waypoint, or finish. A
   * pin or an existing conductor ends the route at that exact point, and so
   * does clicking the last waypoint again (a double-click).
   */
  private routeClick(at: GridPoint): void {
    if (!this.route) {
      this.route = [at];
      this.onChange("preview");
      this.onChange("tool");
      return;
    }

    const last = this.route[this.route.length - 1];
    if (!last || samePoint(last, at)) {
      this.commitRoute(this.route);
      return;
    }

    const path = extendRoute(this.route, at, this.verticalFirst);
    if (this.geometry.isAttachment(at)) {
      this.commitRoute(path);
      return;
    }

    this.route = path;
    this.onChange("preview");
  }

  /**
   * A click with the rail tool. The first fixes x and one y; the second chooses the other y at
   * that x and commits the ordered rail if its extent is legal. An illegal second click commits
   * nothing and the rail stays open for another try; Escape drops it.
   */
  private railClick(at: GridPoint): void {
    if (!this.railStart) {
      this.railStart = at;
      this.onChange("preview");
      this.onChange("tool");
      return;
    }

    const { x } = this.railStart;
    const { top, bottom } = orderedExtent(this.railStart, { x, y: at.y });
    if (!isLegalRail(x, top, bottom)) {
      return;
    }

    this.railStart = null;
    this.onChange("preview");
    this.onChange("tool");
    this.onIntent({ kind: "addRail", x, top, bottom });
  }

  /** Enter: finishes the route at the snapped pointer, a free point. */
  finishRoute(): void {
    if (!this.route) {
      return;
    }

    const last = this.route[this.route.length - 1];
    this.commitRoute(
      this.pointer && last && !samePoint(last, this.pointer)
        ? extendRoute(this.route, this.pointer, this.verticalFirst)
        : this.route,
    );
  }

  private commitRoute(path: readonly GridPoint[]): void {
    this.route = null;
    this.onChange("preview");
    this.onChange("tool");

    // A route that never left its start draws nothing.
    if (isValidWirePath(path)) {
      this.onIntent({ kind: "addWire", points: path });
    }
  }

  private isMarkerTarget(
    marker: "junction" | "referenceMarker",
    point: GridPoint,
  ): boolean {
    return marker === "junction"
      ? this.geometry.isJunctionSpot(point)
      : this.geometry.isAttachment(point) &&
          !this.geometry.hasReferenceMarkerAt(point);
  }

  private setRejected(rejected: Rejection | null): void {
    if (rejected !== this.rejected) {
      this.rejected = rejected;
      this.onChange("tool");
    }
  }

  private noteShift(pointer: CanvasPointer): void {
    if (pointer.shiftKey !== undefined) {
      this.setVerticalFirst(pointer.shiftKey);
    }
  }

  pointerMove(pointer: CanvasPointer): void {
    this.noteShift(pointer);

    if (
      this.gesture.kind === "panning" &&
      this.gesture.pointerId === pointer.pointerId
    ) {
      const { last } = this.gesture;
      this.gesture = { ...this.gesture, last: { x: pointer.x, y: pointer.y } };
      this.changeView(
        panBy(this.currentView, pointer.x - last.x, pointer.y - last.y),
      );
    }

    this.updatePointer(pointer);

    if (this.currentTool.kind === "paste" && this.pointer) {
      this.followPaste(this.pointer);
    }

    if (
      this.gesture.kind === "boxing" &&
      this.gesture.pointerId === pointer.pointerId
    ) {
      this.gesture = {
        ...this.gesture,
        current: toGrid(pointer, this.currentView),
      };
      this.onChange("preview");
      return;
    }

    if (
      this.gesture.kind === "operating" &&
      this.gesture.pointerId === pointer.pointerId
    ) {
      // Leaving the actuator while pressed releases the button.
      const { target } = this.gesture;
      const exact = toGrid(pointer, this.currentView);
      const tolerance = HIT_TOLERANCE_PX / this.currentView.scale;

      if (!operatingTargetAt([target], exact, tolerance)) {
        this.cancelGesture();
      }
      return;
    }

    if (
      (this.gesture.kind === "pressing" || this.gesture.kind === "dragging") &&
      this.gesture.pointerId === pointer.pointerId &&
      this.pointer
    ) {
      const delta = {
        x: this.pointer.x - this.gesture.start.x,
        y: this.pointer.y - this.gesture.start.y,
      };

      if (
        delta.x !== this.gesture.delta.x ||
        delta.y !== this.gesture.delta.y
      ) {
        this.gesture = { ...this.gesture, kind: "dragging", delta };
        // A press that became a drag is not the first half of a double press.
        this.lastPress = null;
        this.onChange("preview");
      }
    }
  }

  /**
   * Ends the gesture. A drag commits one snapped edit if it was released on a
   * valid target; anywhere else it is canceled.
   */
  pointerUp(pointer: CanvasPointer): void {
    this.updatePointer(pointer);

    const gesture = this.gesture;
    const preview = this.dragPreview;
    const box = this.boxPreview;
    this.endGesture(pointer.pointerId);

    if (
      gesture.kind === "boxing" &&
      gesture.pointerId === pointer.pointerId &&
      box &&
      this.scene
    ) {
      const tolerance = HIT_TOLERANCE_PX / this.currentView.scale;
      // A rectangle no bigger than a click selects nothing more than the click did.
      if (box.maxX - box.minX > tolerance || box.maxY - box.minY > tolerance) {
        this.selectMany(objectsInBox(this.scene, box), gesture.additive);
      }
      return;
    }

    if (
      gesture.kind === "pressing" &&
      gesture.pointerId === pointer.pointerId &&
      gesture.target.kind === "group"
    ) {
      // A click on a member of a selection of several, with no drag: just that object.
      this.select(gesture.target.pressed);
      return;
    }

    if (
      gesture.kind === "dragging" &&
      gesture.pointerId === pointer.pointerId &&
      preview &&
      (gesture.delta.x !== 0 || gesture.delta.y !== 0)
    ) {
      this.commitDrag(preview);
    }
  }

  private commitDrag(preview: DragPreview): void {
    switch (preview.kind) {
      case "group":
        this.onIntent({
          kind: "moveSelection",
          targets: preview.targets,
          delta: preview.delta,
        });
        return;
      case "component":
        this.onIntent({
          kind: "move",
          componentId: preview.componentId,
          delta: preview.delta,
        });
        return;
      case "vertex": {
        const points = this.geometry.wires.get(preview.wireId);
        const edited = points && moveVertex(points, preview.index, preview.to);
        if (points && edited && !samePath(edited, points)) {
          this.onIntent({
            kind: "editWire",
            wireId: preview.wireId,
            points: edited,
          });
        }
        return;
      }
      case "rail": {
        const rail = this.geometry.rails.get(preview.railId);
        if (
          preview.valid &&
          rail &&
          (rail[0].x !== preview.x ||
            rail[0].y !== preview.top ||
            rail[1].y !== preview.bottom)
        ) {
          this.onIntent({
            kind: "editRail",
            railId: preview.railId,
            x: preview.x,
            top: preview.top,
            bottom: preview.bottom,
          });
        }
        return;
      }
      case "note": {
        const origin = this.geometry.notes.get(preview.id);
        if (origin && !samePoint(origin, preview.to)) {
          this.onIntent({
            kind: "moveNote",
            id: preview.id,
            position: preview.to,
          });
        }
        return;
      }
      case "marker":
        if (preview.valid) {
          this.onIntent(
            preview.marker === "junction"
              ? { kind: "moveJunction", id: preview.id, position: preview.to }
              : {
                  kind: "moveReferenceMarker",
                  id: preview.id,
                  position: preview.to,
                },
          );
        }
        return;
    }
  }

  /**
   * The pointer was canceled or lost capture: end its gesture without
   * committing anything.
   */
  pointerCancel(pointerId: number): void {
    this.endGesture(pointerId);
  }

  /**
   * Escape cancels an uncommitted gesture or wire route; otherwise it returns
   * a placement or drawing tool to Select mode.
   */
  escape(): void {
    if (this.cancelGesture()) {
      return;
    }
    if (this.currentTool.kind !== "select") {
      this.setTool({ kind: "select" });
      return;
    }
    // Last, and only when nothing else was in the way: the selection.
    this.select(null);
  }

  /**
   * R (a quarter turn clockwise) and Shift+R (a half turn): rotate the placement preview, or
   * the selection as a whole about its pivot (stage 16 contract, section 5.1).
   */
  rotate(turn: "quarter" | "half" = "quarter"): void {
    if (this.currentTool.kind === "paste") {
      this.turnPaste(turn);
      return;
    }

    if (this.currentTool.kind === "place") {
      this.currentTool = {
        ...this.currentTool,
        rotationDeg: ((this.currentTool.rotationDeg +
          (turn === "half" ? 180 : 90)) %
          360) as Rotation,
      };
      this.onChange("tool");
      return;
    }

    this.turnSelection(turn);
  }

  /**
   * M: mirrors the placement preview, or the selection about the vertical axis of its pivot
   * (section 5.2). A part placed from the preview comes out as the preview shows it.
   */
  mirror(): void {
    if (this.currentTool.kind === "paste") {
      this.turnPaste("mirror");
      return;
    }

    if (this.currentTool.kind === "place") {
      this.currentTool = {
        ...this.currentTool,
        mirrored: this.currentTool.mirrored !== true,
      };
      this.onChange("tool");
      return;
    }

    this.turnSelection("mirror");
  }

  /** A turn of the paste being placed: the host turns the copy and answers with `updatePaste`. */
  private turnPaste(turn: SelectionTurn): void {
    if (this.pasting) {
      this.onIntent({ kind: "turnPaste", turn });
    }
  }

  private turnSelection(turn: SelectionTurn): void {
    if (
      this.gesture.kind !== "idle" ||
      this.route ||
      this.selectedSet.length === 0
    ) {
      return;
    }

    // A quarter turn of one part about its own origin is the ordinary rotation of that part.
    if (
      turn === "quarter" &&
      this.selectedSet.length === 1 &&
      this.selected?.kind === "component"
    ) {
      this.onIntent({ kind: "rotate", componentId: this.selected.id });
      return;
    }

    this.onIntent({
      kind: "turnSelection",
      targets: [...this.selectedSet],
      turn,
    });
  }

  /** Delete or Backspace: removes the selected objects, as one history entry. */
  deleteSelection(): void {
    if (this.gesture.kind !== "idle" || this.route || this.selected === null) {
      return;
    }

    this.onIntent(
      this.selectedSet.length === 1
        ? { kind: "delete", target: this.selected }
        : { kind: "deleteSelection", targets: [...this.selectedSet] },
    );
  }

  /**
   * An arrow key: moves the selection by `delta` grid units, as one history entry. Does nothing
   * while a gesture or a route is in progress.
   */
  moveSelectionBy(delta: GridPoint): void {
    if (
      this.gesture.kind === "idle" &&
      !this.route &&
      this.selectedSet.length > 0
    ) {
      this.onIntent({
        kind: "moveSelection",
        targets: [...this.selectedSet],
        delta,
      });
    }
  }

  /** Undo during an uncommitted gesture only cancels that gesture. */
  undo(): void {
    if (!this.cancelGesture()) {
      this.onIntent({ kind: "undo" });
    }
  }

  /** Like undo, redo first cancels an uncommitted gesture. */
  redo(): void {
    if (!this.cancelGesture()) {
      this.onIntent({ kind: "redo" });
    }
  }

  pointerLeave(): void {
    this.releaseOperated();
    this.pointerScreen = null;
    if (this.pointer !== null) {
      this.pointer = null;
      this.onChange("pointer");
    }
  }

  /**
   * A pinch zooms around the pointer, a two-finger touchpad scroll pans, and a mouse wheel
   * zooms around the pointer.
   */
  wheel(wheel: CanvasWheel): void {
    const kind = wheelKind(wheel, this.lastTouchpadAt);
    if (kind === "pinch") {
      this.lastTouchpadAt = wheel.timeStamp ?? this.lastTouchpadAt;
      const pinch = Math.exp(-wheel.deltaY * PINCH_ZOOM_PER_PIXEL);
      this.changeView(zoomAt(this.currentView, wheel, pinch));
      return;
    }
    if (kind === "touchpad") {
      this.lastTouchpadAt = wheel.timeStamp ?? this.lastTouchpadAt;
      this.changeView(
        panBy(this.currentView, -(wheel.deltaX ?? 0), -wheel.deltaY),
      );
      return;
    }

    const unit =
      wheel.deltaMode === 1
        ? WHEEL_LINE_PX
        : wheel.deltaMode === 2
          ? Math.max(this.viewport.height, WHEEL_LINE_PX)
          : 1;
    const factor = Math.exp(-wheel.deltaY * unit * WHEEL_ZOOM_PER_PIXEL);

    this.changeView(zoomAt(this.currentView, wheel, factor));
  }

  /** Space held: a left-button drag pans instead of selecting. */
  setPanModifier(held: boolean): void {
    this.panModifier = held;
  }

  private endGesture(pointerId: number): void {
    if (this.gesture.kind !== "idle" && this.gesture.pointerId === pointerId) {
      this.cancelGesture();
    }
  }

  /**
   * Drops the pointer gesture, or else the wire route, without committing.
   * Returns true if there was one.
   */
  private cancelGesture(): boolean {
    const previous = this.gesture;
    if (previous.kind === "idle") {
      if (!this.route && !this.railStart) {
        return false;
      }

      this.route = null;
      this.railStart = null;
      this.onChange("preview");
      this.onChange("tool");
      return true;
    }

    this.gesture = { kind: "idle" };
    if (previous.kind === "operating") {
      // Every way a press can end releases the button: pointer up, leaving the actuator,
      // cancel, lost capture, losing focus, and Escape.
      this.onIntent({
        kind: "operate",
        componentId: previous.target.componentId,
        action: "release",
      });
    }
    if (previous.kind === "dragging" || previous.kind === "boxing") {
      this.onChange("preview");
    }
    this.onChange("pointer");
    return true;
  }

  private fit(): void {
    this.currentView = this.scene
      ? fitView(this.scene.bounds, this.viewport)
      : EMPTY_VIEW;
    this.onChange("view");

    if (this.pointerScreen) {
      this.updatePointer(this.pointerScreen);
    }
  }

  private changeView(view: ViewTransform): void {
    if (
      view.scale === this.currentView.scale &&
      view.offsetX === this.currentView.offsetX &&
      view.offsetY === this.currentView.offsetY
    ) {
      return;
    }

    this.autoFit = false;
    this.currentView = view;
    this.onChange("view");
  }

  private updatePointer(position: ScenePoint): void {
    this.pointerScreen = { x: position.x, y: position.y };
    const next = screenToGridPoint(position, this.currentView);

    if (next.x !== this.pointer?.x || next.y !== this.pointer?.y) {
      this.pointer = next;
      this.onChange("pointer");
      // A refused click stays explained only until the pointer moves on.
      this.setRejected(null);
    }
  }
}
