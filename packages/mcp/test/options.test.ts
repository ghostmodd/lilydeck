/**
 * 14-mcp.md, "Создание сервера", and the criterion "Параметры: неизвестный ключ,
 * невалидный шаблон, повтор имени шаблона, шаблон с картинкой, неизвестный инструмент в
 * disabledTools, нечисловой лимит — TypeError при создании".
 */
import { defaultTemplate, type Template } from "lilydeck/semantic";
import { describe, expect, it } from "vitest";
import { createLilydeckMcp } from "../src/index.ts";

const ASSET = "0123456789abcdef0123456789abcdef";

function template(name: string, edit: (t: Template) => void = () => {}): Template {
  const copy = structuredClone(defaultTemplate);
  copy.name = name;
  edit(copy);
  return copy;
}

const invalid: [string, unknown, RegExp][] = [
  ["options that are not an object", "x", /must be an object/],
  ["null options", null, /must be an object/],
  ["an unknown key", { nmae: "x" }, /options\/nmae: unknown option/],
  ["an unknown nested key", { auth: { authorise: () => true } }, /options\/auth\/authorise/],
  ["a wrong type", { name: 5 }, /options\/name/],
  ["an invalid template", { templates: [{ name: "broken" }] }, /options\/templates\/0/],
  ["no templates", { templates: [] }, /options\/templates/],
  [
    "a repeated template name",
    { templates: [template("a"), template("a")] },
    /repeats template name/,
  ],
  [
    "a template with a background picture",
    {
      templates: [
        template(
          "p",
          (t) => void ((t.layouts[0] as { background: unknown }).background = { image: ASSET }),
        ),
      ],
    },
    /references assets/,
  ],
  [
    "a template with a picture in the decor",
    {
      templates: [
        template("d", (t) =>
          (t.layouts[0]?.decor as unknown[]).push({
            type: "image",
            x: 0,
            y: 0,
            w: 10,
            h: 10,
            asset: ASSET,
          }),
        ),
      ],
    },
    /options\/templates\/0: the template references assets/,
  ],
  ["an unknown defaultTemplate", { defaultTemplate: "nope" }, /options\/defaultTemplate/],
  [
    "an unknown tool in disabledTools",
    { disabledTools: ["deck_nuke"] },
    /options\/disabledTools\/0/,
  ],
  [
    "a non-numeric limit",
    { limits: { maxResultChars: "40000" } },
    /options\/limits\/maxResultChars/,
  ],
  ["a negative limit", { limits: { maxDiagnostics: -1 } }, /options\/limits\/maxDiagnostics/],
  ["an infinite limit", { limits: { maxFileBytes: Infinity } }, /options\/limits\/maxFileBytes/],
  ["an unknown limit", { limits: { maxSlides: 5 } }, /options\/limits\/maxSlides/],
  ["a store without methods", { store: {} }, /options\/store/],
  ["a non-function hook", { hooks: { afterTool: "log" } }, /options\/hooks\/afterTool/],
  [
    "an unknown asset gate limit",
    { assetGate: { limits: { maxWidth: 5 } } },
    /options\/assetGate\/limits/,
  ],
  ["an unknown import limit", { importLimits: { maxPictures: 5 } }, /options\/importLimits/],
];

describe("createLilydeckMcp options", () => {
  it.each(invalid)("rejects %s with TypeError", (_name, options, message) => {
    expect(() => createLilydeckMcp(options as never)).toThrow(TypeError);
    expect(() => createLilydeckMcp(options as never)).toThrow(message);
  });

  it("lists every problem in one TypeError", () => {
    expect(() => createLilydeckMcp({ nmae: "x", limits: { maxResultChars: 0 } } as never)).toThrow(
      /nmae.*maxResultChars|maxResultChars.*nmae/,
    );
  });

  it("accepts the documented options", () => {
    const mcp = createLilydeckMcp({
      name: "decks",
      version: "1.2.3",
      templates: [template("a"), template("b")],
      defaultTemplate: "b",
      auth: { authenticate: () => ({ id: "u1" }), authorize: () => true },
      hooks: { afterTool: () => {} },
      limits: { maxResultChars: 1000, maxDiagnostics: 5 },
      disabledTools: ["deck_import"],
      assetGate: { limits: { maxBytes: 1024 } },
      importLimits: { maxSlides: 10 },
      measurer: { width: () => 1, knows: () => true },
      assetUrl: () => undefined,
      logger: { debug() {}, info() {}, warn() {}, error() {} },
    });
    expect(mcp).toBeDefined();
  });

  it("the instance is frozen and has only createServer", () => {
    const mcp = createLilydeckMcp({ auth: { authenticate: () => ({ id: "u1" }) } });
    expect(Object.isFrozen(mcp)).toBe(true);
    expect(Object.keys(mcp)).toEqual(["createServer"]);
    expect("authenticates" in mcp).toBe(false);
    expect(() => {
      (mcp as unknown as Record<string, unknown>).authenticates = true;
    }).toThrow(TypeError);
    expect(() => Object.defineProperty(mcp, "createServer", { value: () => null })).toThrow(
      TypeError,
    );
    expect("authenticates" in mcp).toBe(false);
  });

  it("createServer checks its argument", () => {
    const mcp = createLilydeckMcp();
    expect(() => mcp.createServer({ transport: "" })).toThrow(TypeError);
    expect(() => mcp.createServer({ kind: "x" } as never)).toThrow(TypeError);
    expect(() => mcp.createServer(null as never)).toThrow(TypeError);
    expect(() => mcp.createServer("stdio" as never)).toThrow(TypeError);
    expect(mcp.createServer()).toBeDefined();
    expect(mcp.createServer({ transport: "stdio" })).toBeDefined();
  });
});
