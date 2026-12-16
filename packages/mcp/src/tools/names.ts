/**
 * Names of the server's tools (14-mcp.md, "Список"), in the order of the table. The
 * registry (`registry.ts`) holds one definition per name in the same order; a test
 * checks it. Only the registry and the tool files know a tool by name.
 */
export const TOOL_NAMES = Object.freeze([
  "template_describe",
  "schema_get",
  "deck_create",
  "deck_list",
  "slide_list",
  "deck_find",
  "deck_outline",
  "deck_apply",
  "deck_delete",
  "deck_import",
  "deck_export",
  "slide_get",
  "slide_render",
  "asset_add",
] as const);

export type ToolName = (typeof TOOL_NAMES)[number];
