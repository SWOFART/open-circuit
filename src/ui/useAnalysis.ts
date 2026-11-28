import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import {
  AnalysisController,
  type AnalysisView,
  type CurrentInputs,
  type StaleAnchor,
} from "../store/analysisController";
import type { AnalysisPort } from "../store/analysisPort";
import type { AnalysisRequest } from "../generated/AnalysisRequest";

export interface AnalysisHandle {
  readonly view: AnalysisView;
  readonly start: (request: AnalysisRequest, anchor: StaleAnchor) => void;
  readonly cancel: () => void;
  readonly clear: () => void;
}

/**
 * One analysis job of this window, followed on the controller. Whenever the drawing or the run
 * changes, the controller is told, so a job that no longer answers what is on screen is
 * cancelled and a result already shown is marked out of date.
 */
export function useAnalysis(
  port: AnalysisPort,
  current: CurrentInputs,
): AnalysisHandle {
  const latest = useRef(current);
  latest.current = current;
  const controller = useMemo(
    () => new AnalysisController(port, () => latest.current),
    [port],
  );
  useEffect(() => () => controller.dispose(), [controller]);

  const view = useSyncExternalStore(
    controller.subscribe,
    controller.getView,
    controller.getView,
  );

  useEffect(() => {
    controller.notifyChange();
  }, [controller, current.schematic, current.run]);

  const start = useCallback(
    (request: AnalysisRequest, anchor: StaleAnchor) => {
      void controller.start(request, anchor);
    },
    [controller],
  );
  const cancel = useCallback(() => void controller.cancel(), [controller]);
  const clear = useCallback(() => controller.clear(), [controller]);

  return { view, start, cancel, clear };
}
