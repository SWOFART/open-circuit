import type { OperateAction } from "../editor/interaction";
import type { DeviceState } from "../generated/DeviceState";
import type { OperatorPosition } from "../generated/OperatorPosition";

/**
 * The position to request for a user action, from the state the Engine last reported for
 * the device. A switch toggles to the other position; a push button is pressed and
 * released. It is null when there is no state to go by, or the device is not the kind the
 * action is for: the interface then sends nothing instead of guessing.
 */
export function operatorPosition(
  action: OperateAction,
  state: DeviceState | undefined,
): OperatorPosition | null {
  switch (action) {
    case "toggle":
      if (state?.kind === "keySwitch")
        return state.position === "on" ? "open" : "closed";
      // The change-over switch changes over between its two throws.
      if (state?.kind === "selectorSwitch")
        return state.position === "left"
          ? "right"
          : state.position === "right"
            ? "left"
            : null;
      return state?.kind === "switch"
        ? state.position === "closed"
          ? "open"
          : "closed"
        : null;
    case "press":
      return state?.kind === "pushButton" ||
        state?.kind === "limitSwitch" ||
        state?.kind === "emergencyStop"
        ? "pressed"
        : null;
    case "release":
      return state?.kind === "pushButton" || state?.kind === "limitSwitch"
        ? "released"
        : null;
    case "reset":
      if (state?.kind === "emergencyStop") return "reset";
      return state?.kind === "fuse" && state.state === "tripped"
        ? "pressed"
        : null;
    case "left":
    case "center":
    case "right":
      return state?.kind === "selectorSwitch" ? action : null;
  }
}
