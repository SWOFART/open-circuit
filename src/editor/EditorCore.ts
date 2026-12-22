// The Tauri CSP forbids `unsafe-eval`, and by default PixiJS builds its shader
// helpers with `new Function`. This module provides eval-free replacements and
// must be imported before the first `Application` is created.
import { ReadingsThrottle } from "./readingsThrottle";
import "pixi.js/unsafe-eval";
import { Application, Container, Graphics, Text } from "pixi.js";
import type { ComponentTypeId } from "../generated/ComponentTypeId";
import type { GridPoint } from "../generated/GridPoint";
import type { DeviceState } from "../generated/DeviceState";
import type { Schematic } from "../generated/Schematic";
import { sheetBounds } from "./sheetRules";
import type { StableId } from "../generated/StableId";
import { symbolTextPixels, symbols, type SymbolRegistry } from "../symbols";
import { colorNumber, THEMES, type ThemeTokens } from "../theme/tokens";
import { bindCanvasInput, type CanvasInputBinding } from "./canvasInput";
import {
  clipboardBounds,
  clipboardDrawing,
  PASTE_OFFSET,
  pasteAnchor,
  translateClipboard,
  type ClipboardSchematic,
} from "./clipboard";
import {
  commandForIntent,
  dragPreviewSchematic,
  placementPreviewSchematic,
  type EditorCommand,
} from "./commands";
import {
  analyzeGeometry,
  EMPTY_GEOMETRY,
  type EditorGeometry,
} from "./connectivity";
import type { SelectionTarget } from "./hitTest";
import { linkedCoil } from "./linkedControls";
import { operatingTargets } from "./operate";
import { turnPastePlacement } from "./pasteTurn";
import { advanceMotorAngle, type RotationDirection } from "./motorRotation";
import {
  CanvasInteraction,
  type ClipboardAction,
  type EditorStatus,
  type EditorTool,
  type InteractionChange,
  type InteractionIntent,
  type OperateAction,
} from "./interaction";
import {
  boundsOf,
  buildScene,
  JUNCTION_RADIUS,
  referenceMarkerShapes,
  type SceneModel,
  type SceneShape,
} from "./scene";
import { shapeColor } from "./shapeColor";
import { screenToGridPoint, toScreen, type ViewTransform } from "./view";

/** The canvas colors, from the theme's tokens: numbers for strokes, strings for text. */
interface CanvasColors {
  readonly background: string;
  readonly grid: number;
  readonly wire: number;
  readonly wireEnergized: number;
  readonly rail: number;
  readonly symbol: number;
  readonly reference: number;
  readonly junction: number;
  readonly label: string;
  readonly selected: number;
  readonly selectedLabel: string;
  readonly detached: number;
  readonly flagged: number;
  readonly cursor: number;
  readonly preview: number;
  readonly probeFirst: number;
  readonly probeSecond: number;
}

function canvasColors(tokens: ThemeTokens): CanvasColors {
  return {
    background: tokens["canvas-background"],
    grid: colorNumber(tokens["canvas-grid"]),
    wire: colorNumber(tokens["canvas-wire"]),
    wireEnergized: colorNumber(tokens["canvas-wire-energized"]),
    rail: colorNumber(tokens["canvas-rail"]),
    symbol: colorNumber(tokens["canvas-symbol"]),
    reference: colorNumber(tokens["canvas-reference"]),
    junction: colorNumber(tokens["canvas-junction"]),
    label: tokens["canvas-label"],
    selected: colorNumber(tokens["canvas-selected"]),
    selectedLabel: tokens["canvas-selected-label"],
    detached: colorNumber(tokens["canvas-detached"]),
    flagged: colorNumber(tokens["canvas-flagged"]),
    cursor: colorNumber(tokens["canvas-cursor"]),
    preview: colorNumber(tokens["canvas-preview"]),
    probeFirst: colorNumber(tokens["canvas-probe-first"]),
    probeSecond: colorNumber(tokens["canvas-probe-second"]),
  };
}

const STROKE_WIDTH_PX = 2;
const SELECTED_STROKE_WIDTH_PX = 3;
// An energized wire is thicker as well as coloured, so the state never rests on colour alone.
const ENERGIZED_STROKE_WIDTH_PX = 3.5;
const GRID_MIN_SPACING_PX = 10;
const CURSOR_ARM_PX = 5;
const PREVIEW_ALPHA = 0.6;
const HANDLE_HALF_PX = 4;
const RING_RADIUS_PX = 7;
// Never stored: the reference preview is drawn, not added to the document.
const PREVIEW_OWNER = {
  kind: "referenceMarker",
  id: "00000000-0000-4000-8000-000000000000",
} as const;

/** How the editor reports document operations and tool changes. */
/** The editing commands that the menu bar runs on the selection. */
export type MenuEditCommand =
  | "cut"
  | "copy"
  | "paste"
  | "duplicate"
  | "delete"
  | "selectAll"
  | "rotate"
  | "rotateHalf"
  | "mirror";

export interface EditorHost {
  onCommand(command: EditorCommand): void;
  onProbe?(position: GridPoint): void;
  /**
   * Copy, cut, paste or duplicate was asked for, with the selection at that moment. The host
   * owns the system clipboard and answers with `startPaste` or a command.
   */
  onClipboard?(
    action: ClipboardAction,
    targets: readonly SelectionTarget[],
  ): void;
  /** The tool, an unfinished wire route, or a refused click changed. */
  onStatusChange?(status: EditorStatus): void;
  /**
   * The user toggled a switch, or pressed or released a push button. The host sends the
   * position to the Engine: the editor never decides what conducts.
   */
  onOperate?(componentId: StableId, action: OperateAction): void;
  /**
   * A double press or Enter asked for the editor of a component or a rail. `anchor` is the
   * object's position in canvas pixels, to place the editor next to it.
   */
  onOpenEditor?(
    target: SelectionTarget,
    anchor: { readonly x: number; readonly y: number } | null,
  ): void;
}

/**
 * Plain TypeScript/PixiJS editor surface. It must not import React: panels
 * talk to it only through the public methods below and the host callbacks.
 */
export class EditorCore {
  private readonly application = new Application();
  private readonly content = new Container();
  private readonly motorOverlay = new Graphics();
  private readonly overlay = new Graphics();
  private readonly interaction: CanvasInteraction;
  private destroyed = false;
  private initialized = false;
  private schematic: Schematic | null = null;
  private labels: ReadonlyMap<StableId, string> | undefined;
  /** Drawing objects that diagnostics name; drawn as warnings. */
  private flaggedObjects: ReadonlySet<StableId> = new Set();
  // The device states of the run on screen; an empty map draws every part at rest.
  private deviceStates: ReadonlyMap<StableId, DeviceState> = new Map();
  private deviceStatesKey = "";
  /** The wires the Engine reports as energized; empty draws every wire normally. */
  private energizedWires: ReadonlySet<StableId> = new Set();
  private readings: ReadonlyMap<StableId, string> = new Map();
  private readonly readingsThrottle = new ReadingsThrottle((readings) =>
    this.applyReadings(readings),
  );
  private operable = false;
  private probeMarkers: readonly (GridPoint | null)[] = [];
  private readonly motorRings = new Map<
    StableId,
    Extract<SceneShape, { kind: "circle" }>
  >();
  private motorDirections: ReadonlyMap<StableId, RotationDirection> = new Map();
  private readonly motorAngles = new Map<StableId, number>();
  private motorRun: StableId | null = null;
  private motorPaused = true;
  private motorOverlayStale = true;
  private motionPreference: MediaQueryList | null = null;
  // Pixi follows only the window's resize; a panel that changes the canvas's room needs this.
  private containerObserver: ResizeObserver | null = null;
  private reducedMotion = false;
  private scene: SceneModel | null = null;
  private geometry: EditorGeometry = EMPTY_GEOMETRY;
  private contentStale = true;
  private overlayStale = true;
  private input: CanvasInputBinding | null = null;
  // A selection asked for before the scene contained the object; applied by the next scene.
  private pendingSelection: readonly SelectionTarget[] | null = null;
  // The colors of the theme in force; the dark theme until the host says otherwise.
  private colors: CanvasColors = canvasColors(THEMES.dark);

  constructor(
    private readonly host: EditorHost,
    private registry: SymbolRegistry = symbols,
  ) {
    this.interaction = new CanvasInteraction(
      this.handleInteractionChange,
      this.handleIntent,
    );
  }

  async mount(container: HTMLElement): Promise<void> {
    try {
      await this.application.init({
        antialias: true,
        autoDensity: true,
        background: this.colors.background,
        resolution: window.devicePixelRatio || 1,
        resizeTo: container,
      });
    } catch (error) {
      if (!this.destroyed) {
        throw error;
      }
      return;
    }

    if (this.destroyed) {
      this.application.destroy({ removeView: true });
      return;
    }

    this.initialized = true;
    // Focusable so the keyboard can return to the canvas (the drawer's Shift+Enter, Escape).
    this.application.canvas.tabIndex = 0;
    this.application.canvas.setAttribute("aria-label", "Circuit canvas");
    container.appendChild(this.application.canvas);
    this.application.stage.addChild(
      this.content,
      this.motorOverlay,
      this.overlay,
    );
    this.motionPreference = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    );
    this.application.renderer.on("resize", this.handleResize);
    if (typeof ResizeObserver !== "undefined") {
      this.containerObserver = new ResizeObserver(() =>
        this.application.queueResize(),
      );
      this.containerObserver.observe(container);
    }
    // Pixi renders every frame by default; the canvas is painted only when `flush` redraws it.
    this.application.ticker.remove(this.application.render, this.application);
    this.application.ticker.add(this.flush);
    this.input = bindCanvasInput(
      this.application.canvas,
      this.interaction,
      window,
    );
    this.interaction.setViewport(this.application.screen);
    this.flush();
  }

  /** Shows `schematic`; `labels` maps component IDs to display names. */
  setSchematic(
    schematic: Schematic,
    labels?: ReadonlyMap<StableId, string>,
  ): void {
    this.schematic = schematic;
    this.labels = labels;
    this.geometry = analyzeGeometry(schematic, this.registry);
    this.scene = buildScene(schematic, this.registry, {
      labels,
      geometry: this.geometry,
      states: this.deviceStates,
      flaggedObjects: this.flaggedObjects,
      energizedWires: this.energizedWires,
      readings: this.readings,
    });
    this.interaction.setScene(this.scene, this.geometry);
    if (this.pendingSelection) {
      const pending = this.pendingSelection;
      this.pendingSelection = null;
      this.interaction.selectMany(pending);
    }
    this.syncOperable();
    this.contentStale = true;
    this.overlayStale = true;
  }

  /** The accepted run's signed motor directions. New runs start a fresh visual phase. */
  setMotorDirections(
    run: StableId | null,
    directions: ReadonlyMap<StableId, RotationDirection>,
    paused: boolean,
  ): void {
    if (
      this.motorRun === run &&
      this.motorPaused === paused &&
      this.motorDirections.size === directions.size &&
      [...directions].every(
        ([id, direction]) => this.motorDirections.get(id) === direction,
      )
    )
      return;
    if (this.motorRun !== run) {
      this.motorAngles.clear();
      this.motorRun = run;
    }
    for (const id of this.motorDirections.keys()) {
      if (!directions.has(id)) this.motorAngles.delete(id);
    }
    this.motorDirections = directions;
    this.motorPaused = paused;
    this.motorOverlayStale = true;
  }

  /** Redraws the current document using the selected schematic notation. */
  setSymbolRegistry(registry: SymbolRegistry): void {
    if (this.registry === registry) return;
    this.registry = registry;
    if (this.schematic) this.setSchematic(this.schematic, this.labels);
  }

  /**
   * Draws with the colors of a theme (stage 16 contract, section 8). Switching redraws what is
   * on screen; it changes no document and restarts nothing.
   */
  setTheme(tokens: ThemeTokens): void {
    this.colors = canvasColors(tokens);
    if (this.initialized && !this.destroyed) {
      this.application.renderer.background.color = this.colors.background;
    }
    this.contentStale = true;
    this.overlayStale = true;
  }

  /** Marks the drawing objects that the Engine's diagnostics name; an empty set clears the marks. */
  setFlaggedObjects(ids: ReadonlySet<StableId>): void {
    const same =
      ids.size === this.flaggedObjects.size &&
      [...ids].every((id) => this.flaggedObjects.has(id));

    if (same) {
      return;
    }

    this.flaggedObjects = ids;

    if (this.schematic) {
      this.scene = buildScene(this.schematic, this.registry, {
        labels: this.labels,
        geometry: this.geometry,
        states: this.deviceStates,
        flaggedObjects: this.flaggedObjects,
        energizedWires: this.energizedWires,
        readings: this.readings,
      });
      this.interaction.setScene(this.scene, this.geometry);
      this.contentStale = true;
    }
  }

  /** Marks the wires the Engine reports as energized; an empty set draws every wire normally. */
  setEnergizedWires(ids: ReadonlySet<StableId>): void {
    const same =
      ids.size === this.energizedWires.size &&
      [...ids].every((id) => this.energizedWires.has(id));

    if (same) {
      return;
    }

    this.energizedWires = ids;

    if (this.schematic) {
      this.scene = buildScene(this.schematic, this.registry, {
        labels: this.labels,
        geometry: this.geometry,
        states: this.deviceStates,
        flaggedObjects: this.flaggedObjects,
        energizedWires: this.energizedWires,
        readings: this.readings,
      });
      this.interaction.setScene(this.scene, this.geometry);
      this.contentStale = true;
    }
  }

  /** Shows the readings of the meters, a few times a second while they change. */
  setReadings(readings: ReadonlyMap<StableId, string>): void {
    this.readingsThrottle.push(readings);
  }

  private applyReadings(next: ReadonlyMap<StableId, string>): boolean {
    if (this.destroyed) return false;

    const same =
      next.size === this.readings.size &&
      [...next].every(([id, text]) => this.readings.get(id) === text);

    if (same) {
      return false;
    }

    this.readings = next;

    if (this.schematic) {
      this.scene = buildScene(this.schematic, this.registry, {
        labels: this.labels,
        geometry: this.geometry,
        states: this.deviceStates,
        flaggedObjects: this.flaggedObjects,
        energizedWires: this.energizedWires,
        readings: this.readings,
      });
      this.interaction.setScene(this.scene, this.geometry);
      this.contentStale = true;
    }
    return true;
  }

  /**
   * Shows the discrete states the Engine reported for the run on screen (none draws every
   * part at rest), and says whether a press operates a switch or a push button: it does
   * only while a run is on screen. Redraws only when a state changed.
   */
  setRunState(states: readonly DeviceState[] | null, operable: boolean): void {
    const next = new Map<StableId, DeviceState>(
      (states ?? []).map((state) => [state.componentId, state]),
    );
    const key = JSON.stringify([...next.values()]);

    if (key !== this.deviceStatesKey) {
      this.deviceStatesKey = key;
      this.deviceStates = next;

      if (this.schematic) {
        this.scene = buildScene(this.schematic, this.registry, {
          labels: this.labels,
          geometry: this.geometry,
          states: this.deviceStates,
          flaggedObjects: this.flaggedObjects,
          energizedWires: this.energizedWires,
          readings: this.readings,
        });
        this.interaction.setScene(this.scene, this.geometry);
        this.contentStale = true;
      }
    }

    if (operable !== this.operable) {
      this.operable = operable;
      this.syncOperable();
    }
  }

  private syncOperable(): void {
    this.interaction.setOperable(
      this.operable && this.schematic
        ? operatingTargets(this.schematic, this.registry)
        : [],
    );
  }

  /** Draws session probe targets without editing the schematic. */
  setProbeMarkers(positions: readonly (GridPoint | null)[]): void {
    this.probeMarkers = positions;
    this.overlayStale = true;
  }

  /** Selects the active canvas tool. */
  setTool(tool: EditorTool): void {
    this.interaction.setTool(tool);
  }

  /**
   * Runs an editing command of the menu bar on the selection, as its key does on the canvas
   * (src/editor/canvasInput.ts).
   */
  runEditCommand(command: MenuEditCommand): void {
    switch (command) {
      case "cut":
      case "copy":
      case "paste":
      case "duplicate":
        this.interaction.clipboard(command);
        break;
      case "delete":
        this.interaction.deleteSelection();
        break;
      case "selectAll":
        this.interaction.selectAll();
        break;
      case "rotate":
        this.interaction.rotate("quarter");
        break;
      case "rotateHalf":
        this.interaction.rotate("half");
        break;
      case "mirror":
        this.interaction.mirror();
        break;
    }
  }

  /**
   * Places one part with the catalog defaults at the grid point under the client position
   * (a pointer drop) or, with no position, at the center of the visible canvas. This is the
   * ordinary placement command; the active tool is not changed. Returns false when nothing
   * was placed (the canvas is not ready, or the position is outside it).
   */
  placeAt(
    typeId: ComponentTypeId,
    client?: { readonly x: number; readonly y: number },
  ): boolean {
    if (!this.initialized || this.destroyed || !this.schematic) {
      return false;
    }

    const { width, height } = this.application.screen;
    let point = { x: width / 2, y: height / 2 };

    if (client) {
      const rect = this.application.canvas.getBoundingClientRect();
      point = { x: client.x - rect.left, y: client.y - rect.top };

      if (point.x < 0 || point.y < 0 || point.x > width || point.y > height) {
        return false;
      }
    }

    this.handleIntent({
      kind: "place",
      typeId,
      position: screenToGridPoint(point, this.interaction.view),
      rotationDeg: 0,
    });
    return true;
  }

  /** Moves the keyboard focus to the canvas. */
  focusCanvas(): void {
    if (this.initialized && !this.destroyed) {
      this.application.canvas.focus({ preventScroll: true });
    }
  }

  /** Frames the whole circuit, as on startup. */
  /** Selects an object of the drawing, for a panel that lists them; null clears. */
  select(target: SelectionTarget | null): void {
    this.interaction.select(target);

    // An object added by the command of this same turn is not in the scene until the next
    // `setSchematic`, which then completes the selection.
    this.pendingSelection =
      target !== null &&
      (this.interaction.selection?.kind !== target.kind ||
        this.interaction.selection?.id !== target.id)
        ? [target]
        : null;
  }

  /** Selects several objects, such as the ones a paste just added; null clears. */
  selectMany(targets: readonly SelectionTarget[]): void {
    this.interaction.selectMany(targets);

    // Objects added by the command of this same turn join the selection with the next scene.
    this.pendingSelection =
      targets.length > this.interaction.selections.length ? targets : null;
  }

  /** Whether the document still holds an object with each of these IDs. */
  private holdsAll(schematic: ClipboardSchematic): boolean {
    const here = this.schematic;
    if (!here) return false;
    const has = (list: readonly { readonly id: StableId }[], id: StableId) =>
      list.some((item) => item.id === id);
    return (
      schematic.components.every(({ id }) => has(here.components, id)) &&
      schematic.wires.every(({ id }) => has(here.wires, id)) &&
      schematic.junctions.every(({ id }) => has(here.junctions, id)) &&
      schematic.referenceMarkers.every(({ id }) =>
        has(here.referenceMarkers, id),
      ) &&
      schematic.rails.every(({ id }) => has(here.rails, id)) &&
      schematic.notes.every(({ id }) => has(here.documentation.notes, id))
    );
  }

  /**
   * Starts placing a paste (contract section 4.4): a translucent preview whose top-left corner
   * follows the pointer; a click or Enter commits it, Escape cancels. It first shows offset
   * (+2, +2) from its source when the source is still in the document, and centered in the view
   * otherwise. Returns false when there is nothing to place.
   */
  startPaste(schematic: ClipboardSchematic): boolean {
    const bounds = clipboardBounds(schematic, this.registry);
    if (!this.initialized || this.destroyed || !bounds) {
      return false;
    }

    let delta: GridPoint = PASTE_OFFSET;
    if (!this.holdsAll(schematic)) {
      const { width, height } = this.application.screen;
      const center = screenToGridPoint(
        { x: width / 2, y: height / 2 },
        this.interaction.view,
      );
      delta = {
        x: center.x - Math.round((bounds.minX + bounds.maxX) / 2),
        y: center.y - Math.round((bounds.minY + bounds.maxY) / 2),
      };
    }

    this.interaction.startPaste({
      schematic,
      anchor: pasteAnchor(bounds),
      delta,
    });
    this.focusCanvas();
    return true;
  }

  /**
   * Selects one object and centers the view on it, keeping the zoom (canvas search). Returns
   * false when the drawing has no such object.
   */
  reveal(target: SelectionTarget): boolean {
    const shapes = (this.scene?.shapes ?? []).filter(
      (shape) =>
        shape.owner.kind === target.kind && shape.owner.id === target.id,
    );
    if (shapes.length === 0) {
      return false;
    }

    this.select(target);
    this.interaction.centerOn(boundsOf(shapes));
    return true;
  }

  fitToCircuit(): void {
    this.interaction.fitToCircuit();
  }

  fitToBounds(bounds: SceneModel["bounds"]): void {
    this.interaction.fitToBounds(bounds);
  }

  destroy(): void {
    this.destroyed = true;
    this.readingsThrottle.dispose();
    this.input?.dispose();
    this.input = null;

    this.containerObserver?.disconnect();
    this.containerObserver = null;

    if (this.initialized) {
      this.application.ticker.remove(this.flush);
      this.application.renderer.off("resize", this.handleResize);
      this.clearContent();
      this.application.destroy({ removeView: true }, { children: true });
      this.initialized = false;
    }
  }

  private readonly handleInteractionChange = (
    change: InteractionChange,
  ): void => {
    if (change === "tool") {
      this.input?.refreshCursor();
      this.host.onStatusChange?.(this.interaction.status);
      this.overlayStale = true;
      return;
    }
    if (change !== "pointer") {
      this.contentStale = true;
    }
    if (change === "selection") {
      this.host.onStatusChange?.(this.interaction.status);
    } else {
      this.overlayStale = true;
    }
  };

  private readonly handleIntent = (intent: InteractionIntent): void => {
    if (!this.schematic) {
      return;
    }

    if (intent.kind === "probe") {
      this.host.onProbe?.(intent.position);
      return;
    }

    if (intent.kind === "operate") {
      this.host.onOperate?.(intent.componentId, intent.action);
      return;
    }

    if (intent.kind === "openEditor") {
      const component =
        intent.target.kind === "component"
          ? this.schematic.components.find(({ id }) => id === intent.target.id)
          : undefined;
      this.host.onOpenEditor?.(
        intent.target,
        component ? toScreen(component.position, this.interaction.view) : null,
      );
      return;
    }

    if (intent.kind === "clipboard") {
      this.host.onClipboard?.(intent.action, intent.targets);
      return;
    }

    if (intent.kind === "turnPaste") {
      const placement = this.interaction.pastePlacement;
      const turned = placement
        ? turnPastePlacement(placement, intent.turn, this.registry)
        : null;
      if (turned) {
        this.interaction.updatePaste(turned);
      }
      return;
    }

    const command = commandForIntent(intent, this.schematic, this.registry);
    if (command) {
      this.host.onCommand(command);
    }
  };

  private readonly handleResize = (): void => {
    this.interaction.setViewport(this.application.screen);
    this.contentStale = true;
    this.overlayStale = true;
  };

  /** Redraws whatever changed; runs once per frame before Pixi renders. */
  private readonly flush = (): void => {
    if (!this.initialized || this.destroyed) {
      return;
    }

    let changed = false;
    if (this.contentStale) {
      changed = true;
      this.contentStale = false;
      this.drawContent();
      this.motorOverlayStale = true;
    }

    if (this.overlayStale) {
      changed = true;
      this.overlayStale = false;
      this.drawOverlay();
    }

    const reduced = this.motionPreference?.matches ?? false;
    const moving =
      !reduced && !this.motorPaused && this.motorDirections.size > 0;
    if (this.motorOverlayStale || moving || this.reducedMotion !== reduced) {
      changed = true;
      this.reducedMotion = reduced;
      this.motorOverlayStale = false;
      this.drawMotorMarkers(moving ? this.application.ticker.deltaMS : 0);
    }

    if (changed) {
      this.application.render();
    }
  };

  private clearContent(): void {
    for (const child of this.content.removeChildren()) {
      child.destroy();
    }
  }

  private drawContent(): void {
    this.clearContent();
    this.motorRings.clear();

    const { width, height } = this.application.screen;
    const view = this.interaction.view;
    const selection = this.interaction.selection;
    const selections = this.interaction.selections;
    const drag = this.interaction.dragPreview;

    // During a drag the drawing shows where the release would leave it.
    let shown = this.schematic;
    let scene = this.scene;
    let geometry = this.geometry;
    if (drag && this.schematic) {
      shown = dragPreviewSchematic(this.schematic, drag, this.registry);
      geometry = analyzeGeometry(shown, this.registry);
      scene = buildScene(shown, this.registry, {
        labels: this.labels,
        geometry,
        states: this.deviceStates,
        flaggedObjects: this.flaggedObjects,
        energizedWires: this.energizedWires,
        readings: this.readings,
      });
    }

    this.content.addChild(this.drawGrid(width, height, view));

    if (shown?.documentation.sheets.length) {
      const frames = new Graphics();
      for (const sheet of shown.documentation.sheets) {
        const bounds = sheetBounds(sheet);
        const first = toScreen({ x: bounds.minX, y: bounds.minY }, view);
        const last = toScreen({ x: bounds.maxX, y: bounds.maxY }, view);
        frames
          .rect(first.x, first.y, last.x - first.x, last.y - first.y)
          .stroke({ color: this.colors.preview, width: 1, alpha: 0.65 });
      }
      this.content.addChild(frames);
    }

    if (scene) {
      const parts = shown?.components ?? [];
      const selectedPart =
        selection?.kind === "component"
          ? parts.find((part) => part.id === selection.id)
          : undefined;
      const driver = selectedPart && linkedCoil(selectedPart);
      const linkedIds = new Set(
        driver
          ? parts
              .filter((part) => linkedCoil(part) === driver)
              .map((part) => part.id)
          : [],
      );
      const motorIds = new Set(
        shown?.components
          .filter(
            ({ typeId }) =>
              typeId === "pmdc_motor" ||
              typeId === "induction_motor_three_phase" ||
              typeId === "induction_motor_three_terminal",
          )
          .map(({ id }) => id),
      );
      for (const shape of scene.shapes) {
        if (
          shape.kind === "circle" &&
          shape.role === "symbol" &&
          motorIds.has(shape.owner.id) &&
          !this.motorRings.has(shape.owner.id)
        ) {
          this.motorRings.set(shape.owner.id, shape);
        }
        // Every member of the selection is highlighted; only the primary one has handles.
        const selected =
          (shape.owner.kind === "component" && linkedIds.has(shape.owner.id)) ||
          selections.some(
            (member) =>
              shape.owner.kind === member.kind && shape.owner.id === member.id,
          );
        this.content.addChild(this.drawShape(shape, view, selected));
      }

      for (const dot of scene.connectionDots) {
        this.content.addChild(this.drawDot(dot, view));
      }
    }

    // Drag handles of the selected wire, at the vertices as they are now.
    const handles =
      selection?.kind === "wire" && shown
        ? geometry.wires.get(selection.id)
        : selection?.kind === "rail" && shown
          ? geometry.rails.get(selection.id)
          : null;
    if (handles) {
      this.content.addChild(this.drawHandles(handles, view));
    }
  }

  private drawMotorMarkers(elapsedMs: number): void {
    this.motorOverlay.clear();
    const view = this.interaction.view;
    for (const [id, direction] of this.motorDirections) {
      const ring = this.motorRings.get(id);
      if (!ring) continue;
      const angle = advanceMotorAngle(
        this.motorAngles.get(id) ?? -Math.PI / 2,
        direction,
        elapsedMs,
      );
      this.motorAngles.set(id, angle);
      const phase = this.reducedMotion ? -Math.PI / 2 : angle;
      const cx = Math.cos(phase);
      const cy = Math.sin(phase);
      const radius = ring.radius * view.scale;
      const center = toScreen(ring.center, view);
      const x = center.x + radius * cx;
      const y = center.y + radius * cy;
      const dx = -cy * direction;
      const dy = cx * direction;
      this.motorOverlay
        .moveTo(x + dx * 5, y + dy * 5)
        .lineTo(x - dx * 3 + cx * 3, y - dy * 3 + cy * 3)
        .lineTo(x - dx * 3 - cx * 3, y - dy * 3 - cy * 3)
        .closePath()
        .fill(this.colors.preview);
    }
  }

  /**
   * The pointer's snapped grid point, plus what the active tool would do
   * there: the component a click would place, the route being drawn, the
   * junction or reference marker a click would add, or why a drop is refused.
   */
  private drawOverlay(): void {
    this.overlay.clear();

    const view = this.interaction.view;
    const tool = this.interaction.tool;
    const drag = this.interaction.dragPreview;

    this.probeMarkers.forEach((position, index) => {
      if (position)
        this.traceRing(
          position,
          view,
          0.5,
          index === 0 ? this.colors.probeFirst : this.colors.probeSecond,
        );
    });

    if (tool.kind === "junction") {
      for (const spot of this.geometry.junctionSpots) {
        this.traceRing(spot, view, 0.5);
      }
    }

    const route = this.interaction.routePreview;
    if (route) {
      this.traceRoute(route, view);
    }

    // The rectangle of a box selection; nothing is selected until it is released.
    const box = this.interaction.boxPreview;
    if (box) {
      const first = toScreen({ x: box.minX, y: box.minY }, view);
      const last = toScreen({ x: box.maxX, y: box.maxY }, view);
      this.overlay
        .rect(first.x, first.y, last.x - first.x, last.y - first.y)
        .fill({ color: this.colors.preview, alpha: 0.12 })
        .stroke({ color: this.colors.preview, width: 1, alpha: 0.8 });
    }

    // The rail the next click would draw; red when a click would not commit it.
    const rail = this.interaction.railPreview;
    if (rail) {
      this.traceRoute(
        [
          { x: rail.x, y: rail.top },
          { x: rail.x, y: rail.bottom },
        ],
        view,
        rail.valid ? this.colors.preview : this.colors.detached,
      );
    }

    // The paste being placed, translucent, where a click would put it.
    const pasting = this.interaction.pastePreview;
    if (pasting) {
      for (const shape of buildScene(
        clipboardDrawing(translateClipboard(pasting.schematic, pasting.delta)),
        this.registry,
      ).shapes) {
        this.tracePreviewShape(shape, view);
      }
    }

    const point = this.interaction.pointerGridPoint;
    if (drag?.kind === "marker" && !drag.valid && point) {
      this.traceRing(point, view, 1, this.colors.detached);
    }

    if (point === null || this.interaction.isPanning) {
      return;
    }

    switch (tool.kind) {
      case "place":
        for (const shape of buildScene(
          placementPreviewSchematic(
            tool.typeId,
            point,
            tool.rotationDeg,
            tool.mirrored === true,
          ),
          this.registry,
        ).shapes) {
          this.tracePreviewShape(shape, view);
        }
        break;
      case "junction":
        if (this.geometry.isJunctionSpot(point)) {
          const { x, y } = toScreen(point, view);
          this.overlay
            .circle(x, y, JUNCTION_RADIUS * view.scale * 1.6)
            .fill({ color: this.colors.preview, alpha: PREVIEW_ALPHA });
        }
        break;
      case "reference":
        if (
          this.geometry.isAttachment(point) &&
          !this.geometry.hasReferenceMarkerAt(point)
        ) {
          for (const shape of referenceMarkerShapes(point, PREVIEW_OWNER)) {
            this.tracePreviewShape(shape, view);
          }
        }
        break;
      case "wire":
        // A pin or a wire under the pointer would end the route there.
        if (this.geometry.isAttachment(point)) {
          this.traceRing(point, view, 0.9);
        }
        break;
      case "select":
        break;
    }

    const { x, y } = toScreen(point, view);
    this.overlay
      .moveTo(x - CURSOR_ARM_PX, y)
      .lineTo(x + CURSOR_ARM_PX, y)
      .moveTo(x, y - CURSOR_ARM_PX)
      .lineTo(x, y + CURSOR_ARM_PX)
      .stroke({ color: this.colors.cursor, width: 1 });
  }

  private traceRing(
    point: { readonly x: number; readonly y: number },
    view: ViewTransform,
    alpha: number,
    color: number = this.colors.preview,
  ): void {
    const { x, y } = toScreen(point, view);
    this.overlay
      .circle(x, y, RING_RADIUS_PX)
      .stroke({ color, alpha, width: STROKE_WIDTH_PX });
  }

  private traceRoute(
    route: readonly { readonly x: number; readonly y: number }[],
    view: ViewTransform,
    color: number = this.colors.preview,
  ): void {
    const [first, ...rest] = route.map((point) => toScreen(point, view));
    if (!first) {
      return;
    }

    this.overlay.moveTo(first.x, first.y);
    for (const point of rest) {
      this.overlay.lineTo(point.x, point.y);
    }
    this.overlay.stroke({
      color,
      width: STROKE_WIDTH_PX,
      join: "round",
      cap: "round",
    });

    // The start and the last waypoint are where the route is anchored.
    const anchor = this.interaction.routeAnchor;
    for (const point of [route[0], anchor]) {
      if (point) {
        const { x, y } = toScreen(point, view);
        this.overlay.circle(x, y, 3).fill(this.colors.preview);
      }
    }
  }

  private tracePreviewShape(shape: SceneShape, view: ViewTransform): void {
    if (shape.kind === "polyline") {
      const [first, ...rest] = shape.points.map((p) => toScreen(p, view));
      if (!first) {
        return;
      }
      this.overlay.moveTo(first.x, first.y);
      for (const point of rest) {
        this.overlay.lineTo(point.x, point.y);
      }
    } else if (shape.kind === "circle") {
      const center = toScreen(shape.center, view);
      this.overlay.circle(center.x, center.y, shape.radius * view.scale);
    } else {
      return;
    }

    this.overlay.stroke({
      color: this.colors.preview,
      alpha: PREVIEW_ALPHA,
      width: STROKE_WIDTH_PX,
      join: "round",
      cap: "round",
    });
  }

  private drawGrid(
    width: number,
    height: number,
    view: ViewTransform,
  ): Graphics {
    const grid = new Graphics();

    if (view.scale >= GRID_MIN_SPACING_PX) {
      const firstX = Math.ceil(-view.offsetX / view.scale);
      const lastX = Math.floor((width - view.offsetX) / view.scale);
      const firstY = Math.ceil(-view.offsetY / view.scale);
      const lastY = Math.floor((height - view.offsetY) / view.scale);

      for (let gx = firstX; gx <= lastX; gx += 1) {
        const x = gx * view.scale + view.offsetX;
        grid.moveTo(x, 0).lineTo(x, height);
      }

      for (let gy = firstY; gy <= lastY; gy += 1) {
        const y = gy * view.scale + view.offsetY;
        grid.moveTo(0, y).lineTo(width, y);
      }

      grid.stroke({ color: this.colors.grid, width: 1, alpha: 0.65 });
    }

    return grid;
  }

  /** A derived connection dot, drawn like an explicit junction. */
  private drawDot(
    point: { readonly x: number; readonly y: number },
    view: ViewTransform,
  ): Graphics {
    const { x, y } = toScreen(point, view);

    return new Graphics()
      .circle(x, y, JUNCTION_RADIUS * view.scale)
      .fill(this.colors.junction);
  }

  private drawHandles(
    points: readonly { readonly x: number; readonly y: number }[],
    view: ViewTransform,
  ): Graphics {
    const handles = new Graphics();

    for (const point of points) {
      const { x, y } = toScreen(point, view);
      handles
        .rect(
          x - HANDLE_HALF_PX,
          y - HANDLE_HALF_PX,
          2 * HANDLE_HALF_PX,
          2 * HANDLE_HALF_PX,
        )
        .fill(this.colors.selected)
        .stroke({ color: this.colors.background, width: 1 });
    }

    return handles;
  }

  private drawShape(
    shape: SceneShape,
    view: ViewTransform,
    selected: boolean,
  ): Graphics | Text {
    const energized = shape.kind === "polyline" && shape.energized === true;
    const strokeWidth = selected
      ? SELECTED_STROKE_WIDTH_PX
      : energized
        ? ENERGIZED_STROKE_WIDTH_PX
        : STROKE_WIDTH_PX;

    if (shape.kind === "label") {
      const position = toScreen(shape.position, view);
      const label = new Text({
        text: shape.text,
        style: {
          fill: shape.flagged
            ? this.colors.flagged
            : selected
              ? this.colors.selectedLabel
              : this.colors.label,
          fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif",
          // The text of a symbol follows the drawing between a readable minimum and about the size
          // of a designator; the other labels keep their size.
          fontSize:
            shape.height === undefined
              ? 13
              : symbolTextPixels(shape.height, view.scale),
        },
      });
      label.anchor.set(0.5);
      label.position.set(position.x, position.y);
      return label;
    }

    const graphics = new Graphics();
    const color = shapeColor(shape, selected, this.colors);

    if (shape.kind === "polyline") {
      const [first, ...rest] = shape.points.map((point) =>
        toScreen(point, view),
      );

      if (first) {
        graphics.moveTo(first.x, first.y);
        for (const point of rest) {
          graphics.lineTo(point.x, point.y);
        }
        graphics.stroke({
          color: color ?? this.colors[shape.role],
          width: strokeWidth,
          join: "round",
          cap: "round",
        });
      }

      return graphics;
    }

    const center = toScreen(shape.center, view);
    const radius = shape.radius * view.scale;
    graphics.circle(center.x, center.y, radius);

    if (shape.role === "junction") {
      graphics.fill(color ?? this.colors.junction);
    } else if (shape.role === "railEnd") {
      graphics.fill(color ?? this.colors.rail);
    } else {
      graphics.stroke({
        color: color ?? this.colors.symbol,
        width: strokeWidth,
      });
    }

    return graphics;
  }
}
