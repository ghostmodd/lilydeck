/**
 * Files the end-to-end tests open. Hand-made pptx files are built at test time with the
 * builder of the core's import tests (11-testing.md, "Тестовые данные"), never taken from
 * an export: an exported file would test the core against itself. Nothing is stored.
 *
 * The test builders live in packages/core/test/support; the app itself still uses only
 * the public entry points (the lint rule targets app code, these are test helpers).
 */
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HOSTILE_STRINGS } from "../../../packages/core/test/support/hostile.ts";
import { FIXTURE_PICTURES } from "../../../packages/core/test/support/png.ts";
import {
  buildPptx,
  escapeAttr,
  para,
  pic,
  run,
  solid,
  sp,
  txBody,
  type PptxSpec,
  type SlideSpec,
} from "../../../packages/core/test/support/pptx_builder.ts";

export interface FixtureFile {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const ROOT = new URL("../../../", import.meta.url);

function pptxFile(
  name: string,
  slides: readonly SlideSpec[],
  parts: PptxSpec["parts"] = PICTURE_PARTS,
): FixtureFile {
  return { name, mimeType: PPTX, buffer: Buffer.from(buildPptx({ slides, parts })) };
}

const PICTURE_PARTS = [
  { name: "ppt/media/image1.png", data: FIXTURE_PICTURES.quadrants() },
] as const;
const PICTURE_REL = { id: "rIdImg", type: "image", target: "../media/image1.png" } as const;

/** A small pptx made by hand: a title, a filled shape with a list, a picture and notes. */
export function handMadePptx(): FixtureFile {
  return pptxFile("hand-made.pptx", [
    {
      tree:
        sp({
          id: 2,
          name: "Title",
          box: { x: 40, y: 30, w: 880, h: 80 },
          txBody: txBody(para(run("Hand-made deck", 'sz="4000" b="1"'))),
        }) +
        sp({
          id: 3,
          name: "Box",
          box: { x: 40, y: 140, w: 420, h: 300 },
          spPr: `<a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom>${solid("DCEBFA")}`,
          txBody: txBody(para(run("First point")) + para(run("Second point", 'i="1"'))),
        }) +
        pic({
          id: 4,
          name: "Quadrants",
          descr: "Four colored quadrants",
          embed: PICTURE_REL.id,
          box: { x: 500, y: 140, w: 400, h: 250 },
        }),
      rels: [PICTURE_REL],
      notes: "Speaker notes of the first slide.",
    },
    {
      tree: sp({
        id: 2,
        name: "Closing",
        box: { x: 40, y: 200, w: 880, h: 100 },
        txBody: txBody(para(run("Thank you"))),
      }),
    },
  ]);
}

/** A PNG for the image upload; the hand-made pptx holds the quadrants. */
export function picture(name: keyof typeof FIXTURE_PICTURES = "quadrants"): FixtureFile {
  const buffer = Buffer.from(FIXTURE_PICTURES[name]());
  return { name: `${name}.png`, mimeType: "image/png", buffer };
}

/**
 * A pptx whose every user string is hostile (07-render.md): text runs, shape names and
 * descriptions, notes, and hyperlink targets. One slide per string.
 */
export function hostilePptx(): FixtureFile {
  return pptxFile(
    "hostile.pptx",
    HOSTILE_STRINGS.map((text) => ({
      tree:
        sp({
          id: 2,
          name: text,
          box: { x: 20, y: 20, w: 600, h: 200 },
          cNvPr: { attrs: `descr="${escapeAttr(text)}"` },
          txBody: txBody(
            para(run(text)) +
              para(run(text, "", '<a:hlinkClick r:id="rIdLink"/>')) +
              para(run(text, "", `<a:latin typeface="${escapeAttr(text)}"/>`)),
          ),
        }) + pic({ id: 3, name: text, descr: text, embed: PICTURE_REL.id }),
      rels: [{ id: "rIdLink", type: "hyperlink", target: text, external: true }, PICTURE_REL],
      notes: text,
    })),
  );
}

/**
 * A batch of operations whose slot texts are the hostile strings (04-semantic.md). The
 * string of control and non-XML characters is left out: operations reject it with
 * `op/invalid` (01-canonical.md), which the core's own tests cover.
 */
export function hostileOps(): string {
  return JSON.stringify(
    HOSTILE_STRINGS.filter((text) => !text.includes("\u0000")).map((text) => ({
      op: "addSlide",
      layout: "title-content",
      slots: { title: text, body: [text, { text, children: [text] }] },
      notes: text,
    })),
  );
}

/**
 * A pptx of about `megabytes` MB: slides full of text runs of random letters, which do
 * not compress, so the archive is large and the import parses a lot of XML.
 */
export function largePptx(megabytes: number): FixtureFile {
  let seed = 0x2545f491;
  const letter = (): string => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return String.fromCharCode(97 + ((seed >>> 0) % 26));
  };
  const RUN = 2000;
  const SHAPES = 100;
  // Random letters deflate to about 0.6 byte each.
  const slideCount = Math.ceil((megabytes * 1024 * 1024) / (RUN * SHAPES * 0.6));
  const slides = Array.from({ length: slideCount }, () => ({
    tree: Array.from({ length: SHAPES }, (_, i) => {
      let text = "";
      for (let j = 0; j < RUN; j++) text += letter();
      return sp({
        id: i + 2,
        box: { x: 10, y: 10, w: 400, h: 30 },
        txBody: txBody(para(run(text))),
      });
    }).join(""),
  }));
  return pptxFile("large.pptx", slides, []);
}

/**
 * Reference decks (09-extensibility.md, `fixtures/`): every `*.deck.json` of the core,
 * opened as deck JSON, and every case of the visual harness, opened as pptx.
 */
export function referenceDecks(): FixtureFile[] {
  const core = fileURLToPath(new URL("packages/core/src/", ROOT));
  const decks = readdirSync(core, { recursive: true, encoding: "utf8" })
    .filter((path) => /(^|\/)fixtures\/[^/]+\.deck\.json$/.test(path))
    .map((path) => ({
      name: path.replaceAll("/", "_"),
      mimeType: "application/json",
      buffer: readFileSync(`${core}${path}`),
    }));
  const cases = fileURLToPath(new URL("tools/visual/cases/", ROOT));
  const pptx = readdirSync(cases)
    .filter((name) => name.endsWith(".pptx"))
    .map((name) => ({ name, mimeType: PPTX, buffer: readFileSync(`${cases}${name}`) }));
  return [...decks, ...pptx].sort((a, b) => a.name.localeCompare(b.name));
}
