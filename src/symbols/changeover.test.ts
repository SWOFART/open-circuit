import { describe, expect, it } from "vitest";
import type { DeviceState } from "../generated/DeviceState";
import { symbols } from ".";

const stateOf = (state: Record<string, unknown>): DeviceState =>
  state as DeviceState;

describe("the change-over switch and the change-over push button", () => {
  it.each(["switch_changeover", "push_button_changeover"] as const)(
    "put the pins of %s where the selector has them and can be operated",
    (typeId) => {
      expect(symbols[typeId]?.pins).toEqual(symbols.selector_switch?.pins);
      expect(symbols[typeId]?.operatingArea).toBeDefined();
    },
  );

  it("draw the blade on the throw the Engine reported for the switch", () => {
    const left = JSON.stringify(
      symbols.switch_changeover?.drawn?.(
        stateOf({ kind: "selectorSwitch", position: "left" }),
      ),
    );
    const right = JSON.stringify(
      symbols.switch_changeover?.drawn?.(
        stateOf({ kind: "selectorSwitch", position: "right" }),
      ),
    );

    expect(left).not.toEqual(right);
    // Before the first result the switch is on its first throw.
    expect(JSON.stringify(symbols.switch_changeover?.primitives)).toEqual(left);
  });

  it("draw the push button released at rest and pushed in while pressed", () => {
    const released = JSON.stringify(
      symbols.push_button_changeover?.drawn?.(
        stateOf({ kind: "limitSwitch", position: "released" }),
      ),
    );
    const pressed = JSON.stringify(
      symbols.push_button_changeover?.drawn?.(
        stateOf({ kind: "limitSwitch", position: "pressed" }),
      ),
    );

    expect(pressed).not.toEqual(released);
    expect(JSON.stringify(symbols.push_button_changeover?.primitives)).toEqual(
      released,
    );
  });
});
