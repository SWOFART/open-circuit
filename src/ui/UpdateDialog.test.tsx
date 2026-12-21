import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { UpdateDialog, type UpdateView } from "./UpdateDialog";

const html = (view: UpdateView, dirty = false) =>
  renderToStaticMarkup(
    <UpdateDialog
      view={view}
      dirty={dirty}
      onInstall={() => {}}
      onClose={() => {}}
    />,
  );

const available: UpdateView = {
  kind: "available",
  version: "0.2.0",
  currentVersion: "0.1.0",
  notes: "Fixes and <b>more</b>.",
};

describe("the update dialog", () => {
  it("offers Install and Later, with Install as the default, and says the application closes", () => {
    const markup = html(available);
    expect(markup).toContain("Version 0.2.0 is available");
    expect(markup).toContain(">Later<");
    expect(markup).toContain(">Install<");
    expect(markup.indexOf(">Later<")).toBeLessThan(markup.indexOf(">Install<"));
    expect(markup).toContain("The application closes to install the update.");
    expect(markup).not.toContain("Save and install");
  });

  it("shows the notes as text, never as markup", () => {
    const markup = html(available);
    expect(markup).toContain("Fixes and &lt;b&gt;more&lt;/b&gt;.");
    expect(markup).not.toContain("<b>more</b>");
  });

  it("asks to save first when there are unsaved changes, and does not install silently", () => {
    const markup = html(available, true);
    expect(markup).toContain("You have unsaved changes.");
    expect(markup).toContain("Install without saving");
    expect(markup).toContain("Save and install");
    expect(markup).toContain(">Later<");
  });

  it("says plainly when there is nothing to install, when it cannot check, and when it fails", () => {
    expect(html({ kind: "upToDate" })).toContain("newest version");
    expect(html({ kind: "unavailable" })).toContain("installed application");
    expect(html({ kind: "checking" })).toContain("Checking for updates");
    const failed = html({ kind: "failed", message: "Could not reach it." });
    expect(failed).toContain("Could not reach it.");
    expect(failed).toContain('role="alert"');
  });

  it("holds the dialog while the update installs", () => {
    const markup = html({ kind: "installing" });
    expect(markup).toContain("Installing…");
    expect(markup).toContain("disabled");
  });
});
