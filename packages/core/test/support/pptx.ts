import { openZip } from "../../src/internal/zip/index.ts";
import { parseXml, type XmlNode } from "../../src/internal/xml/index.ts";

/** Parts of a package by name, read with the library's own zip reader. Throws on a broken archive. */
export async function readPackage(bytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  const archive = openZip(bytes);
  if (!archive.ok) throw new Error(JSON.stringify(archive.diagnostics));
  const parts = new Map<string, Uint8Array>();
  for (const entry of archive.value.entries) {
    const data = await archive.value.read(entry);
    if (!data.ok) throw new Error(JSON.stringify(data.diagnostics));
    parts.set(entry.name, data.value);
  }
  return parts;
}

const utf8 = new TextDecoder("utf-8", { fatal: true });

/** Text of an XML part. Throws if the part is absent. */
export function partText(parts: ReadonlyMap<string, Uint8Array>, name: string): string {
  const data = parts.get(name);
  if (data === undefined) throw new Error(`no part ${name}`);
  return utf8.decode(data);
}

/** Root of an XML part parsed with the strict reader. Throws if absent or not well-formed. */
export function partXml(parts: ReadonlyMap<string, Uint8Array>, name: string): XmlNode {
  const data = parts.get(name);
  if (data === undefined) throw new Error(`no part ${name}`);
  const parsed = parseXml(data, { part: name });
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
  return parsed.value;
}
