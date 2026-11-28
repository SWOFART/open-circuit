import { invoke, isTauri } from "@tauri-apps/api/core";

/**
 * The text of the system clipboard. The desktop application reads it natively, because the
 * embedded browser asks the user for permission before it lets a page read the clipboard; the web
 * build uses the browser's own clipboard.
 */
export function readClipboardText(): Promise<string> {
  return isTauri()
    ? invoke<string>("read_clipboard_text")
    : navigator.clipboard.readText();
}
