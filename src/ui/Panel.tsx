import { useState, type CSSProperties, type ReactNode } from "react";
import { Icon } from "./icons";

/** Where the collapsed panels are remembered: a per-user preference, never in a project. */
export const PANEL_STORAGE_KEY = "open-circuit.panels.collapsed";

/** The panels a user has collapsed, read from the preference; none when it cannot be read. */
export function readCollapsedPanels(
  storage: Pick<Storage, "getItem"> | null,
): ReadonlySet<string> {
  try {
    const stored = storage?.getItem(PANEL_STORAGE_KEY);
    const parsed: unknown = stored ? JSON.parse(stored) : [];
    return new Set(
      Array.isArray(parsed)
        ? parsed.filter((entry): entry is string => typeof entry === "string")
        : [],
    );
  } catch {
    return new Set();
  }
}

/** Stores the collapsed panels; a storage that refuses the write leaves the preference as it was. */
export function writeCollapsedPanels(
  storage: Pick<Storage, "setItem"> | null,
  collapsed: ReadonlySet<string>,
): void {
  try {
    storage?.setItem(PANEL_STORAGE_KEY, JSON.stringify([...collapsed].sort()));
  } catch {
    // The choice lives for the session only.
  }
}

function browserStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export interface PanelProps {
  /** The panel's stable name, under which its collapsed state is remembered. */
  readonly id: string;
  readonly title: string;
  /** The id of the heading, which names the panel for assistive technology. */
  readonly headingId: string;
  /** Collapsed until the user expands it, the first time. */
  readonly defaultCollapsed?: boolean;
  /** The panel's own actions, as icon buttons beside the title. */
  readonly actions?: ReactNode;
  readonly className?: string;
  /** Inline style of the panel, for a height the user chose; not applied while it is collapsed. */
  readonly style?: CSSProperties;
  readonly busy?: boolean;
  readonly children: ReactNode;
}

/**
 * A docked side or bottom panel (docs/contracts/stage-19-interface-design.md section 4): a header
 * row with the title, the panel's actions and the button that collapses it, then its body. A
 * collapsed panel keeps its (hidden) body element and renders none of its content.
 */
export function Panel({
  id,
  title,
  headingId,
  defaultCollapsed = false,
  actions,
  className,
  style,
  busy,
  children,
}: PanelProps) {
  const [collapsed, setCollapsed] = useState(() => {
    const stored = readCollapsedPanels(browserStorage());
    return stored.has(id) || (defaultCollapsed && !stored.has(`${id}:open`));
  });
  const bodyId = `${id}-panel-body`;

  const toggle = () => {
    const next = !collapsed;
    setCollapsed(next);
    const storage = browserStorage();
    const stored = new Set(readCollapsedPanels(storage));
    stored.delete(id);
    stored.delete(`${id}:open`);
    if (next) stored.add(id);
    else if (defaultCollapsed) stored.add(`${id}:open`);
    writeCollapsedPanels(storage, stored);
  };

  return (
    <section
      className={className ? `side-panel ${className}` : "side-panel"}
      aria-labelledby={headingId}
      aria-busy={busy}
      style={collapsed ? undefined : style}
      data-collapsed={collapsed || undefined}
    >
      <div className="panel-header">
        <h2 id={headingId}>{title}</h2>
        {actions !== undefined && (
          <div className="panel-actions">{actions}</div>
        )}
        <button
          type="button"
          className="icon-button panel-collapse"
          aria-expanded={!collapsed}
          aria-controls={bodyId}
          aria-label={`${collapsed ? "Expand" : "Collapse"} ${title}`}
          title={collapsed ? "Expand" : "Collapse"}
          onClick={toggle}
        >
          <Icon name={collapsed ? "chevronRight" : "chevronDown"} />
        </button>
      </div>
      <div className="panel-body" id={bodyId} hidden={collapsed}>
        {collapsed ? null : children}
      </div>
    </section>
  );
}
