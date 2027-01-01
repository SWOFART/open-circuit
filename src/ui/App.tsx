import { playbackSpeeds } from "../store/engineAdapter";
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { EditorCommand } from "../editor/commands";
import { isContactDriver, isDrivenContact } from "../editor/linkedControls";
import { functionTypeOf } from "../symbols/timeRelayCoil";
import type { ComponentTypeId } from "../generated/ComponentTypeId";
import type { GridPoint } from "../generated/GridPoint";
import type { AssignmentError } from "../generated/AssignmentError";
import type { ParameterId } from "../generated/ParameterId";
import type { Schematic } from "../generated/Schematic";
import type { StableId } from "../generated/StableId";
import { EditorCore } from "../editor/EditorCore";
import { WireDocumentationPanel } from "./WireDocumentationPanel";
import { DrawingDocumentationPanel } from "./DrawingDocumentationPanel";
import { sheetBounds } from "../editor/sheetRules";
import { addedObjects } from "../editor/clipboard";
import { flaggedObjectIds } from "../editor/flaggedObjects";
import type { SelectionTarget } from "../editor/hitTest";
import type {
  ClipboardAction,
  EditorStatus,
  OperateAction,
} from "../editor/interaction";
import { symbolRegistries } from "../symbols";
import { motorDirections } from "../editor/motorRotation";
import { useSymbolStandard } from "./useSymbolStandard";
import { useShowEnergizedWires } from "./useShowEnergizedWires";
import { energizedWireIds } from "../editor/wireEnergy";
import { meterReadings } from "../editor/meterReadings";
import { isTextEntryTarget } from "../editor/canvasInput";
import {
  detectPlatform,
  matchShortcut,
  shortcutKeys,
  shortcutOf,
  type ShortcutId,
} from "../editor/shortcuts";
import { THEMES } from "../theme/tokens";
import { tauriAnalysis, type AnalysisPort } from "../store/analysisPort";
import { readClipboardText } from "../store/clipboardHost";
import { saveCsv } from "../store/projectFiles";
import { tauriRecoveryFiles, type RecoveryPort } from "../store/recoveryFiles";
import { restoreRecovery } from "../store/recoveryFlow";
import { AnalysisPanel } from "./AnalysisPanel";
import type { AnalysisResult } from "../generated/AnalysisResult";
import type { PinId } from "../generated/PinId";
import { analysisCsv, analysisFileName } from "./analysisExport";
import { CanvasSearch } from "./CanvasSearch";
import { runClipboardAction } from "./clipboardActions";
import { HistoryPanel } from "./HistoryPanel";
import { useAnalysis } from "./useAnalysis";
import { RecoveryDialog } from "./RecoveryDialog";
import { useAutosave } from "./useAutosave";
import { useRecovery } from "./useRecovery";
import { ShortcutWindow } from "./ShortcutWindow";
import { IconButton } from "./IconButton";
import { StatusBar } from "./StatusBar";
import { Panel } from "./Panel";
import { MenuBar, type Menu } from "./MenuBar";
import { windowTitle } from "./windowTitle";
import { THEME_MODES } from "../theme/preference";
import { useTheme } from "./useTheme";
import { message } from "./messages";
import {
  DIVIDER_OUTPUT_COMPONENT_ID,
  dividerSchematic,
} from "../store/fixtures";
import { SchematicDocumentStore } from "../store/document";
import { AssignmentAuthoring } from "../store/assignmentAuthoring";
import {
  tauriAssignments,
  type AssignmentPort,
} from "../store/assignmentBridge";
import { AssignmentDraftStore } from "../store/assignmentDraft";
import {
  allowedCatalog,
  commandVerdict,
  faultsOf,
  openStudentAssignment,
  restrictionsOf,
  StudentSessionStore,
  type StudentOpenOutcome,
} from "../store/studentAssignment";
import {
  tauriProjectFiles,
  type ExampleEntry,
  type ProjectFilePort,
} from "../store/projectFiles";
import {
  ProjectWorkflow,
  resolveUnsavedAction,
  type ProjectAction,
  type UnsavedChoice,
} from "../store/projectWorkflow";
import {
  applyRestrictedCommand,
  clearRestrictedParameter,
  liveParameterUpdate,
  setRestrictedParameter,
} from "./editorCommands";
import {
  projectShortcutFromEvent,
  type ProjectShortcut,
} from "./projectShortcuts";
import { AssignmentPanel } from "./assignment/AssignmentPanel";
import { StudentPanel } from "./assignment/StudentPanel";
import { DevicePanel } from "./DevicePanel";
import { MultimeterPanel, type MultimeterHandle } from "./MultimeterPanel";
import { tauriProbes, type ProbePort } from "../store/engineAdapter";
import { Inspector } from "./Inspector";
import { isDistributedSource } from "../editor/geometry";
import { samePoint } from "../editor/terminalRules";
import {
  parseTerminalOwnerId,
  terminalOwnerId,
} from "../editor/supplyTerminals";
import { DistributedSupplyPanel } from "./DistributedSupplyPanel";
import { ButtonPresses, MAX_PRESS_HOLD_MILLISECONDS } from "./pressHold";
import { SelectionSummary } from "./SelectionSummary";
import { Oscilloscope } from "./Oscilloscope";
import { operatorPosition } from "./operatorPosition";
import { ComponentEditor } from "./ComponentEditor";
import { NoteEditor } from "./NoteEditor";
import { PartsDrawer } from "./drawer/PartsDrawer";
import { usePartsDrawer } from "./drawer/usePartsDrawer";
import { Palette, toolHint } from "./Palette";
import { UnsavedChangesDialog } from "./UnsavedChangesDialog";
import { UpdateDialog } from "./UpdateDialog";
import { useAppUpdates } from "./useAppUpdates";
import { tauriUpdates, type UpdatePort } from "../store/updates";
import { RailPanel, type RailFields } from "./RailPanel";
import { bannerReducer, NO_BANNERS } from "./banners";
import { ResultPanel } from "./ResultPanel";
import { useOscilloscope } from "./useOscilloscope";
import { useSimulation } from "./useSimulation";

// True only in a development build that explicitly asked for the mock adapter.
const usingMockAdapter =
  import.meta.env.DEV && import.meta.env.VITE_ENGINE_ADAPTER === "mock";

const IDLE_STATUS: EditorStatus = {
  tool: { kind: "select" },
  routing: false,
  railStarted: false,
  rejected: null,
  selection: null,
  selections: [],
};

interface AppProps {
  readonly projectFiles?: ProjectFilePort;
  readonly assignments?: AssignmentPort;
  readonly probes?: ProbePort;
  readonly recoveryFiles?: RecoveryPort;
  readonly analysis?: AnalysisPort;
  readonly updates?: UpdatePort;
}

export function App({
  projectFiles = tauriProjectFiles,
  assignments = tauriAssignments,
  probes = tauriProbes,
  recoveryFiles = tauriRecoveryFiles,
  analysis: analysisPort = tauriAnalysis,
  updates: updatePort = tauriUpdates,
}: AppProps = {}) {
  const canvasHost = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<EditorCore | null>(null);
  const multimeterRef = useRef<MultimeterHandle>(null);
  const showProbeMarkers = useCallback(
    (positions: readonly (GridPoint | null)[]) => {
      editorRef.current?.setProbeMarkers(positions);
    },
    [],
  );
  const allowNextCloseRef = useRef(false);
  const pendingActionRef = useRef<ProjectAction | "close" | null>(null);
  // The circuit a "show in the editor" request is waiting to load, while the unsaved prompt
  // is open.
  const pendingCircuitRef = useRef<Schematic | null>(null);
  const pendingExampleRef = useRef<string | null>(null);
  const projectShortcutHandler = useRef<(shortcut: ProjectShortcut) => void>(
    () => {},
  );
  const [editorError, setEditorError] = useState<string | null>(null);
  const [banners, dispatchBanner] = useReducer(bannerReducer, NO_BANNERS);
  const { edit: editError, project: projectError } = banners;
  // `null` means "it worked": a successful edit clears both banners, and a project operation
  // that starts clears its own.
  const setEditError = (reason: string | null): void =>
    dispatchBanner(
      reason === null
        ? { kind: "editSucceeded" }
        : { kind: "editFailed", reason },
    );
  const setProjectError = (reason: string | null): void =>
    dispatchBanner(
      reason === null
        ? { kind: "projectStarted" }
        : { kind: "projectFailed", reason },
    );
  const [projectBusy, setProjectBusy] = useState(false);
  const [pendingAction, setPendingAction] = useState<
    ProjectAction | "close" | null
  >(null);
  const [documentName, setDocumentName] = useState("Example");
  const [examples, setExamples] = useState<readonly ExampleEntry[] | null>(
    null,
  );
  // Which assignment panel is open: the teacher's, the student's, or none.
  const [assignmentPanel, setAssignmentPanel] = useState<
    "none" | "author" | "student"
  >("none");
  const authoringOpen = assignmentPanel === "author";
  const [studentFileErrors, setStudentFileErrors] = useState<
    AssignmentError[] | null
  >(null);
  const [faultViewShown, setFaultViewShown] = useState(false);
  const [status, setStatus] = useState<EditorStatus>(IDLE_STATUS);
  // The part whose parameter editor is open (opened by a double-click or Enter on the canvas).
  const [editing, setEditing] = useState<{
    readonly componentId: StableId;
    readonly position: { readonly left: number; readonly top: number };
  } | null>(null);
  // The note whose text editor is open (a double-click or Enter on a selected note).
  const [editingNote, setEditingNote] = useState<{
    readonly noteId: StableId;
    readonly position: { readonly left: number; readonly top: number };
  } | null>(null);
  const documentStore = useMemo(
    () => new SchematicDocumentStore(dividerSchematic),
    [],
  );
  // Whether an assignment is open, read when Open runs: the native side then refuses a
  // project with DC rails before the project path changes.
  const assignmentOpenRef = useRef(false);
  const projectWorkflow = useMemo(
    () =>
      new ProjectWorkflow(
        documentStore,
        projectFiles,
        () => assignmentOpenRef.current,
      ),
    [documentStore, projectFiles],
  );
  // The teacher's draft is authoring state of its own, apart from the document and editor.
  const draftStore = useMemo(() => new AssignmentDraftStore(), []);
  const authoring = useMemo(
    () => new AssignmentAuthoring(draftStore, assignments),
    [draftStore, assignments],
  );
  const draftState = useSyncExternalStore(
    draftStore.subscribe,
    draftStore.getState,
    draftStore.getState,
  );
  // The student's side: the assignment as the student's copy, and the diagnosis being composed.
  const sessionStore = useMemo(() => new StudentSessionStore(), []);
  const session = useSyncExternalStore(
    sessionStore.subscribe,
    sessionStore.getState,
    sessionStore.getState,
  );
  const restrictions = useMemo(
    () => (session.assignment ? restrictionsOf(session.assignment) : null),
    [session.assignment],
  );
  pendingActionRef.current = pendingAction;
  const document = useSyncExternalStore(
    documentStore.subscribe,
    documentStore.getState,
    documentStore.getState,
  );
  const projectOperationLocked = projectBusy || pendingAction !== null;
  // The store's own copy, so the first document sync below is a no-op.
  const initialSchematic = useMemo(
    () => documentStore.getState().schematic,
    [documentStore],
  );
  const { state, controller, adapter } = useSimulation(initialSchematic);
  const { scope, controller: scopeController } = useOscilloscope(
    adapter,
    controller,
  );
  // Names stay with their components through edits, undo, and redo.
  const labels = document.labels;
  // The catalog name of a type for the search field, one function while the catalog is the same.
  const searchTypeName = useCallback(
    (typeId: ComponentTypeId): string => {
      const entry = state.catalog?.componentTypes.find(
        (item) => item.typeId === typeId,
      );
      return entry ? message(entry.displayNameKey) : typeId;
    },
    [state.catalog],
  );
  const hint = toolHint(status);
  const drawer = usePartsDrawer({
    catalog: state.catalog,
    editor: editorRef,
    canvasHost,
    status,
    componentIds: () =>
      documentStore.getState().schematic.components.map(({ id }) => id),
  });
  // DC rails are not part of assignments (contract section 8): while one is open, the rail
  // tool and panel are off, and the user is told how to get them back.
  const railUnavailable =
    assignmentPanel !== "none" || session.assignment !== null
      ? "DC rails are not available in an assignment. Leave assignment mode to edit DC rails."
      : null;
  assignmentOpenRef.current = railUnavailable !== null;
  // Assignments hold no documentation (contract section 2.4): while one is open, parts are not
  // named and the designator field is not offered.
  const documentationAvailable = railUnavailable === null;
  // The extra analyses (stage 17): a job of this window, told whenever the drawing or the run
  // changes so that nothing stale is shown as current.
  const analysis = useAnalysis(analysisPort, {
    schematic: document.schematic,
    run: state.run
      ? { runId: state.run.runId, revision: state.run.documentRevision }
      : null,
  });
  const [analysisExportMessage, setAnalysisExportMessage] = useState<
    string | null
  >(null);
  const pinsOf = useCallback(
    (componentId: StableId): PinId[] => {
      const typeId = document.schematic.components.find(
        (component) => component.id === componentId,
      )?.typeId;
      return (
        state.catalog?.componentTypes
          .find((entry) => entry.typeId === typeId)
          ?.pins.map((pin) => pin.id) ?? []
      );
    },
    [document.schematic, state.catalog],
  );
  const exportAnalysis = async (result: AnalysisResult): Promise<void> => {
    setAnalysisExportMessage(null);
    try {
      const saved = await saveCsv(analysisCsv(result));
      setAnalysisExportMessage(
        saved
          ? `The data was saved as CSV (${analysisFileName(result)} suggested).`
          : "The export was canceled.",
      );
    } catch (error) {
      setAnalysisExportMessage(
        `The data could not be saved: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  };
  // The offer to restore unsaved work comes first (stage 16 contract, section 9); autosave starts
  // once it is answered, and is off while an assignment is open.
  const recovery = useRecovery(recoveryFiles, async (offer) => {
    await restoreRecovery(offer, documentStore, projectFiles);
    setDocumentName("Recovered document");
    editorRef.current?.setTool(IDLE_STATUS.tool);
  });
  const autosave = useAutosave(
    documentStore,
    recoveryFiles,
    recovery.resolved && railUnavailable === null,
    projectOperationLocked,
  );
  const noteUnavailable = documentationAvailable
    ? null
    : "Notes are not available in an assignment. Leave assignment mode to edit notes.";
  const railNames = useMemo(
    () => new Map(document.schematic.rails.map((rail) => [rail.id, rail.name])),
    [document.schematic.rails],
  );
  const wireNumbers = useMemo(
    () =>
      new Map(
        document.schematic.documentation.wireNumbers.map(
          ({ wireId, number }) => [wireId, number],
        ),
      ),
    [document.schematic.documentation.wireNumbers],
  );
  const selectedRailId =
    status.selection?.kind === "rail" ? status.selection.id : null;
  // A selected supply terminal stands for its source: the panels of the source follow it.
  const selectionId =
    status.selection?.kind === "component"
      ? status.selection.id
      : status.selection?.kind === "supplyTerminal"
        ? (parseTerminalOwnerId(status.selection.id)?.sourceId ?? null)
        : null;
  const selectedSupply = document.schematic.components.find(
    (part) =>
      part.id === selectionId &&
      (part.typeId === "three_phase_source_star" ||
        part.typeId === "three_phase_source_delta"),
  );
  const [placementCoilId, setPlacementCoilId] = useState<StableId | null>(null);
  const coils = document.schematic.components.filter((part) =>
    isContactDriver(part.typeId),
  );
  const selectedPart = document.schematic.components.find(
    (part) => part.id === selectionId,
  );
  const selectedContact =
    selectedPart && isDrivenContact(selectedPart.typeId)
      ? (selectedPart as typeof selectedPart & { driverCoilId?: StableId })
      : undefined;
  const placementDriver = coils.find((coil) => coil.id === placementCoilId)?.id;

  /** Applies a rail command and returns the reason it was refused, or null. */
  const applyRailCommand = (command: EditorCommand): string | null => {
    if (projectOperationLocked) return "A project operation is in progress.";
    if (railUnavailable !== null) {
      setEditError(railUnavailable);
      return railUnavailable;
    }
    try {
      const verdict = applyRestrictedCommand(
        documentStore,
        command,
        state.catalog,
        restrictions,
        documentationAvailable,
      );
      if (!verdict.allowed) {
        setEditError(verdict.reason);
        return verdict.reason;
      }
      setEditError(null);
      return null;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      setEditError(reason);
      return reason;
    }
  };

  const saveProject = async (saveAs = false): Promise<boolean> => {
    setProjectError(null);
    try {
      const saved = await projectWorkflow.save(saveAs);
      if (saved) {
        setDocumentName("Project");
        // The work is on disk: the recovery file has done its job.
        void autosave.discard().catch(() => {});
      }
      return saved;
    } catch (error) {
      setProjectError(error instanceof Error ? error.message : String(error));
      return false;
    }
  };

  const saveProjectDirectly = async (saveAs = false): Promise<void> => {
    if (projectBusy || pendingActionRef.current !== null) return;
    setProjectBusy(true);
    try {
      await saveProject(saveAs);
    } finally {
      setProjectBusy(false);
    }
  };

  const performProjectAction = async (
    action: ProjectAction,
  ): Promise<boolean> => {
    setProjectError(null);
    try {
      // A student's assignment file is read only now, after the unsaved-changes prompt, and
      // the session starts only if the document was replaced with its starting circuit.
      const opened: { outcome: StudentOpenOutcome | null } = { outcome: null };
      const exampleId = pendingExampleRef.current;
      const readExample = projectFiles.readExample;
      const exampleSource =
        exampleId && readExample
          ? () =>
              readExample(exampleId, {
                assignmentOpen: assignmentOpenRef.current,
              })
          : undefined;
      const performed = await projectWorkflow.perform(
        action,
        action === "assignment"
          ? async () => {
              // An earlier refusal is not the answer to this attempt.
              setStudentFileErrors(null);
              const outcome = await openStudentAssignment(assignments);
              opened.outcome = outcome;
              setStudentFileErrors(
                outcome.status === "invalid" ? outcome.errors : null,
              );
              return outcome.status === "opened" ? outcome.circuit : null;
            }
          : action === "example"
            ? exampleSource
            : (pendingCircuitRef.current ?? undefined),
      );
      if (performed) {
        // A new or opened document replaced the one that had changes: nothing is left to recover.
        void autosave.discard().catch(() => {});
        setDocumentName(
          action === "new" || action === "example"
            ? "Untitled"
            : action === "circuit"
              ? "Assignment circuit"
              : action === "assignment"
                ? "Assignment"
                : "Project",
        );
        editorRef.current?.setTool(IDLE_STATUS.tool);
        if (opened.outcome?.status === "opened") {
          sessionStore.start(opened.outcome.assignment);
          setAssignmentPanel("student");
        }
      }
      return performed;
    } catch (error) {
      setProjectError(error instanceof Error ? error.message : String(error));
      return false;
    }
  };

  const performProjectActionDirectly = async (
    action: ProjectAction,
  ): Promise<void> => {
    if (projectBusy || pendingActionRef.current !== null) return;
    setProjectBusy(true);
    try {
      await performProjectAction(action);
    } finally {
      setProjectBusy(false);
    }
  };

  const requestProjectAction = (action: ProjectAction): void => {
    if (projectBusy || pendingActionRef.current !== null) return;
    if (documentStore.getState().isDirty) {
      setPendingAction(action);
      return;
    }
    void performProjectActionDirectly(action);
  };

  const showExamples = async (): Promise<void> => {
    if (!projectFiles.listExamples) {
      pendingExampleRef.current = null;
      requestProjectAction("example");
      return;
    }
    if (examples !== null) {
      setExamples(null);
      return;
    }
    setProjectError(null);
    try {
      setExamples(await projectFiles.listExamples());
    } catch (error) {
      setProjectError(error instanceof Error ? error.message : String(error));
    }
  };

  const showAssignmentCircuit = (schematic: Schematic): void => {
    pendingCircuitRef.current = schematic;
    requestProjectAction("circuit");
  };

  const closeWindow = async (): Promise<boolean> => {
    if (!isTauri()) return false;
    try {
      allowNextCloseRef.current = true;
      await getCurrentWindow().close();
      return true;
    } catch (error) {
      allowNextCloseRef.current = false;
      setProjectError(error instanceof Error ? error.message : String(error));
      return false;
    }
  };

  const resolvePendingAction = async (choice: UnsavedChoice): Promise<void> => {
    const action = pendingActionRef.current;
    if (action === null || projectBusy) return;

    setProjectBusy(true);
    setProjectError(null);
    try {
      await resolveUnsavedAction(
        choice,
        () => saveProject(),
        async () => {
          if (action !== "close") return performProjectAction(action);
          if (choice === "discard") {
            // The changes were given up, so the recovery file is not offered at the next start.
            await autosave.discard().catch(() => {});
          }
          return closeWindow();
        },
      );
    } catch (error) {
      setProjectError(error instanceof Error ? error.message : String(error));
    } finally {
      setPendingAction(null);
      setProjectBusy(false);
    }
  };

  useEffect(() => {
    projectShortcutHandler.current = (shortcut) => {
      if (projectBusy || pendingActionRef.current !== null) return;
      switch (shortcut) {
        case "new":
          requestProjectAction("new");
          break;
        case "open":
          requestProjectAction("open");
          break;
        case "save":
          void saveProjectDirectly();
          break;
        case "saveAs":
          void saveProjectDirectly(true);
          break;
      }
    };
  });

  // Ctrl/Cmd+F opens the search field of the canvas (stage 16 contract, section 7), and F1 or ?
  // the window of keyboard shortcuts (section 10). Both are bindings of the table in
  // src/editor/shortcuts.ts, taken from a text field only if the field does not use the key.
  const [searchOpen, setSearchOpen] = useState(false);
  // Ctrl/Cmd+F again while the field is open brings the focus back to it.
  const [searchFocusRequest, setSearchFocusRequest] = useState(0);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const updates = useAppUpdates({
    port: updatePort,
    otherDialogOpen:
      pendingAction !== null || recovery.pending !== null || shortcutsOpen,
    save: () => saveProject(),
  });
  useEffect(() => {
    const platform = detectPlatform();
    const onGlobalKey = (event: KeyboardEvent): void => {
      const id = matchShortcut(
        event,
        "anywhere",
        platform,
        isTextEntryTarget(event.target),
      );
      if (id === "find.open") {
        event.preventDefault();
        setSearchOpen(true);
        setSearchFocusRequest((count) => count + 1);
      } else if (id === "help.shortcuts") {
        event.preventDefault();
        setShortcutsOpen(true);
      }
    };

    window.addEventListener("keydown", onGlobalKey);
    return () => window.removeEventListener("keydown", onGlobalKey);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const isMacPlatform = detectPlatform() === "mac";
      const shortcut = projectShortcutFromEvent(event, isMacPlatform);
      if (shortcut === null || pendingActionRef.current !== null) return;
      event.preventDefault();
      projectShortcutHandler.current(shortcut);
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // The window title names the project and marks unsaved changes (Stage 19 contract, section 2).
  const title = windowTitle(documentName, document.isDirty);
  useEffect(() => {
    if (typeof window === "undefined") return;
    globalThis.document.title = title;
    if (!isTauri()) return;
    void getCurrentWindow()
      .setTitle(title)
      .catch(() => {});
  }, [title]);

  useEffect(() => {
    if (typeof window === "undefined" || !isTauri()) return;

    let unlisten: (() => void) | undefined;
    let disposed = false;
    void getCurrentWindow()
      .onCloseRequested((event) => {
        if (allowNextCloseRef.current) {
          allowNextCloseRef.current = false;
          return;
        }
        if (!documentStore.getState().isDirty) return;

        event.preventDefault();
        setPendingAction("close");
      })
      .then((stopListening) => {
        if (disposed) stopListening();
        else unlisten = stopListening;
      })
      .catch((error: unknown) => {
        setProjectError(error instanceof Error ? error.message : String(error));
      });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [documentStore]);

  const theme = useTheme();
  const [symbolStandard, setSymbolStandard] = useSymbolStandard();
  const [showEnergizedWires, setShowEnergizedWires] = useShowEnergizedWires();
  const registry = symbolRegistries[symbolStandard];
  const themeRef = useRef(theme.theme);
  themeRef.current = theme.theme;
  // The editor is created once; commands always use the latest catalog.
  const commandHandler = useRef<(command: EditorCommand) => void>(() => {});
  // Moves a switch or a push button of the run on screen. It reads the position the
  // Engine last reported and sends the position it wants; the interface decides nothing
  // about what conducts.
  const openEditorHandler = useRef<
    (
      target: { readonly kind: string; readonly id: StableId },
      anchor: { readonly x: number; readonly y: number } | null,
    ) => void
  >(() => {});
  const operateHandler = useRef<
    (componentId: StableId, action: OperateAction) => void
  >(() => {});
  // Push buttons this interface has pressed and not yet released. A release is always
  // sent for one of them, even if the snapshot on screen no longer has the device's state.
  const presses = useRef(new ButtonPresses());
  const releaseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shownStep = state.snapshot
    ? Number(state.snapshot.metadata.simulationStep)
    : 0;
  const sendRelease = (componentId: StableId) => {
    void controller?.setOperatorState(componentId, "released");
  };
  operateHandler.current = (componentId, action) => {
    const deviceState = state.snapshot?.states.find(
      (entry) => entry.componentId === componentId,
    );
    const heldByUs = action === "release" && presses.current.has(componentId);
    const position = heldByUs
      ? "released"
      : operatorPosition(action, deviceState);

    if (
      action === "press" &&
      position === "pressed" &&
      deviceState?.kind !== "emergencyStop"
    ) {
      // The press is sent now; its release waits until the model has been pressed for the
      // minimum time (pressHold.ts), so a short click still breaks a seal-in circuit.
      presses.current.press(componentId, shownStep);
    }
    if (heldByUs) {
      presses.current.release(componentId, shownStep, sendRelease);
      if (presses.current.hasWaiting() && releaseTimer.current === null) {
        // The model may not reach that time (a stopped run): release anyway after a while.
        releaseTimer.current = setTimeout(() => {
          releaseTimer.current = null;
          presses.current.flush(sendRelease);
        }, MAX_PRESS_HOLD_MILLISECONDS);
      }
      return;
    }

    if (position !== null) {
      void controller?.setOperatorState(componentId, position);
    }
  };
  // Each new frame may bring a waiting release to the time it needs.
  useEffect(() => {
    if (!presses.current.hasWaiting()) return;
    presses.current.onStep(shownStep, sendRelease);
    if (!presses.current.hasWaiting() && releaseTimer.current !== null) {
      clearTimeout(releaseTimer.current);
      releaseTimer.current = null;
    }
  }, [shownStep]);
  // A new run starts with every button released.
  const runId = state.run?.runId ?? null;
  useEffect(() => {
    presses.current.clear();
    if (releaseTimer.current !== null) {
      clearTimeout(releaseTimer.current);
      releaseTimer.current = null;
    }
  }, [runId]);
  useEffect(() => {
    commandHandler.current = (command) => {
      if (projectBusy || pendingActionRef.current !== null) return;
      if (command.kind === "addRail" && railUnavailable !== null) {
        setEditError(railUnavailable);
        return;
      }
      if (
        (command.kind === "addNote" ||
          command.kind === "moveNote" ||
          command.kind === "deleteNote") &&
        noteUnavailable !== null
      ) {
        setEditError(noteUnavailable);
        return;
      }
      if (
        (command.kind === "addTerminal" || command.kind === "deleteTerminal") &&
        !documentationAvailable
      ) {
        setEditError("Terminals are not available in an assignment.");
        return;
      }
      const beforePaste = documentStore.getState().schematic;
      const knownNotes = new Set(
        documentStore
          .getState()
          .schematic.documentation.notes.map(({ id }) => id),
      );
      try {
        // The assignment's restrictions are checked before the document's own rules apply.
        let boundCommand = command;
        if (
          placementDriver &&
          command.kind === "placeComponent" &&
          isDrivenContact(command.typeId)
        ) {
          boundCommand = { ...command, driverCoilId: placementDriver };
        } else if (placementDriver && command.kind === "paste") {
          boundCommand = { ...command, replacementCoilId: placementDriver };
        }
        const verdict = applyRestrictedCommand(
          documentStore,
          boundCommand,
          state.catalog,
          restrictions,
          documentationAvailable,
        );
        setEditError(verdict.allowed ? null : verdict.reason);
        if (verdict.allowed && command.kind === "addNote") {
          // The new note is selected, so Enter or a double-click edits its text at once.
          const created = documentStore
            .getState()
            .schematic.documentation.notes.find(
              ({ id }) => !knownNotes.has(id),
            );
          if (created)
            editorRef.current?.select({ kind: "note", id: created.id });
        }
        if (verdict.allowed && command.kind === "paste") {
          // The pasted objects become the selection.
          editorRef.current?.selectMany(
            addedObjects(beforePaste, documentStore.getState().schematic),
          );
        }
        if (verdict.allowed && command.kind === "placeSupplyTerminal") {
          // The new terminal is selected: the next one joins its source.
          const source = documentStore.getState().schematic.components.find(
            (part) =>
              isDistributedSource(part) &&
              samePoint(
                part.distributedTerminals[command.terminal] ?? {
                  x: NaN,
                  y: NaN,
                },
                command.position,
              ),
          );
          if (source)
            editorRef.current?.select({
              kind: "supplyTerminal",
              id: terminalOwnerId(source.id, command.terminal),
            });
        }
        if (verdict.allowed && command.kind === "addTerminal") {
          const terminal = documentStore
            .getState()
            .schematic.documentation.terminals.at(-1);
          if (terminal)
            editorRef.current?.select({ kind: "terminal", id: terminal.id });
        }
      } catch (error) {
        setEditError(error instanceof Error ? error.message : String(error));
      }
    };
  });

  // Copy, cut, paste and duplicate (stage 16 contract, section 4): the system clipboard is
  // read and written here, never by the editor.
  const clipboardHandler = useRef<
    (action: ClipboardAction, targets: readonly SelectionTarget[]) => void
  >(() => {});
  useEffect(() => {
    clipboardHandler.current = (action, targets) => {
      if (projectBusy || pendingActionRef.current !== null) return;
      const reason = (error: unknown): string =>
        error instanceof Error ? error.message : String(error);
      void runClipboardAction(action, targets, {
        schematic: () => documentStore.getState().schematic,
        registry,
        catalog: () => state.catalog,
        readText: readClipboardText,
        writeText: (text) => navigator.clipboard.writeText(text),
        refusal: (command) => {
          const verdict = commandVerdict(command, restrictions);
          return verdict.allowed ? null : verdict.reason;
        },
        apply: (command) => {
          try {
            const verdict = applyRestrictedCommand(
              documentStore,
              command,
              state.catalog,
              restrictions,
              documentationAvailable,
            );
            return verdict.allowed ? null : verdict.reason;
          } catch (error) {
            return reason(error);
          }
        },
        startPaste: (schematic) =>
          editorRef.current?.startPaste(schematic) ?? false,
        select: (selected) => editorRef.current?.selectMany(selected),
      }).then(setEditError, (error: unknown) => setEditError(reason(error)));
    };
  });

  useEffect(() => {
    const host = canvasHost.current;

    if (!host) {
      return;
    }

    const editor = new EditorCore({
      onProbe: (position) => multimeterRef.current?.placeAt(position),
      onCommand: (command) => commandHandler.current(command),
      onClipboard: (action, targets) =>
        clipboardHandler.current(action, targets),
      onOperate: (componentId, action) =>
        operateHandler.current(componentId, action),
      onStatusChange: setStatus,
      onOpenEditor: (target, anchor) =>
        openEditorHandler.current(target, anchor),
    });
    editorRef.current = editor;
    editor.setTheme(THEMES[themeRef.current]);
    void editor.mount(host).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      setEditorError(message);
    });

    return () => {
      editor.destroy();
      editorRef.current = null;
    };
  }, []);

  useEffect(() => {
    editorRef.current?.setSymbolRegistry(registry);
  }, [registry]);

  useEffect(() => {
    editorRef.current?.setSchematic(document.schematic, labels);
  }, [document.schematic, labels]);

  // The canvas draws with the colors of the theme in force; a switch only redraws.
  useEffect(() => {
    editorRef.current?.setTheme(THEMES[theme.theme]);
  }, [theme.theme]);

  // The symbols show the states of the run on screen, and a press operates a device only
  // while there is a run. Without a run every part is drawn at rest.
  const shownStates = state.status === "ready" ? state.snapshot?.states : null;
  useEffect(() => {
    editorRef.current?.setRunState(
      shownStates ?? null,
      state.status === "ready" && state.run !== null,
    );
  }, [shownStates, state.status, state.run]);

  // The wires the Engine reports as energized are drawn in the state colour while a run is on
  // screen and the preference is on; a stopped or failed run, or no run, draws them normally.
  const energizedWires = useMemo(
    () =>
      showEnergizedWires &&
      state.status === "ready" &&
      !state.stopped &&
      state.run !== null &&
      state.snapshot !== null &&
      state.run.runId === state.snapshot.metadata.runId
        ? energizedWireIds(state.run.layout, state.snapshot.values)
        : new Set<StableId>(),
    [showEnergizedWires, state],
  );
  useEffect(() => {
    editorRef.current?.setEnergizedWires(energizedWires);
  }, [energizedWires]);

  // Each meter shows its reading while a run is on screen, and its unit otherwise.
  const readings = useMemo(
    () =>
      state.status === "ready" &&
      !state.stopped &&
      state.run !== null &&
      state.snapshot !== null &&
      state.run.runId === state.snapshot.metadata.runId
        ? meterReadings(
            document.schematic.components,
            state.run.layout,
            state.snapshot.values,
          )
        : new Map<StableId, string>(),
    [document.schematic, state],
  );
  useEffect(() => {
    editorRef.current?.setReadings(readings);
  }, [readings]);

  const runningMotorSnapshot =
    state.status === "ready" && !state.stopped ? state.snapshot : null;
  useEffect(() => {
    const run = state.run;
    const snapshot = runningMotorSnapshot;
    if (run && snapshot && run.runId === snapshot.metadata.runId) {
      editorRef.current?.setMotorDirections(
        run.runId,
        motorDirections(run.layout, snapshot),
        state.paused,
      );
    } else {
      editorRef.current?.setMotorDirections(null, new Map(), true);
    }
  }, [state.run, runningMotorSnapshot, state.paused]);

  const flaggedObjects = useMemo(
    () => flaggedObjectIds(state.diagnostics),
    [state.diagnostics],
  );
  useEffect(() => {
    editorRef.current?.setFlaggedObjects(flaggedObjects);
  }, [flaggedObjects]);

  // Every document change reaches the Engine; parameter edits are sent
  // directly by the Inspector, so this then finds nothing new.
  useEffect(() => {
    void controller?.syncDocument(document.schematic);
  }, [controller, document.schematic]);

  // A different assignment (a file was opened, or a new one started) starts without the
  // faulted view; and the faults are applied only while the panel shows a fault task.
  useEffect(() => {
    setFaultViewShown(false);
  }, [draftState.draft.id]);
  const draftFaults =
    authoringOpen && faultViewShown && draftState.draft.taskKind === "findFault"
      ? draftState.draft.faults
      : null;
  // A student's fault-finding task always runs the circuit with its faults; the Engine applies
  // them and nothing in the interface names them.
  const activeFaults = faultsOf(session.assignment) ?? draftFaults;
  useEffect(() => {
    void controller?.setFaults(activeFaults);
  }, [controller, activeFaults]);

  openEditorHandler.current = (target, anchor) => {
    if (projectOperationLocked) return;

    if (target.kind === "rail") {
      // A rail has no part editor: the panel's rail properties take the focus.
      window.requestAnimationFrame(() =>
        globalThis.document
          .querySelector<HTMLElement>('[aria-label="Rail properties"] input')
          ?.focus(),
      );
      return;
    }
    if (target.kind !== "component" && target.kind !== "note") return;

    const stage = stageRef.current;
    const canvas = canvasHost.current;
    const EDITOR_WIDTH = 300;
    const left = Math.max(
      0,
      Math.min(
        (canvas?.offsetLeft ?? 0) + (anchor?.x ?? 0) + 16,
        (stage?.clientWidth ?? EDITOR_WIDTH + 16) - EDITOR_WIDTH - 8,
      ),
    );
    const top = Math.max(
      0,
      Math.min(
        (canvas?.offsetTop ?? 0) + (anchor?.y ?? 0) - 12,
        (stage?.clientHeight ?? 240) - 240,
      ),
    );
    if (target.kind === "note") {
      setEditing(null);
      setEditingNote({ noteId: target.id, position: { left, top } });
    } else {
      setEditingNote(null);
      setEditing({ componentId: target.id, position: { left, top } });
    }
  };
  const closeEditor = (refocusCanvas: boolean) => {
    setEditing(null);
    setEditingNote(null);
    if (refocusCanvas) editorRef.current?.focusCanvas();
  };
  // The editor follows the selection and the document: selecting another object, deleting the
  // part, or replacing the document closes it. Undo and redo keep it open.
  useEffect(() => {
    if (editing === null) return;
    const selected = status.selection;
    const present = document.schematic.components.some(
      ({ id }) => id === editing.componentId,
    );
    if (
      !present ||
      selected?.kind !== "component" ||
      selected.id !== editing.componentId
    ) {
      setEditing(null);
    }
  }, [editing, status.selection, document.schematic.components]);
  useEffect(() => {
    if (editingNote === null) return;
    const selected = status.selection;
    const present = document.schematic.documentation.notes.some(
      ({ id }) => id === editingNote.noteId,
    );
    if (
      !present ||
      selected?.kind !== "note" ||
      selected.id !== editingNote.noteId
    ) {
      setEditingNote(null);
    }
  }, [editingNote, status.selection, document.schematic.documentation.notes]);

  /** Stores a note's text; returns why it was refused, or null. */
  const setNoteText = (noteId: StableId, text: string): string | null => {
    if (projectOperationLocked) return "A project operation is in progress.";
    if (noteUnavailable !== null) return noteUnavailable;
    try {
      documentStore.setNoteText(noteId, text);
      setEditError(null);
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  };

  const commitParameter = (
    componentId: StableId,
    parameterId: ParameterId,
    value: number,
  ) => {
    if (projectOperationLocked) return;
    if (!state.catalog) return;
    try {
      const verdict = setRestrictedParameter(
        documentStore,
        componentId,
        parameterId,
        value,
        state.catalog,
        restrictions,
      );
      if (!verdict.allowed) {
        setEditError(verdict.reason);
        return;
      }
      setEditError(null);
    } catch (error) {
      setEditError(error instanceof Error ? error.message : String(error));
      return;
    }
    const schematic = documentStore.getState().schematic;
    // An initial condition only sets the state at time zero, so
    // setting one recompiles instead of sending a lightweight update.
    void controller?.syncDocument(
      schematic,
      liveParameterUpdate(
        state.catalog,
        schematic,
        componentId,
        parameterId,
        value,
      ),
    );
  };

  /** Names a part; returns why it was refused, or null. */
  const setDesignator = (
    componentId: StableId,
    text: string,
  ): string | null => {
    if (projectOperationLocked) return "A project operation is in progress.";
    if (!documentationAvailable) {
      return "Designators are not available in an assignment.";
    }
    try {
      documentStore.setDesignator(componentId, text);
      setEditError(null);
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  };

  const clearParameter = (componentId: StableId, parameterId: ParameterId) => {
    if (projectOperationLocked) return;
    if (!state.catalog) return;
    try {
      const verdict = clearRestrictedParameter(
        documentStore,
        componentId,
        parameterId,
        state.catalog,
        restrictions,
      );
      if (!verdict.allowed) {
        setEditError(verdict.reason);
        return;
      }
      setEditError(null);
    } catch (error) {
      setEditError(error instanceof Error ? error.message : String(error));
      return;
    }
    // Clearing an optional parameter always recompiles.
    void controller?.syncDocument(documentStore.getState().schematic);
  };

  const playbackDisabled =
    projectOperationLocked ||
    state.status !== "ready" ||
    state.updating ||
    state.playbackPending ||
    state.stopped !== null;

  const platform = detectPlatform();
  const keyOf = (id: ShortcutId) =>
    shortcutKeys(shortcutOf(id), platform).join(", ");
  // A command of the Edit menu acts on the canvas, which then keeps the focus for the next key.
  const edit = (command: Parameters<EditorCore["runEditCommand"]>[0]) => {
    editorRef.current?.focusCanvas();
    editorRef.current?.runEditCommand(command);
  };
  const locked = projectOperationLocked;
  const lockedReason = locked
    ? "Wait for the project operation to finish."
    : undefined;
  const menus: readonly Menu[] = [
    {
      id: "file",
      label: "File",
      entries: [
        {
          kind: "item",
          id: "new",
          label: "New",
          shortcut: keyOf("file.new"),
          disabled: locked,
          reason: lockedReason,
          onSelect: () => requestProjectAction("new"),
        },
        {
          kind: "item",
          id: "open",
          label: "Open...",
          shortcut: keyOf("file.open"),
          disabled: locked,
          reason: lockedReason,
          onSelect: () => requestProjectAction("open"),
        },
        {
          kind: "item",
          id: "example",
          label: "Open example...",
          disabled: locked,
          reason: lockedReason,
          onSelect: () => void showExamples(),
        },
        { kind: "separator" },
        {
          kind: "item",
          id: "save",
          label: "Save",
          shortcut: keyOf("file.save"),
          disabled: locked,
          reason: lockedReason,
          onSelect: () => void saveProjectDirectly(),
        },
        {
          kind: "item",
          id: "saveAs",
          label: "Save as...",
          shortcut: keyOf("file.saveAs"),
          disabled: locked,
          reason: lockedReason,
          onSelect: () => void saveProjectDirectly(true),
        },
      ],
    },
    {
      id: "edit",
      label: "Edit",
      entries: [
        {
          kind: "item",
          id: "undo",
          label: "Undo",
          shortcut: keyOf("edit.undo"),
          disabled: locked || !document.canUndo,
          onSelect: () => commandHandler.current({ kind: "undo" }),
        },
        {
          kind: "item",
          id: "redo",
          label: "Redo",
          shortcut: keyOf("edit.redo"),
          disabled: locked || !document.canRedo,
          onSelect: () => commandHandler.current({ kind: "redo" }),
        },
        { kind: "separator" },
        {
          kind: "item",
          id: "cut",
          label: "Cut",
          shortcut: keyOf("edit.cut"),
          disabled: locked,
          onSelect: () => edit("cut"),
        },
        {
          kind: "item",
          id: "copy",
          label: "Copy",
          shortcut: keyOf("edit.copy"),
          onSelect: () => edit("copy"),
        },
        {
          kind: "item",
          id: "paste",
          label: "Paste",
          shortcut: keyOf("edit.paste"),
          disabled: locked,
          onSelect: () => edit("paste"),
        },
        {
          kind: "item",
          id: "duplicate",
          label: "Duplicate",
          shortcut: keyOf("edit.duplicate"),
          disabled: locked,
          onSelect: () => edit("duplicate"),
        },
        {
          kind: "item",
          id: "delete",
          label: "Delete",
          shortcut: keyOf("edit.delete"),
          disabled: locked,
          onSelect: () => edit("delete"),
        },
        {
          kind: "item",
          id: "selectAll",
          label: "Select all",
          shortcut: keyOf("edit.selectAll"),
          onSelect: () => edit("selectAll"),
        },
        { kind: "separator" },
        {
          kind: "item",
          id: "rotate",
          label: "Rotate",
          shortcut: keyOf("transform.rotate"),
          disabled: locked,
          onSelect: () => edit("rotate"),
        },
        {
          kind: "item",
          id: "rotateHalf",
          label: "Rotate by a half turn",
          shortcut: keyOf("transform.half"),
          disabled: locked,
          onSelect: () => edit("rotateHalf"),
        },
        {
          kind: "item",
          id: "mirror",
          label: "Mirror",
          shortcut: keyOf("transform.mirror"),
          disabled: locked,
          onSelect: () => edit("mirror"),
        },
        { kind: "separator" },
        {
          kind: "item",
          id: "find",
          label: "Find...",
          shortcut: keyOf("find.open"),
          onSelect: () => {
            setSearchOpen(true);
            setSearchFocusRequest((count) => count + 1);
          },
        },
      ],
    },
    {
      id: "view",
      label: "View",
      entries: [
        {
          kind: "item",
          id: "fit",
          label: "Fit to circuit",
          onSelect: () => editorRef.current?.fitToCircuit(),
        },
        {
          kind: "item",
          id: "energized",
          label: "Energized wires",
          checked: showEnergizedWires,
          onSelect: () => setShowEnergizedWires(!showEnergizedWires),
        },
        {
          kind: "item",
          id: "drawer",
          label: "Parts drawer",
          shortcut: keyOf("parts.drawer"),
          checked: drawer.open,
          onSelect: drawer.toggle,
        },
        { kind: "separator" },
        { kind: "group", label: "Symbol standard" },
        {
          kind: "item",
          id: "iec",
          label: "IEC 60617",
          radio: true,
          checked: symbolStandard === "iec",
          onSelect: () => setSymbolStandard("iec"),
        },
        {
          kind: "item",
          id: "gost",
          label: "GOST ESKD",
          radio: true,
          checked: symbolStandard === "gost",
          onSelect: () => setSymbolStandard("gost"),
        },
        { kind: "separator" },
        { kind: "group", label: message("theme.label") },
        ...THEME_MODES.map((mode) => ({
          kind: "item" as const,
          id: `theme-${mode}`,
          label: message(`theme.mode.${mode}`),
          radio: true,
          checked: theme.mode === mode,
          onSelect: () => theme.setMode(mode),
        })),
      ],
    },
    {
      id: "simulation",
      label: "Simulation",
      entries: adapter?.controlPlayback
        ? [
            {
              kind: "item",
              id: "run",
              label: state.paused ? "Run" : "Pause",
              disabled: playbackDisabled,
              onSelect: () =>
                void controller?.controlPlayback(
                  state.paused ? "play" : "pause",
                ),
            },
            {
              kind: "item",
              id: "step",
              label: "Step",
              disabled: playbackDisabled || !state.paused,
              onSelect: () => void controller?.controlPlayback("step"),
            },
            { kind: "separator" },
            { kind: "group", label: "Speed" },
            ...playbackSpeeds.map((speed) => ({
              kind: "item" as const,
              id: `speed-${speed}`,
              label: `${speed}×`,
              radio: true,
              checked: state.playbackSpeed === speed,
              disabled: playbackDisabled,
              onSelect: () => void controller?.controlPlayback(speed),
            })),
          ]
        : [
            {
              kind: "item",
              id: "run",
              label: "Run",
              disabled: true,
              reason: "The simulation backend is not available.",
              onSelect: () => {},
            },
          ],
    },
    {
      id: "assignment",
      label: "Assignment",
      entries: [
        {
          kind: "item",
          id: "author",
          label: "Author assignment",
          checked: authoringOpen,
          disabled: session.assignment !== null,
          reason: "Close the student assignment first.",
          onSelect: () =>
            setAssignmentPanel((panel) =>
              panel === "author" ? "none" : "author",
            ),
        },
        {
          kind: "item",
          id: "student",
          label: "Student assignment",
          checked: assignmentPanel === "student",
          disabled: authoringOpen,
          reason: "Close the assignment authoring first.",
          onSelect: () =>
            setAssignmentPanel((panel) =>
              panel === "student" ? "none" : "student",
            ),
        },
      ],
    },
    {
      id: "help",
      label: "Help",
      entries: [
        {
          kind: "item",
          id: "shortcuts",
          label: "Keyboard shortcuts",
          shortcut: keyOf("help.shortcuts"),
          onSelect: () => setShortcutsOpen(true),
        },
        { kind: "separator" },
        {
          kind: "item",
          id: "check-updates",
          label: "Check for updates…",
          onSelect: updates.checkNow,
        },
        {
          kind: "item",
          id: "auto-updates",
          label: "Check for updates automatically",
          checked: updates.preference.automatic,
          onSelect: () => updates.setAutomatic(!updates.preference.automatic),
        },
      ],
    },
  ];

  return (
    <main className="workspace">
      <MenuBar menus={menus} />
      <div className="app-toolbar">
        <div className="toolbar-group" role="toolbar" aria-label="File">
          <IconButton
            icon="new"
            label="New"
            shortcut={keyOf("file.new")}
            disabled={projectOperationLocked}
            onClick={() => requestProjectAction("new")}
          />
          <IconButton
            icon="open"
            label="Open"
            shortcut={keyOf("file.open")}
            disabled={projectOperationLocked}
            onClick={() => requestProjectAction("open")}
          />
          <IconButton
            icon="save"
            label="Save"
            shortcut={keyOf("file.save")}
            disabled={projectOperationLocked}
            onClick={() => void saveProjectDirectly()}
          />
        </div>
        <div className="toolbar-group" role="toolbar" aria-label="History">
          <IconButton
            icon="undo"
            label="Undo"
            shortcut={keyOf("edit.undo")}
            disabled={projectOperationLocked || !document.canUndo}
            onClick={() => commandHandler.current({ kind: "undo" })}
          />
          <IconButton
            icon="redo"
            label="Redo"
            shortcut={keyOf("edit.redo")}
            disabled={projectOperationLocked || !document.canRedo}
            onClick={() => commandHandler.current({ kind: "redo" })}
          />
        </div>
        <Palette
          tool={status.tool}
          drawerOpen={drawer.open}
          onToggleDrawer={drawer.toggle}
          disabled={projectOperationLocked}
          railUnavailable={railUnavailable}
          noteUnavailable={noteUnavailable}
          onSelectTool={(next) => editorRef.current?.setTool(next)}
        />
        <div className="toolbar-group" role="toolbar" aria-label="View">
          <IconButton
            icon="fit"
            label="Fit to circuit"
            onClick={() => editorRef.current?.fitToCircuit()}
          />
          <IconButton
            icon="energized"
            label="Energized wires"
            description="Draw the wires that carry voltage while a simulation runs"
            pressed={showEnergizedWires}
            onClick={() => setShowEnergizedWires(!showEnergizedWires)}
          />
        </div>
        {adapter?.controlPlayback && (
          <div
            className="toolbar-group"
            role="toolbar"
            aria-label="Simulation playback"
          >
            <IconButton
              icon={state.paused ? "run" : "pause"}
              label={state.paused ? "Run" : "Pause"}
              disabled={playbackDisabled}
              onClick={() =>
                void controller?.controlPlayback(
                  state.paused ? "play" : "pause",
                )
              }
            />
            <IconButton
              icon="step"
              label="Step"
              description="Advance the paused simulation by one step"
              disabled={playbackDisabled || !state.paused}
              onClick={() => void controller?.controlPlayback("step")}
            />
            <select
              className="toolbar-select"
              aria-label="Simulation speed"
              title="Simulation speed"
              value={state.playbackSpeed}
              disabled={playbackDisabled}
              onChange={(event) => {
                const speed = playbackSpeeds.find(
                  (value) => value === event.target.value,
                );
                if (speed) void controller?.controlPlayback(speed);
              }}
            >
              {playbackSpeeds.map((speed) => (
                <option key={speed} value={speed}>
                  {speed}×
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      {examples !== null && examples.length === 0 && (
        <p className="example-list panel-note" role="status">
          No example circuits are installed.
        </p>
      )}
      {examples !== null && examples.length > 0 && (
        <ul className="example-list" aria-label="Circuit examples">
          {examples.map(([id, title, description]) => (
            <li key={id}>
              <button
                type="button"
                className="toolbar-button"
                disabled={projectOperationLocked}
                onClick={() => {
                  pendingExampleRef.current = id;
                  setExamples(null);
                  requestProjectAction("example");
                }}
              >
                {title}
              </button>
              <p>{description}</p>
            </li>
          ))}
        </ul>
      )}

      <div
        className={
          assignmentPanel !== "none"
            ? "workspace-body workspace-body-authoring"
            : "workspace-body"
        }
      >
        <section className="editor-panel" aria-label="Circuit editor">
          {searchOpen && (
            <CanvasSearch
              schematic={document.schematic}
              labels={labels}
              typeName={searchTypeName}
              focusRequest={searchFocusRequest}
              onChoose={(result) =>
                editorRef.current?.reveal({
                  kind: result.kind,
                  id: result.id,
                })
              }
              onClose={() => {
                setSearchOpen(false);
                editorRef.current?.focusCanvas();
              }}
            />
          )}
          <div
            ref={stageRef}
            className={
              drawer.open && drawer.preferences.docked
                ? "editor-stage editor-stage-docked"
                : "editor-stage"
            }
          >
            {drawer.open && (
              <PartsDrawer
                registry={registry}
                catalog={allowedCatalog(state.catalog, restrictions)}
                preferences={drawer.preferences}
                onPreferencesChange={drawer.setPreferences}
                disabled={projectOperationLocked}
                onChoose={drawer.choose}
                onChooseSupplyTerminal={
                  restrictions === null
                    ? (terminal) =>
                        editorRef.current?.setTool({
                          kind: "supplyTerminal",
                          terminal,
                        })
                    : undefined
                }
                onPlaceAtCenter={drawer.placeAtCenter}
                onDrop={drawer.drop}
                onClose={drawer.close}
                searchRef={drawer.searchRef}
              />
            )}
            <div
              ref={canvasHost}
              className={
                projectOperationLocked
                  ? "editor-canvas editor-canvas-locked"
                  : "editor-canvas"
              }
            />
            {editingNote !== null && noteUnavailable === null && (
              <NoteEditor
                schematic={document.schematic}
                noteId={editingNote.noteId}
                position={editingNote.position}
                enabled={!projectOperationLocked}
                onCommit={setNoteText}
                onDelete={(noteId) => {
                  commandHandler.current({ kind: "deleteNote", id: noteId });
                  closeEditor(true);
                }}
                onClose={() => closeEditor(true)}
              />
            )}
            {editing !== null && (
              <ComponentEditor
                state={state}
                schematic={document.schematic}
                labels={labels}
                componentId={editing.componentId}
                position={editing.position}
                enabled={!projectOperationLocked}
                locked={restrictions?.locked.has(editing.componentId) ?? false}
                onCommit={commitParameter}
                onClear={clearParameter}
                onSetDesignator={
                  documentationAvailable ? setDesignator : undefined
                }
                onSetOutput={(contactId, output) =>
                  documentStore.setContactOutput(contactId, output)
                }
                coils={coils.map((coil) => ({
                  starDelta: functionTypeOf(coil) === "relay_star_delta",
                  id: coil.id,
                  label: labels.get(coil.id) ?? coil.typeId,
                }))}
                onSetDriver={(contactId, coilId) => {
                  try {
                    documentStore.setContactDriver(contactId, coilId);
                    setEditError(null);
                    return null;
                  } catch (error) {
                    const reason =
                      error instanceof Error ? error.message : String(error);
                    setEditError(reason);
                    return reason;
                  }
                }}
                onClose={() => closeEditor(true)}
              />
            )}
          </div>
          <p
            className={
              hint.warning ? "tool-hint tool-hint-warning" : "tool-hint"
            }
            role="status"
          >
            {hint.text}
          </p>
          {editError && (
            <p className="editor-error" role="alert">
              The edit was not applied: {editError}
            </p>
          )}
          {projectError && (
            <p className="editor-error" role="alert">
              The project operation failed: {projectError}
            </p>
          )}
          {editorError && (
            <p className="editor-error" role="alert">
              The canvas could not be initialized: {editorError}
            </p>
          )}
        </section>

        <aside className="side">
          {documentationAvailable && (
            <DrawingDocumentationPanel
              registry={registry}
              schematic={document.schematic}
              store={documentStore}
              disabled={projectOperationLocked}
              onFitSheet={(sheet) =>
                editorRef.current?.fitToBounds(sheetBounds(sheet))
              }
            />
          )}
          {documentationAvailable && (
            <WireDocumentationPanel
              schematic={document.schematic}
              store={documentStore}
              wireId={
                status.selection?.kind === "wire" ? status.selection.id : null
              }
              terminalId={
                status.selection?.kind === "terminal"
                  ? status.selection.id
                  : null
              }
              disabled={projectOperationLocked}
            />
          )}
          <SelectionSummary selections={status.selections} />
          <Inspector
            state={state}
            schematic={document.schematic}
            labels={labels}
            disabled={projectOperationLocked}
            lockedComponents={restrictions?.locked}
            onCommit={commitParameter}
            onClear={clearParameter}
            onSetDesignator={documentationAvailable ? setDesignator : undefined}
          />
          {documentationAvailable && coils.length > 0 && (
            <Panel
              id="linked-controls"
              title="Linked controls"
              headingId="linked-controls-heading"
            >
              <label>
                Coil or time relay for new contacts
                <select
                  value={placementDriver ?? ""}
                  disabled={projectOperationLocked}
                  onChange={(event) =>
                    setPlacementCoilId(event.currentTarget.value || null)
                  }
                >
                  <option value="">Not linked yet (link it later)</option>
                  {coils.map((coil) => (
                    <option key={coil.id} value={coil.id}>
                      {labels.get(coil.id)}
                    </option>
                  ))}
                </select>
              </label>
              {selectedContact && (
                <label>
                  Coil or time relay of the selected contact
                  <select
                    value={selectedContact.driverCoilId ?? ""}
                    disabled={projectOperationLocked}
                    onChange={(event) => {
                      try {
                        documentStore.setContactDriver(
                          selectedContact.id,
                          event.currentTarget.value || undefined,
                        );
                        setEditError(null);
                      } catch (error) {
                        setEditError(
                          error instanceof Error
                            ? error.message
                            : String(error),
                        );
                      }
                    }}
                  >
                    <option value="">Not linked (stays at rest)</option>
                    {coils.map((coil) => (
                      <option key={coil.id} value={coil.id}>
                        {labels.get(coil.id)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {selectedContact?.driverCoilId &&
                coils.some(
                  (coil) =>
                    coil.id === selectedContact.driverCoilId &&
                    functionTypeOf(coil) === "relay_star_delta",
                ) && (
                  <label>
                    Output of the star-delta relay
                    <select
                      value={
                        "driverOutput" in selectedContact &&
                        selectedContact.driverOutput
                          ? "delta"
                          : "star"
                      }
                      disabled={projectOperationLocked}
                      onChange={(event) =>
                        documentStore.setContactOutput(
                          selectedContact.id,
                          event.currentTarget.value === "delta"
                            ? "delta"
                            : undefined,
                        )
                      }
                    >
                      <option value="star">Star</option>
                      <option value="delta">Delta</option>
                    </select>
                  </label>
                )}
            </Panel>
          )}
          {documentationAvailable &&
            selectedSupply &&
            (selectedSupply.typeId === "three_phase_source_star" ||
              selectedSupply.typeId === "three_phase_source_delta") && (
              <DistributedSupplyPanel
                key={selectedSupply.id}
                source={selectedSupply}
                store={documentStore}
                disabled={projectOperationLocked}
              />
            )}
          <RailPanel
            rails={document.schematic.rails}
            selectedId={selectedRailId}
            diagnostics={state.diagnostics}
            disabled={projectOperationLocked}
            unavailable={railUnavailable}
            onSelect={(id) =>
              editorRef.current?.select(id ? { kind: "rail", id } : null)
            }
            onCreate={(fields: RailFields) => {
              const reason = applyRailCommand({ kind: "addRail", ...fields });
              if (reason === null) {
                const created = documentStore
                  .getState()
                  .schematic.rails.find((rail) => rail.name === fields.name);
                if (created) {
                  editorRef.current?.select({ kind: "rail", id: created.id });
                }
              }
              return reason;
            }}
            onEdit={(id, patch) =>
              applyRailCommand({ kind: "editRail", railId: id, patch })
            }
            onDelete={(id) => {
              applyRailCommand({ kind: "deleteRail", railId: id });
            }}
          />
          <MultimeterPanel
            ref={multimeterRef}
            port={probes}
            state={state}
            schematic={document.schematic}
            labels={labels}
            canvasActive={status.tool.kind === "probe"}
            onUseCanvas={() =>
              editorRef.current?.setTool({
                kind: status.tool.kind === "probe" ? "select" : "probe",
              })
            }
            onMarkers={showProbeMarkers}
          />
          <ResultPanel
            state={state}
            labels={labels}
            outputComponentId={DIVIDER_OUTPUT_COMPONENT_ID}
            railNames={railNames}
            wireNumbers={wireNumbers}
          />
          <DevicePanel
            state={state}
            schematic={document.schematic}
            labels={labels}
            onOperate={(componentId, action) =>
              operateHandler.current(componentId, action)
            }
          />
          <AnalysisPanel
            available={analysisPort.available}
            schematic={document.schematic}
            labels={labels}
            pinsOf={pinsOf}
            run={state.run}
            latestStep={
              state.snapshot ? state.snapshot.metadata.simulationStep : null
            }
            view={analysis.view}
            disabled={projectOperationLocked}
            onStart={analysis.start}
            onCancel={analysis.cancel}
            onClear={analysis.clear}
            onExport={(result) => void exportAnalysis(result)}
            exportMessage={analysisExportMessage}
          />
          <HistoryPanel
            history={document.history}
            disabled={projectOperationLocked}
            onGo={(index) => documentStore.goToHistory(index)}
          />
        </aside>

        {authoringOpen && (
          <AssignmentPanel
            draftStore={draftStore}
            authoring={authoring}
            catalog={state.catalog}
            document={document.schematic}
            layout={state.run?.layout ?? null}
            disabled={projectOperationLocked}
            onShowCircuit={showAssignmentCircuit}
            faultView={{
              shown: faultViewShown,
              failed: state.status === "failed",
              diagnostics: state.diagnostics,
            }}
            onFaultViewChange={setFaultViewShown}
            onClose={() => setAssignmentPanel("none")}
          />
        )}
        {assignmentPanel === "student" && (
          <StudentPanel
            sessionStore={sessionStore}
            port={assignments}
            catalog={state.catalog}
            document={document.schematic}
            labels={labels}
            disabled={projectOperationLocked}
            fileErrors={studentFileErrors}
            circuit={{
              failed: state.status === "failed",
              diagnostics: state.diagnostics,
            }}
            onOpen={() => requestProjectAction("assignment")}
            onClose={() => {
              sessionStore.close();
              setStudentFileErrors(null);
              setAssignmentPanel("none");
              editorRef.current?.setTool(IDLE_STATUS.tool);
            }}
          />
        )}

        <Oscilloscope
          simulation={state}
          scope={scope}
          hasHighFrequencySource={document.schematic.components.some(
            (component) =>
              (component.typeId === "ac_voltage_source" ||
                component.typeId === "three_phase_source_star" ||
                component.typeId === "three_phase_source_delta") &&
              component.parameters.frequencyHz > 100,
          )}
          labels={labels}
          onToggleSignal={(key) => scopeController?.toggleSignal(key)}
          onWindowChange={(seconds) =>
            scopeController?.setWindowSeconds(seconds)
          }
        />
      </div>

      <StatusBar
        simulation={state}
        showSpeed={adapter?.controlPlayback !== undefined}
        dirty={document.isDirty}
        autosaveNotice={autosave.notice}
        symbolStandard={symbolStandard}
        developmentNote={
          usingMockAdapter ? "Development build: simulated results" : null
        }
      />
      {shortcutsOpen && (
        <ShortcutWindow
          platform={detectPlatform()}
          onClose={() => setShortcutsOpen(false)}
        />
      )}
      {recovery.pending !== null && (
        <RecoveryDialog
          recovery={recovery.pending}
          disabled={recovery.busy}
          error={recovery.error}
          onRestore={recovery.restore}
          onDiscard={recovery.discard}
        />
      )}
      {updates.view !== null && (
        <UpdateDialog
          view={updates.view}
          dirty={document.isDirty}
          onInstall={updates.install}
          onClose={updates.close}
        />
      )}
      {pendingAction !== null && (
        <UnsavedChangesDialog
          closing={pendingAction === "close"}
          disabled={projectBusy}
          onChoice={(choice) => void resolvePendingAction(choice)}
        />
      )}
    </main>
  );
}
