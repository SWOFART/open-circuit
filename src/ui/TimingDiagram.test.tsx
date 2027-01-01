import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import catalogJson from "../../tests/golden/stage-1-catalog.json";
import type { ComponentCatalog } from "../generated/ComponentCatalog";
import { TimingDiagram } from "./TimingDiagram";

const catalog = catalogJson as ComponentCatalog;
const relays = catalog.componentTypes
  .map((entry) => entry.typeId)
  .filter((typeId) => typeId.startsWith("relay_") && typeId !== "relay_spdt");

it("draws a described diagram for every time relay", () => {
  expect(relays).toHaveLength(9);
  for (const typeId of relays) {
    const markup = renderToStaticMarkup(<TimingDiagram typeId={typeId} />);
    expect(markup).toContain('role="img"');
    expect(markup).toContain('aria-label="Timing diagram"');
  }
});

it("draws nothing for a part that is not a time relay", () => {
  expect(renderToStaticMarkup(<TimingDiagram typeId="relay_spdt" />)).toBe("");
});
