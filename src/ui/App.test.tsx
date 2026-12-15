import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { App } from "./App";

describe("application shell", () => {
  it("renders the menu bar, the toolbar, the editor host and the side panels", () => {
    const markup = renderToStaticMarkup(<App />);

    // A strict desktop frame: no web-page heading (Stage 19 contract, section 2).
    expect(markup).not.toContain("Circuit workspace");
    expect(markup).not.toContain("OPEN CIRCUIT");
    expect(markup).toContain('role="menubar"');
    for (const menu of [
      "File",
      "Edit",
      "View",
      "Simulation",
      "Assignment",
      "Help",
    ]) {
      expect(markup).toContain(`>${menu}</button>`);
    }
    expect(markup).toContain('aria-label="Circuit editor"');
    expect(markup).toContain("editor-canvas");
    for (const command of ["New", "Open", "Save", "Fit to circuit"]) {
      expect(markup).toContain(`aria-label="${command}"`);
    }
    expect(markup).toContain('title="Save (Ctrl+S)"');
    expect(markup).toContain('aria-label="Component palette"');
    // Nothing to undo or redo in a freshly opened document.
    expect(markup).toMatch(/<button[^>]*aria-label="Undo"[^>]*disabled=""/);
    expect(markup).toMatch(/<button[^>]*aria-label="Redo"[^>]*disabled=""/);
    expect(markup).toMatch(
      /<button[^>]*aria-label="Energized wires"[^>]*aria-pressed="true"/,
    );
    expect(markup).toContain("Inspector");
    expect(markup).toContain("Results");
  });

  it("keeps the assignment panels closed until they are asked for", () => {
    const markup = renderToStaticMarkup(<App />);

    expect(markup).toContain(">Assignment</button>");
    expect(markup).not.toContain('aria-label="Assignment authoring"');
    expect(markup).not.toContain('aria-label="Student assignment"');
    expect(markup).toContain('class="workspace-body"');
    // Without an assignment nothing is locked and the palette is not limited.
    expect(markup).not.toContain("locked by the assignment");
  });

  it("waits for the backend before showing any reading", () => {
    const markup = renderToStaticMarkup(<App />);

    expect(markup).toContain("Waiting for the component catalog.");
    expect(markup).toContain("Waiting for the simulation backend");
    expect(markup).not.toContain("NaN");
    expect(markup).not.toContain("2.499875");
  });

  it("shows a status bar and no developer text", () => {
    const markup = renderToStaticMarkup(<App />);

    expect(markup).toContain('class="status-bar"');
    expect(markup).toContain(">Not running<");
    expect(markup).toContain(">IEC 60617<");
    // Stage 19 contract, section 6: no developer wording in the running application.
    expect(markup).not.toContain("Desktop shell ready");
    expect(markup).not.toContain("Values come from the Rust engine only.");
    expect(markup).not.toContain("Development");
  });
});
