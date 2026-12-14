/**
 * The title of the main window (docs/contracts/stage-19-interface-design.md section 2): the
 * application's name, the project's name, and an asterisk while there are unsaved changes.
 */
export function windowTitle(documentName: string, dirty: boolean): string {
  const name = documentName.trim() === "" ? "Untitled" : documentName.trim();
  return `Open Circuit - ${name}${dirty ? " *" : ""}`;
}
