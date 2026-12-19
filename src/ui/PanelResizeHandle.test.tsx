import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { heightForDrag } from "./panelHeight";
import { PanelResizeHandle } from "./PanelResizeHandle";

describe("the resize handle of a bottom panel", () => {
  it("is a focusable horizontal separator with a name and its height and limits", () => {
    const html = renderToStaticMarkup(
      <PanelResizeHandle
        label="Resize the panel"
        height={200}
        measure={() => 200}
        onResize={() => {}}
        onCommit={() => {}}
      />,
    );

    expect(html).toContain('role="separator"');
    expect(html).toContain('aria-orientation="horizontal"');
    expect(html).toContain('aria-label="Resize the panel"');
    expect(html).toContain('aria-valuenow="200"');
    expect(html).toContain('aria-valuemin="104"');
    expect(html).toContain('tabindex="0"');
  });
});

describe("dragging the edge of a bottom panel", () => {
  it("makes the panel taller when dragged up and shorter when dragged down", () => {
    expect(heightForDrag(200, 500, 450, 1000)).toBe(250);
    expect(heightForDrag(200, 500, 560, 1000)).toBe(140);
  });

  it("holds the drag within the limits", () => {
    expect(heightForDrag(200, 500, -4000, 1000)).toBe(600);
    expect(heightForDrag(200, 500, 4000, 1000)).toBe(104);
  });
});
