import { describe, expect, it, vi } from "vitest";
import { holdFocusOnBackdrop } from "./dialogFocus";

describe("a press on the backdrop of a modal dialog", () => {
  it("is cancelled, so the focus stays in the dialog and Tab stays trapped", () => {
    const backdrop = {};
    const preventDefault = vi.fn();

    holdFocusOnBackdrop({
      target: backdrop,
      currentTarget: backdrop,
      preventDefault,
    });

    expect(preventDefault).toHaveBeenCalledOnce();
  });

  it("leaves a press inside the dialog alone, so its buttons and fields keep working", () => {
    const preventDefault = vi.fn();

    holdFocusOnBackdrop({
      target: {},
      currentTarget: {},
      preventDefault,
    });

    expect(preventDefault).not.toHaveBeenCalled();
  });
});
