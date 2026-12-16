/**
 * The tool registry (14-mcp.md, "Контракт инструмента"): one definition per name of
 * `TOOL_NAMES`, in the same order. Adding a tool is a file in this folder and a line here.
 */
import { assetAdd } from "./asset_add.ts";
import type { ToolDefinition } from "./contract.ts";
import { deckApply } from "./deck_apply.ts";
import { deckCreate } from "./deck_create.ts";
import { deckDelete } from "./deck_delete.ts";
import { deckExport } from "./deck_export.ts";
import { deckFind } from "./deck_find.ts";
import { deckImport } from "./deck_import.ts";
import { deckList } from "./deck_list.ts";
import { deckOutline } from "./deck_outline.ts";
import { schemaGet } from "./schema_get.ts";
import { slideGet } from "./slide_get.ts";
import { slideList } from "./slide_list.ts";
import { slideRender } from "./slide_render.ts";
import { templateDescribe } from "./template_describe.ts";

export const TOOLS: readonly ToolDefinition[] = Object.freeze([
  templateDescribe,
  schemaGet,
  deckCreate,
  deckList,
  slideList,
  deckFind,
  deckOutline,
  deckApply,
  deckDelete,
  deckImport,
  deckExport,
  slideGet,
  slideRender,
  assetAdd,
] as ToolDefinition[]);
