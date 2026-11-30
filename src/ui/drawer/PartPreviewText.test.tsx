import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { symbols, type SymbolRegistry } from "../../symbols";
import { PartPreview, symbolBounds } from "./PartPreview";

// The text primitive of a symbol (issue #374) in the picture of a part in the drawer.

const withText = (position: { x: number; y: number }): SymbolRegistry => ({
  ...symbols,
  resistor: {
    ...symbols.resistor!,
    primitives: [
      ...symbols.resistor!.primitives,
      { kind: "text", text: "A1", position },
    ],
  },
});

describe("a text primitive in the part preview", () => {
  const symbol = withText({ x: 0, y: -2 }).resistor!;

  it("is drawn as text in the preview and widens its bounds", () => {
    const plain = symbolBounds(symbols.resistor!.primitives)!;
    const bounds = symbolBounds(symbol.primitives)!;

    expect(bounds.minY).toBeLessThan(plain.minY);
    expect(
      renderToStaticMarkup(<PartPreview symbol={symbol} name="Resistor" />),
    ).toContain(">A1</text>");
  });
});
