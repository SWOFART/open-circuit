/**
 * The interface icons (docs/contracts/stage-19-interface-design.md section 5): original drawings
 * of this project, licensed with it under the GNU General Public License version 3. Each is a
 * 16 by 16 drawing with a 1.5 px stroke in the current text colour, so it follows the theme. An
 * icon is never the only name of a control: the control carries an accessible name and a tooltip.
 */

type Mark =
  | { readonly path: string; readonly filled?: boolean }
  | {
      readonly circle: readonly [number, number, number];
      readonly filled?: boolean;
    };

const ICONS = {
  new: [{ path: "M4 1.5h5l3 3v10H4z" }, { path: "M9 1.5v3h3" }],
  open: [
    { path: "M1.5 13V3.5h4l1.5 1.5h6V7" },
    { path: "M1.5 13l2-6h11l-2 6z" },
  ],
  save: [
    { path: "M2.5 2.5h9l2 2v9h-11z" },
    { path: "M5 2.5v3h5v-3" },
    { path: "M5 13.5v-4h6v4" },
  ],
  saveAs: [
    { path: "M2.5 2.5h9l2 2v4" },
    { path: "M2.5 2.5v11h6" },
    { path: "M5 2.5v3h5v-3" },
    { path: "M11.5 10v5 M9 12.5h5" },
  ],
  example: [{ path: "M2.5 2.5h5l1 1h5v10h-11z" }, { path: "M5 7h6 M5 9.5h6" }],
  undo: [{ path: "M5.5 4L2.5 7l3 3" }, { path: "M2.5 7h7a3.5 3.5 0 010 7H7" }],
  redo: [{ path: "M10.5 4l3 3-3 3" }, { path: "M13.5 7h-7a3.5 3.5 0 000 7H9" }],
  cut: [
    { circle: [4.5, 12, 2] },
    { circle: [11.5, 12, 2] },
    { path: "M6 10.5L12 2 M10 10.5L4 2" },
  ],
  copy: [{ path: "M5.5 5.5h8v8h-8z" }, { path: "M10.5 5.5v-3h-8v8h3" }],
  paste: [{ path: "M4.5 3h-2v11.5h11V3h-2" }, { path: "M5.5 1.5h5v3h-5z" }],
  delete: [
    { path: "M2.5 4h11" },
    { path: "M6 4V2.5h4V4" },
    { path: "M4 4l.75 9.5h6.5L12 4" },
  ],
  find: [{ circle: [7, 7, 4.5] }, { path: "M10.3 10.3l4 4" }],
  select: [{ path: "M3.5 2l9 5.5-4 1 2.5 5-1.5.8-2.5-5-3.5 2.7z" }],
  parts: [
    { path: "M2.5 2.5h4.5v4.5h-4.5z" },
    { path: "M9 2.5h4.5v4.5H9z" },
    { path: "M2.5 9h4.5v4.5h-4.5z" },
    { path: "M9 9h4.5v4.5H9z" },
  ],
  wire: [
    { path: "M3 12.5h4V3.5h6" },
    { circle: [3, 12.5, 1.25] },
    { circle: [13, 3.5, 1.25] },
  ],
  junction: [
    { path: "M1.5 8h13 M8 1.5v13" },
    { circle: [8, 8, 2], filled: true },
  ],
  ground: [{ path: "M8 1.5v6 M3 7.5h10 M5 10h6 M7 12.5h2" }],
  rail: [{ path: "M1.5 4.5h13 M4 4.5v8 M8 4.5v8 M12 4.5v8" }],
  terminal: [{ circle: [4.5, 8, 2.5] }, { path: "M7 8h7.5" }],
  note: [
    { path: "M2.5 2.5h11v8l-3 3h-8z" },
    { path: "M10.5 13.5v-3h3" },
    { path: "M5 6h6 M5 8.5h4" },
  ],
  fit: [
    { path: "M1.5 5.5v-4h4 M10.5 1.5h4v4 M14.5 10.5v4h-4 M5.5 14.5h-4v-4" },
  ],
  run: [{ path: "M4.5 2.5l9 5.5-9 5.5z" }],
  pause: [{ path: "M5 3v10 M11 3v10" }],
  step: [{ path: "M3.5 3l7 5-7 5z" }, { path: "M12.5 3v10" }],
  energized: [{ path: "M9 1.5L3.5 9H8l-1 5.5L12.5 7H8z" }],
  theme: [{ circle: [8, 8, 6] }, { path: "M8 2a6 6 0 010 12z", filled: true }],
  standard: [{ path: "M1.5 8h3 M11.5 8h3" }, { path: "M4.5 6h7v4h-7z" }],
  author: [
    { path: "M2.5 13.5l1-3.5 7.5-7.5 2.5 2.5-7.5 7.5z" },
    { path: "M9.5 4l2.5 2.5" },
  ],
  student: [
    { path: "M1.5 6L8 3l6.5 3L8 9z" },
    { path: "M4.5 7.5V11c2 1.5 5 1.5 7 0V7.5" },
    { path: "M14.5 6v4" },
  ],
  shortcuts: [
    { path: "M1.5 4h13v8h-13z" },
    { path: "M4 6.5h1 M6.5 6.5h1 M9 6.5h1 M11.5 6.5h.5 M4.5 9.5h7" },
  ],
  favorite: [
    {
      path: "M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6z",
    },
  ],
  favoriteFilled: [
    {
      path: "M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6z",
      filled: true,
    },
  ],
  pin: [
    { path: "M6 1.5h4" },
    { path: "M7 1.5v5l-2.5 2.5h7L9 6.5v-5" },
    { path: "M8 9v5.5" },
  ],
  unpin: [
    { path: "M6 1.5h4" },
    { path: "M7 1.5v5l-2.5 2.5h7L9 6.5v-5" },
    { path: "M8 9v5.5" },
    { path: "M2 2l12 12" },
  ],
  close: [{ path: "M3.5 3.5l9 9 M12.5 3.5l-9 9" }],
  check: [{ path: "M3 8.5l3 3 7-7" }],
  radio: [{ circle: [8, 8, 2.5], filled: true }],
  chevronRight: [{ path: "M6 3.5l4.5 4.5L6 12.5" }],
  chevronDown: [{ path: "M3.5 6l4.5 4.5L12.5 6" }],
  warning: [{ path: "M8 1.5l6.5 12h-13z" }, { path: "M8 6v3.5 M8 11.5v.5" }],
  error: [{ circle: [8, 8, 6.5] }, { path: "M5.5 5.5l5 5 M10.5 5.5l-5 5" }],
  info: [{ circle: [8, 8, 6.5] }, { path: "M8 7v4.5 M8 4.5v.5" }],
} as const satisfies Record<string, readonly Mark[]>;

export type IconName = keyof typeof ICONS;

export const ICON_NAMES = Object.keys(ICONS) as readonly IconName[];

/** One icon, hidden from assistive technology: its control is named in words. */
export function Icon({ name }: { readonly name: IconName }) {
  const marks: readonly Mark[] = ICONS[name];
  return (
    <svg
      className="icon"
      data-icon={name}
      width="16"
      height="16"
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {marks.map((mark, index) =>
        "path" in mark ? (
          <path
            key={index}
            d={mark.path}
            fill={mark.filled ? "currentColor" : undefined}
          />
        ) : (
          <circle
            key={index}
            cx={mark.circle[0]}
            cy={mark.circle[1]}
            r={mark.circle[2]}
            fill={mark.filled ? "currentColor" : undefined}
          />
        ),
      )}
    </svg>
  );
}
