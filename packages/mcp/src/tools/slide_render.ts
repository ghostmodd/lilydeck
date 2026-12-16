/**
 * `slide_render` (14-mcp.md): the HTML string of `renderSlide` as the only text block,
 * without `structuredContent` and `outputSchema`. Picture addresses come from the host's
 * `assetUrl`, which may be async: a probe render records which pictures the slide needs,
 * the host is asked once per picture, then the slide is rendered with the answers. Its
 * exception or a non-string answer is `mcp/internal`; without it pictures are
 * placeholders. The value for `afterTool` is `{ html }`.
 */
import type { AssetMeta } from "lilydeck";
import { renderSlide } from "lilydeck/render";
import { z } from "zod";
import { CallbackContractError } from "../pipeline/callbacks.ts";
import { defineTool } from "./contract.ts";
import { readSlide } from "./support/slide.ts";
import { DeckIdArg, SlideIdArg } from "./support/schemas.ts";

const Input = z.strictObject({ deckId: DeckIdArg, slideId: SlideIdArg });

export const slideRender = defineTool({
  name: "slide_render",
  title: "Render a slide to HTML",
  description:
    "Renders one slide to a self-contained HTML fragment and returns it as text. Use it to " +
    "check the visual layout. Overflowing text is also reported by deck_apply diagnostics.",
  action: "deck:read",
  annotations: { readOnlyHint: true, idempotentHint: true },
  input: Input,
  deckId: (args) => args.deckId,
  async handler(args, env): Promise<{ html: string }> {
    const { record } = await readSlide(env, args.deckId, args.slideId);
    const hostUrl = env.settings.assetUrl;
    if (hostUrl === undefined) return { html: renderSlide(record.deck, args.slideId) };
    const needed = new Map<string, AssetMeta>();
    renderSlide(record.deck, args.slideId, {
      assetUrl: (id, meta) => (needed.set(id, meta), undefined),
    });
    const urls = new Map<string, string | undefined>();
    for (const [id, meta] of needed) {
      const asset = Object.freeze({ deckId: record.id, id, meta: Object.freeze({ ...meta }) });
      const url: unknown = await hostUrl(asset, env.context);
      if (url !== undefined && typeof url !== "string") {
        throw new CallbackContractError(
          "assetUrl",
          "the answer is neither a string nor undefined.",
        );
      }
      urls.set(id, url);
    }
    return { html: renderSlide(record.deck, args.slideId, { assetUrl: (id) => urls.get(id) }) };
  },
  present: (value) => [{ type: "text", text: value.html }],
});
