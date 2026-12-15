import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Dialog, orderedActions, type DialogAction } from "./Dialog";
import { RecoveryDialog } from "./RecoveryDialog";
import { UnsavedChangesDialog } from "./UnsavedChangesDialog";

// The one dialog layout and the ban on glyphs as icons (docs/contracts/stage-19-interface-design.md
// sections 4 and 5, issue 458).

const noop = () => {};

function buttonLabels(html: string): string[] {
  return [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map(
    (match) => match[1] ?? "",
  );
}

describe("the dialog layout", () => {
  it("puts the other actions first, then Cancel, then the default action", () => {
    const actions: DialogAction[] = [
      { kind: "default", label: "Save", onClick: noop },
      { kind: "cancel", label: "Cancel", onClick: noop },
      { kind: "other", label: "Discard", onClick: noop },
    ];

    expect(orderedActions(actions).map((action) => action.label)).toEqual([
      "Discard",
      "Cancel",
      "Save",
    ]);
  });

  it("is a labelled modal dialog with its title, body and marked default action", () => {
    const html = renderToStaticMarkup(
      <Dialog
        role="dialog"
        titleId="title"
        title="Title"
        descriptionId="body"
        actions={[{ kind: "default", label: "Close", onClick: noop }]}
      >
        <p id="body">Body</p>
      </Dialog>,
    );

    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-labelledby="title"');
    expect(html).toContain('aria-describedby="body"');
    expect(html).toContain('<h2 id="title">Title</h2>');
    expect(html).toMatch(/class="toolbar-button dialog-default"[^>]*>Close</);
  });

  it("is the layout of the unsaved changes and recovery dialogs", () => {
    expect(
      buttonLabels(
        renderToStaticMarkup(
          <UnsavedChangesDialog closing disabled={false} onChoice={noop} />,
        ),
      ),
    ).toEqual(["Discard", "Cancel", "Save"]);
    expect(
      buttonLabels(
        renderToStaticMarkup(
          <RecoveryDialog
            recovery={
              {
                kind: "offer",
                writtenAtMs: 0,
                sourcePath: null,
              } as Parameters<typeof RecoveryDialog>[0]["recovery"]
            }
            disabled={false}
            error={null}
            onRestore={noop}
            onDiscard={noop}
          />,
        ),
      ),
    ).toEqual(["Discard", "Restore"]);
  });
});

describe("the interface sources", () => {
  // Arrows, technical and geometric symbols, dingbats and stars, and the emoji planes.
  const GLYPH = /[←-⇿⌀-⏿■-➿⬀-⯿\u{1F000}-\u{1FAFF}]/u;

  function files(directory: string): string[] {
    return readdirSync(directory).flatMap((entry) => {
      const path = join(directory, entry);
      if (statSync(path).isDirectory()) return files(path);
      return /\.(ts|tsx|css)$/.test(entry) && !/\.test\./.test(entry)
        ? [path]
        : [];
    });
  }

  it("use no glyph or emoji, so no icon or state mark is a typed character", () => {
    const source = join(process.cwd(), "src");
    const offenders = [...files(join(source, "ui")), join(source, "styles.css")]
      .filter((path) => GLYPH.test(readFileSync(path, "utf8")))
      .map((path) => relative(process.cwd(), path).split(sep).join("/"));

    expect(offenders).toEqual([]);
  });
});
