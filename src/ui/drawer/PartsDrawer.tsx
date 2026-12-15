import { useEffect, useRef, useState } from "react";
import type { ComponentCatalog } from "../../generated/ComponentCatalog";
import type { ComponentCatalogEntry } from "../../generated/ComponentCatalogEntry";
import type { ComponentTypeId } from "../../generated/ComponentTypeId";
import { symbols, type SymbolRegistry } from "../../symbols";
import { message } from "../messages";
import {
  buildDrawerView,
  searchKeyAction,
  type DrawerGroup,
} from "./drawerModel";
import {
  clampDrawerWidth,
  DRAWER_MAX_WIDTH,
  DRAWER_MIN_WIDTH,
  toggleFavorite,
  type DrawerPreferences,
} from "./drawerPreferences";
import {
  TERMINAL_NAMES,
  type TerminalName,
} from "../../editor/supplyTerminals";
import { categoryKey } from "./partSearch";
import { PartPreview } from "./PartPreview";
import { IconButton } from "../IconButton";
import { Icon } from "../icons";

export const DRAWER_ID = "parts-drawer";
const LISTBOX_ID = "parts-drawer-list";
const DRAG_THRESHOLD_PX = 4;
const RESIZE_STEP_PX = 20;

export interface PartsDrawerProps {
  /** The catalog already limited by an assignment; null until it has loaded. */
  readonly catalog: ComponentCatalog | null;
  readonly registry?: SymbolRegistry;
  readonly preferences: DrawerPreferences;
  readonly onPreferencesChange: (next: DrawerPreferences) => void;
  readonly disabled?: boolean;
  /** Click or Enter: select the placement tool for the part. */
  readonly onChoose: (typeId: ComponentTypeId) => void;
  /** Shift+Enter: place one part at the center of the canvas. */
  readonly onPlaceAtCenter: (typeId: ComponentTypeId) => void;
  /** A pointer drag of a part ended at this client position (anywhere on screen). */
  readonly onDrop: (typeId: ComponentTypeId, x: number, y: number) => void;
  /**
   * Click on L1, L2, L3 or N under "Supply lines": select the tool that places that terminal
   * of a supply source (contract "Separate supply terminals"). Left out where assignments do
   * not allow distributed supplies.
   */
  readonly onChooseSupplyTerminal?: (terminal: TerminalName) => void;
  /** Escape in an empty search, or the Close button. */
  readonly onClose: () => void;
  /** Reaches the search field, for the `/` shortcut. */
  readonly searchRef?: React.Ref<HTMLInputElement>;
  /** For tests and server rendering: the search text to start with. */
  readonly initialQuery?: string;
}

const everyPart = (): boolean => true;

/** A part the editor has no symbol for yet is listed, but it cannot be placed. */
const hasSymbol = (typeId: ComponentTypeId): boolean =>
  Boolean(symbols[typeId]);

function optionId(group: string, typeId: string): string {
  return `parts-option-${group}-${typeId}`;
}

function optionIdsInOrder(
  groups: readonly DrawerGroup[],
  results: readonly ComponentCatalogEntry[] | null,
): string[] {
  return results === null
    ? groups.flatMap((group) =>
        group.entries.map((entry) => optionId(group.id, entry.typeId)),
      )
    : results.map((entry) => optionId("results", entry.typeId));
}

/**
 * The sliding parts drawer (docs/contracts/stage-11-drawer-and-editing.md section 3): categories,
 * search, favorites and recent parts, and three ways to place a part: click or Enter, drag to
 * the canvas, and Shift+Enter.
 */
export function PartsDrawer({
  catalog,
  registry = symbols,
  preferences,
  onPreferencesChange,
  disabled = false,
  onChoose,
  onPlaceAtCenter,
  onChooseSupplyTerminal,
  onDrop,
  onClose,
  searchRef,
  initialQuery = "",
}: PartsDrawerProps) {
  const [query, setQuery] = useState(initialQuery);
  const [highlight, setHighlight] = useState(-1);
  const [drag, setDrag] = useState<{
    readonly name: string;
    readonly x: number;
    readonly y: number;
  } | null>(null);
  const suppressClick = useRef(false);
  const view = buildDrawerView(catalog, preferences, query, everyPart);
  const optionIds = optionIdsInOrder(view.groups, view.results);
  const active = highlight >= 0 && highlight < view.items.length;
  const activeId = active ? optionIds[highlight] : undefined;

  useEffect(() => {
    if (activeId) {
      document.getElementById(activeId)?.scrollIntoView?.({ block: "nearest" });
    }
  }, [activeId]);

  const changeQuery = (next: string) => {
    setQuery(next);
    setHighlight(-1);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    const action = searchKeyAction({
      key: event.key,
      shiftKey: event.shiftKey,
      highlight,
      count: view.items.length,
      query,
    });

    switch (action.kind) {
      case "none":
        return;
      case "highlight":
        event.preventDefault();
        setHighlight(action.index);
        return;
      case "choose": {
        const target = view.items[action.index];
        event.preventDefault();
        if (!target || disabled || !hasSymbol(target.typeId)) {
          return;
        }
        if (action.placeAtCenter) {
          onPlaceAtCenter(target.typeId);
        } else {
          onChoose(target.typeId);
        }
        return;
      }
      case "clear":
        event.preventDefault();
        event.stopPropagation();
        changeQuery("");
        return;
      case "close":
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
    }
  };

  const startDrag = (
    event: React.PointerEvent<HTMLElement>,
    entry: ComponentCatalogEntry,
  ) => {
    if (disabled || event.button !== 0 || !hasSymbol(entry.typeId)) {
      return;
    }

    const startX = event.clientX;
    const startY = event.clientY;
    const name = message(entry.displayNameKey);
    let dragging = false;

    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", cancel);
      setDrag(null);
    };
    const move = (moved: PointerEvent) => {
      if (
        !dragging &&
        Math.hypot(moved.clientX - startX, moved.clientY - startY) <
          DRAG_THRESHOLD_PX
      ) {
        return;
      }
      dragging = true;
      setDrag({ name, x: moved.clientX, y: moved.clientY });
    };
    const finish = (ended: PointerEvent) => {
      stop();
      if (dragging) {
        // The click that follows a drag must not also choose the part.
        suppressClick.current = true;
        window.setTimeout(() => {
          suppressClick.current = false;
        }, 0);
        onDrop(entry.typeId, ended.clientX, ended.clientY);
      }
    };
    const cancel = () => stop();

    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", cancel);
  };

  const renderEntry = (group: string, entry: ComponentCatalogEntry) => {
    const id = optionId(group, entry.typeId);
    const name = message(entry.displayNameKey);
    const favorite = preferences.favorites.includes(entry.typeId);
    const placeable = hasSymbol(entry.typeId);

    return (
      <div className="parts-row" role="none" key={id}>
        <div
          id={id}
          role="option"
          aria-selected={id === activeId}
          aria-disabled={disabled || !placeable || undefined}
          title={
            placeable ? undefined : "The editor has no symbol for this part yet"
          }
          className={
            id === activeId
              ? "parts-option parts-option-active"
              : "parts-option"
          }
          onPointerDown={(event) => startDrag(event, entry)}
          onClick={() => {
            if (!suppressClick.current && !disabled && placeable) {
              onChoose(entry.typeId);
            }
          }}
        >
          <PartPreview symbol={registry[entry.typeId]} name={name} />
          <span className="parts-name">{name}</span>
        </div>
        <button
          type="button"
          className="parts-favorite"
          aria-pressed={favorite}
          aria-label={
            favorite
              ? `Remove ${name} from favorites`
              : `Add ${name} to favorites`
          }
          title={favorite ? "Remove from favorites" : "Add to favorites"}
          onClick={() =>
            onPreferencesChange(toggleFavorite(preferences, entry.typeId))
          }
        >
          <Icon name={favorite ? "favoriteFilled" : "favorite"} />
        </button>
      </div>
    );
  };

  const renderGroup = (group: DrawerGroup) => {
    const headingId = `parts-heading-${group.id}`;
    const key =
      group.id === "favorites" || group.id === "recent"
        ? `category.${group.id}`
        : categoryKey(group.id);

    return (
      <div role="group" aria-labelledby={headingId} key={group.id}>
        <h3 className="parts-heading" id={headingId}>
          {message(key)}
        </h3>
        {group.entries.map((entry) => renderEntry(group.id, entry))}
      </div>
    );
  };

  const resizeTo = (width: number) =>
    onPreferencesChange({ ...preferences, width: clampDrawerWidth(width) });

  const startResize = (event: React.PointerEvent<HTMLElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = preferences.width;
    const move = (moved: PointerEvent) =>
      resizeTo(startWidth + moved.clientX - startX);
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
  };

  return (
    <aside
      id={DRAWER_ID}
      className={
        preferences.docked
          ? "parts-drawer parts-drawer-docked"
          : "parts-drawer parts-drawer-floating"
      }
      style={{ width: preferences.width }}
      aria-label="Parts"
    >
      <div className="parts-header">
        <h2>Parts</h2>
        <IconButton
          icon={preferences.docked ? "unpin" : "pin"}
          label="Pin"
          description="Keep the drawer open beside the canvas"
          pressed={preferences.docked}
          onClick={() =>
            onPreferencesChange({
              ...preferences,
              docked: !preferences.docked,
            })
          }
        />
        <IconButton icon="close" label="Close" onClick={onClose} />
      </div>
      <label className="parts-search-label" htmlFor="parts-search">
        Search parts
      </label>
      <input
        id="parts-search"
        ref={searchRef}
        className="parts-search"
        type="search"
        role="combobox"
        autoComplete="off"
        spellCheck={false}
        aria-expanded="true"
        aria-controls={LISTBOX_ID}
        aria-activedescendant={activeId}
        value={query}
        onChange={(event) => changeQuery(event.target.value)}
        onKeyDown={onKeyDown}
      />
      {onChooseSupplyTerminal !== undefined && view.results === null && (
        <div
          role="group"
          aria-labelledby="parts-supply-lines"
          className="parts-supply-lines"
        >
          <h3 className="parts-heading" id="parts-supply-lines">
            Supply lines
          </h3>
          {TERMINAL_NAMES.map((terminal) => (
            <button
              key={terminal}
              type="button"
              className="toolbar-button"
              disabled={disabled}
              title={`Place the ${terminal.toUpperCase()} line of the supply. Click on the canvas, Esc stops.`}
              onClick={() => onChooseSupplyTerminal(terminal)}
            >
              {terminal.toUpperCase()}
            </button>
          ))}
        </div>
      )}
      {view.results === null &&
        !view.groups.some((group) => group.id === "favorites") && (
          <p className="parts-empty">
            No favorites. Use the favorite button beside a part to add it.
          </p>
        )}
      <div
        id={LISTBOX_ID}
        className="parts-list"
        role="listbox"
        aria-label="Parts"
      >
        {view.results === null
          ? view.groups.map(renderGroup)
          : view.results.map((entry) => renderEntry("results", entry))}
      </div>
      {view.results !== null && (
        <p className="parts-status" role="status">
          {view.results.length === 0
            ? `No part matches “${query.trim()}”.`
            : `${view.results.length} ${view.results.length === 1 ? "part" : "parts"} found.`}
        </p>
      )}
      <div
        className="parts-resize"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the parts drawer"
        aria-valuemin={DRAWER_MIN_WIDTH}
        aria-valuemax={DRAWER_MAX_WIDTH}
        aria-valuenow={preferences.width}
        tabIndex={0}
        onPointerDown={startResize}
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft") {
            event.preventDefault();
            resizeTo(preferences.width - RESIZE_STEP_PX);
          } else if (event.key === "ArrowRight") {
            event.preventDefault();
            resizeTo(preferences.width + RESIZE_STEP_PX);
          }
        }}
      />
      {drag && (
        <div
          className="parts-drag-ghost"
          aria-hidden="true"
          style={{ left: drag.x + 12, top: drag.y + 12 }}
        >
          {drag.name}
        </div>
      )}
    </aside>
  );
}
