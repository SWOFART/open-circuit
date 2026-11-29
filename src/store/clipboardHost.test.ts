import { beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({
  inTauri: true,
  calls: [] as string[],
  text: "from the system clipboard",
}));

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => tauri.inTauri,
  invoke: (command: string) => {
    tauri.calls.push(command);
    return Promise.resolve(tauri.text);
  },
}));

import { readClipboardText } from "./clipboardHost";

describe("reading the clipboard", () => {
  beforeEach(() => {
    tauri.inTauri = true;
    tauri.calls = [];
    vi.unstubAllGlobals();
  });

  it("is a native read in the desktop application, which asks the browser for nothing", async () => {
    const browserRead = vi.fn(() => Promise.resolve("from the browser"));
    vi.stubGlobal("navigator", { clipboard: { readText: browserRead } });

    await expect(readClipboardText()).resolves.toBe(
      "from the system clipboard",
    );

    expect(tauri.calls).toEqual(["read_clipboard_text"]);
    expect(browserRead).not.toHaveBeenCalled();
  });

  it("uses the browser clipboard in the web build", async () => {
    tauri.inTauri = false;
    vi.stubGlobal("navigator", {
      clipboard: { readText: () => Promise.resolve("from the browser") },
    });

    await expect(readClipboardText()).resolves.toBe("from the browser");
    expect(tauri.calls).toEqual([]);
  });

  it("passes a native refusal on, so the paste says the clipboard could not be read", async () => {
    // clipboardActions turns any rejection into its message; the host must not swallow one.
    vi.resetModules();
    vi.doMock("@tauri-apps/api/core", () => ({
      isTauri: () => true,
      invoke: () => Promise.reject("The clipboard holds no text."),
    }));
    const { readClipboardText: read } = await import("./clipboardHost");

    await expect(read()).rejects.toBe("The clipboard holds no text.");
  });
});
