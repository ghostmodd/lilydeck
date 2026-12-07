/**
 * 14-mcp.md, "Реестр кодов mcp/": the table of the spec equals `MCP_ERROR_CODES`, and
 * `ToolError` accepts only registry codes and `host/<name>`.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { MCP_ERROR_CODES, ToolError } from "../src/errors.ts";

const SPEC = fileURLToPath(new URL("../../../docs/spec/14-mcp.md", import.meta.url));

/** Codes of the table under the heading "Реестр кодов `mcp/`". */
function specCodes(markdown: string): string[] {
  const start = markdown.indexOf("### Реестр кодов `mcp/`");
  expect(start).toBeGreaterThan(0);
  const end = markdown.indexOf("\n#", start + 1);
  const codes: string[] = [];
  for (const line of markdown.slice(start, end).split("\n")) {
    const match = /^\|\s*`(mcp\/[a-z-]+)`\s*\|/.exec(line);
    if (match !== null) codes.push(match[1] as string);
  }
  return codes;
}

describe("error registry", () => {
  it("equals the table of the spec, in order", () => {
    expect(Object.keys(MCP_ERROR_CODES)).toEqual(specCodes(readFileSync(SPEC, "utf8")));
  });

  it("ToolError takes registry codes and host codes only", () => {
    const error = new ToolError("host/quota-exceeded", "Quota.", { data: { left: 0 } });
    expect(error).toMatchObject({
      code: "host/quota-exceeded",
      message: "Quota.",
      data: { left: 0 },
    });
    expect(new ToolError("mcp/forbidden", "No.").code).toBe("mcp/forbidden");
    for (const code of ["mcp/nope", "host/", "host/Upper", "host/a_b", "other/x"]) {
      expect(() => new ToolError(code as never, "x")).toThrow(TypeError);
    }
  });
});
