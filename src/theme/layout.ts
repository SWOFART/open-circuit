/**
 * The layout tokens of the interface (docs/contracts/stage-19-interface-design.md section 3): the
 * type scale, the spacing scale, radii, borders and control sizes. They are the same in both
 * themes, so they are not colour tokens: `src/styles.css` declares them on `:root`, and the theme
 * test checks that the stylesheet declares exactly these values.
 */
export const LAYOUT_TOKENS = {
  "font-ui": '"Segoe UI", system-ui, sans-serif',
  "font-mono": '"Cascadia Mono", Consolas, ui-monospace, monospace',
  "text-caption": "11px",
  "text-small": "12px",
  "text-body": "13px",
  /** The size of a panel or section heading, drawn at weight 600. */
  "text-heading": "13px",
  "space-1": "2px",
  "space-2": "4px",
  "space-3": "8px",
  "space-4": "12px",
  "space-5": "16px",
  "space-6": "24px",
  "radius-control": "3px",
  "radius-panel": "4px",
  "border-width": "1px",
  "size-control": "24px",
  "size-toolbar-button": "28px",
  "size-icon": "16px",
  "size-status-bar": "24px",
} as const;

export type LayoutTokenName = keyof typeof LAYOUT_TOKENS;

export const LAYOUT_TOKEN_NAMES = Object.keys(
  LAYOUT_TOKENS,
) as readonly LayoutTokenName[];
