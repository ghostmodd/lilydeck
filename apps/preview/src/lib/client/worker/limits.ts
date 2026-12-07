const MIB = 1024 * 1024;

/**
 * Archive limits of the preview app (I107): it runs locally in the tab, so the file-size
 * and total-size caps are raised above the core defaults (50 and 250 MiB) to open a
 * 200 MB deck. Every other limit keeps the core default.
 */
export const PREVIEW_LIMITS = {
  maxFileBytes: 256 * MIB,
  maxTotalUncompressedBytes: 512 * MIB,
} as const;
