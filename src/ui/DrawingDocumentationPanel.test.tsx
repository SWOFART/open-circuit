import { Children, isValidElement, useState, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { SchematicDocumentStore } from "../store/document";
import { dividerSchematic } from "../store/fixtures";
import { saveDrawing } from "../store/projectFiles";
import { symbolRegistries, type SymbolRegistry } from "../symbols";
import { DrawingDocumentationPanel } from "./DrawingDocumentationPanel";

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true }));
vi.mock("../store/projectFiles", () => ({
  saveDrawing: vi.fn(async () => true),
}));
vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  return {
    ...react,
    useEffect: vi.fn(),
    useMemo: (calculate: () => unknown) => calculate(),
    useState: vi.fn((initial: unknown) => [initial, vi.fn()]),
  };
});

function exportButton(node: ReactNode): (() => void) | undefined {
  for (const child of Children.toArray(node)) {
    if (
      !isValidElement<{
        children?: ReactNode;
        disabled?: boolean;
        onClick?: () => void;
      }>(child)
    )
      continue;
    if (child.type === "button" && child.props.children === "SVG") {
      expect(child.props.disabled).toBe(false);
      return child.props.onClick;
    }
    const nested = exportButton(child.props.children);
    if (nested) return nested;
  }
}

describe("drawing export notation", () => {
  it("exports each notation from the same saved schematic", async () => {
    const store = new SchematicDocumentStore({
      ...dividerSchematic,
      components: [
        {
          id: "00000000-0000-4000-8000-00000000000a",
          typeId: "switch_spst",
          position: { x: 0, y: 0 },
          rotationDeg: 0,
          parameters: { closedResistanceOhms: 0.1 },
        },
      ],
      wires: [],
      referenceMarkers: [],
    });
    const schematic = store.getState().schematic;

    function exportAs(registry: SymbolRegistry) {
      vi.mocked(useState).mockReturnValueOnce([true, vi.fn()]);
      const panel = DrawingDocumentationPanel({
        schematic,
        store,
        registry,
        disabled: false,
        onFitSheet: vi.fn(),
      });
      const click = exportButton(panel);
      expect(click).toBeDefined();
      click?.();
    }

    exportAs(symbolRegistries.iec);
    exportAs(symbolRegistries.gost);
    await vi.waitFor(() => expect(saveDrawing).toHaveBeenCalledTimes(2));
    const [[iecKind, iec], [gostKind, gost]] =
      vi.mocked(saveDrawing).mock.calls;
    expect([iecKind, gostKind]).toEqual(["svg", "svg"]);
    expect(iec).toContain("<svg");
    expect(gost).toContain("<svg");
    expect(gost).not.toEqual(iec);
    expect(store.getState().schematic).toBe(schematic);
  });
});
