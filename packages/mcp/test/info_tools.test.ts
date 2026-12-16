/** 14-mcp.md, `template_describe` and `schema_get`. */
import { FORMAT_VERSION } from "lilideck";
import deckSchema from "lilideck/schema/deck-0.1.json" with { type: "json" };
import opsSchema from "lilideck/schema/ops-0.1.json" with { type: "json" };
import templateSchema from "lilideck/schema/template-0.1.json" with { type: "json" };
import { defaultTemplate } from "lilideck/semantic";
import { afterEach, describe, expect, it } from "vitest";
import { connect, expectError, expectOk, type Session } from "./support/harness.ts";

let session: Session | undefined;
afterEach(async () => {
  await session?.close();
  session = undefined;
});

describe("template_describe", () => {
  it("describes every template, or the named one", async () => {
    const second = {
      ...structuredClone(defaultTemplate),
      name: "second",
      size: { w: 1280, h: 720 },
    };
    session = await connect({ templates: [defaultTemplate, second] });
    const all = expectOk(await session.call("template_describe"));
    expect(all.templates.map((t: { name: string }) => t.name)).toEqual(["default", "second"]);
    const one = expectOk(await session.call("template_describe", { template: "second" }));
    expect(one.templates).toHaveLength(1);
    expect(one.templates[0].size).toEqual({ w: 1280, h: 720 });
    const title = one.templates[0].layouts.find(
      (l: { name: string }) => l.name === "title-content",
    );
    expect(title.slots[0]).toEqual({
      name: "title",
      kind: "text",
      required: true,
      description: "Slide title, one line: up to 45 characters.",
      frame: { x: 48, y: 40, w: 864, h: 64 },
      role: "title",
    });
    const image = one.templates[0].layouts.find((l: { name: string }) => l.name === "image-text")
      .slots[1];
    expect(image).toMatchObject({
      name: "image",
      kind: "image",
      required: true,
      frame: { w: 420, h: 368 },
    });
    expect(image).not.toHaveProperty("role");
    expect(one.templates[0].theme).toEqual(defaultTemplate.theme);
  });

  it("an unknown template is mcp/template-not-found", async () => {
    session = await connect();
    expectError(
      await session.call("template_describe", { template: "nope" }),
      "mcp/template-not-found",
    );
  });
});

describe("schema_get", () => {
  it.each([
    ["ops", opsSchema],
    ["deck", deckSchema],
    ["template", templateSchema],
  ])("returns the core's JSON Schema of %s", async (name, schema) => {
    session = await connect();
    const value = expectOk(await session.call("schema_get", { name }));
    expect(value).toEqual({ name, formatVersion: FORMAT_VERSION, schema });
  });

  it("rejects another name", async () => {
    session = await connect();
    expectError(await session.call("schema_get", { name: "slide" }), "mcp/invalid-arguments");
  });
});
