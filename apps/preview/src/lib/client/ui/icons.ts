/** SVG path data of the app's icons (24×24 grid, stroked). Identifiers start with `Icon`. */
export const ICONS = {
  IconOpen: "M3 7h6l2 2h10v10H3z",
  IconNew: "M6 3h9l4 4v14H6zM14 3v5h5M12 11v6M9 14h6",
  IconDownload: "M12 4v11M7 10l5 5 5-5M5 20h14",
  IconCopy: "M9 9h11v11H9zM5 15H4V4h11v1",
  IconPlay: "M7 5l12 7-12 7z",
  IconUndo: "M9 7L4 12l5 5M4 12h10a6 6 0 010 12",
  IconUpload: "M12 20V9M7 14l5-5 5 5M5 4h14",
  IconReset: "M4 12a8 8 0 108-8M4 4v5h5",
  IconClose: "M6 6l12 12M18 6L6 18",
} as const;

export type IconId = keyof typeof ICONS;
