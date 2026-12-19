import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  Panel,
  PANEL_STORAGE_KEY,
  readCollapsedPanels,
  writeCollapsedPanels,
} from "./Panel";

// The docked panel of the Stage 19 contract (docs/contracts/stage-19-interface-design.md
// section 4, issue 457).

function memory(initial?: string) {
  const items = new Map<string, string>();
  if (initial !== undefined) items.set(PANEL_STORAGE_KEY, initial);
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  };
}

describe("a docked panel", () => {
  it("has a header with its heading, its actions and the collapse button, then its body", () => {
    const html = renderToStaticMarkup(
      <Panel
        id="results"
        title="Results"
        headingId="results-heading"
        actions={<button type="button">Export</button>}
      >
        <p>Body</p>
      </Panel>,
    );

    expect(html).toContain('aria-labelledby="results-heading"');
    expect(html).toContain('<h2 id="results-heading">Results</h2>');
    expect(html).toContain('class="panel-actions"');
    expect(html).toMatch(
      /<button[^>]*panel-collapse[^>]*aria-expanded="true"[^>]*aria-controls="results-panel-body"[^>]*aria-label="Collapse Results"/,
    );
    expect(html).toContain('<div class="panel-body" id="results-panel-body">');
    expect(html).toContain("<p>Body</p>");
  });

  it("starts collapsed when asked, with its body element hidden and its content not rendered", () => {
    const html = renderToStaticMarkup(
      <Panel
        id="drawing-documentation"
        title="Drawing documentation"
        headingId="heading"
        defaultCollapsed
      >
        <p>Body</p>
      </Panel>,
    );

    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-label="Expand Drawing documentation"');
    expect(html).toContain('data-collapsed="true"');
    expect(html).toContain('id="drawing-documentation-panel-body" hidden=""');
    expect(html).not.toContain("<p>Body</p>");
  });
});

describe("the remembered collapsed panels", () => {
  it("are a per-user preference stored as a sorted list of panel names", () => {
    const storage = memory();

    writeCollapsedPanels(storage, new Set(["results", "history"]));

    expect(storage.items.get(PANEL_STORAGE_KEY)).toBe('["history","results"]');
    expect([...readCollapsedPanels(storage)].sort()).toEqual([
      "history",
      "results",
    ]);
  });

  it.each(["", "not json", "{}", '[1, "results"]'])(
    "read back only the names of a damaged preference %j",
    (stored) => {
      const panels = readCollapsedPanels(memory(stored));
      expect([...panels].every((name) => typeof name === "string")).toBe(true);
    },
  );

  it("survive a storage that cannot be read or written", () => {
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("full");
      },
    };

    expect(readCollapsedPanels(broken).size).toBe(0);
    expect(() => writeCollapsedPanels(broken, new Set(["a"]))).not.toThrow();
    expect(readCollapsedPanels(null).size).toBe(0);
  });

  it("applies a height the user chose, but not while it is collapsed", () => {
    const open = renderToStaticMarkup(
      <Panel id="a" title="A" headingId="a-heading" style={{ height: "300px" }}>
        body
      </Panel>,
    );
    const collapsed = renderToStaticMarkup(
      <Panel
        id="b"
        title="B"
        headingId="b-heading"
        defaultCollapsed
        style={{ height: "300px" }}
      >
        body
      </Panel>,
    );

    expect(open).toContain("height:300px");
    expect(collapsed).not.toContain("height:300px");
    expect(collapsed).toContain("data-collapsed");
  });
});
