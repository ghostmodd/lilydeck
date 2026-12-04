// XML writer (06-export "Правила записи XML").
//
// Guarantee: deck data can become text or attribute values, never markup.
// - Element and attribute names must be string literal types: a `string`-typed name or a record
//   with computed `string` keys does not type-check. So names come from constants in code.
// - As defence in depth, names are also checked at run time against a restricted ASCII XML
//   name pattern; anything else throws.
// - Text and attribute values are always escaped; `XmlFragment` is a branded type that only
//   this module creates, so unescaped strings cannot be passed where markup is expected.
// - Characters not allowed in XML 1.0 throw: valid decks cannot contain them (01-canonical),
//   so meeting one is a validation defect, not an input error. Nothing is removed or replaced.
import type { XmlFragment } from "./contract.ts";

export type XmlAttrValue = string | number | undefined;
export type XmlContent = XmlFragment | false | null | undefined;

/** `N` if it is a string literal type, `never` for plain `string`. */
export type LiteralName<N extends string> = string extends N ? never : N;
/** `A` if all its keys are literal, `never` for records with `string` index keys. */
export type LiteralKeys<A> = string extends keyof A ? never : A;

const DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';
const NAME = /^[A-Za-z_][\w.-]*(?::[A-Za-z_][\w.-]*)?$/;
// Complement of the XML 1.0 `Char` production; with the `u` flag lone surrogates match too.
const INVALID_CHAR = /[^\t\n\r -퟿-�\u{10000}-\u{10ffff}]/u;
const TEXT_SPECIAL = /[&<>"\r]/g;
const ATTR_SPECIAL = /[&<>"\r\n\t]/g;
const ESCAPES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "\r": "&#13;",
  "\n": "&#10;",
  "\t": "&#9;",
};

/** Element with attributes in insertion order; `undefined` values are omitted. Self-closes when empty. */
export function el<
  N extends string,
  A extends Readonly<Record<string, XmlAttrValue>> = Record<never, never>,
>(name: LiteralName<N>, attrs?: LiteralKeys<A>, children: readonly XmlContent[] = []): XmlFragment {
  checkName(name);
  let open = `<${name}`;
  if (attrs !== undefined) {
    for (const [key, value] of Object.entries(attrs as Readonly<Record<string, XmlAttrValue>>)) {
      if (value === undefined) continue;
      checkName(key);
      open += ` ${key}="${escape(attrValue(key, value), ATTR_SPECIAL)}"`;
    }
  }
  const inner = concat(children);
  return (inner === "" ? `${open}/>` : `${open}>${inner}</${name}>`) as XmlFragment;
}

/** Escaped character data. */
export function text(value: string): XmlFragment {
  return escape(value, TEXT_SPECIAL) as XmlFragment;
}

/** Concatenation of fragments; `false`, `null` and `undefined` are skipped. */
export function concat(parts: readonly XmlContent[]): XmlFragment {
  let result = "";
  for (const part of parts) if (part) result += part;
  return result as XmlFragment;
}

/** Complete part: the UTF-8 XML declaration followed by the root element. Never a DOCTYPE. */
export function xmlDocument(root: XmlFragment): XmlFragment {
  return (DECLARATION + root) as XmlFragment;
}

function attrValue(key: string, value: string | number): string {
  if (typeof value === "string") return value;
  if (!Number.isFinite(value))
    throw new Error(`XML writer: attribute ${key} is not a finite number`);
  return String(value);
}

function checkName(name: string): void {
  if (!NAME.test(name)) throw new Error(`XML writer: invalid name ${JSON.stringify(name)}`);
}

function escape(value: string, special: RegExp): string {
  const invalid = INVALID_CHAR.exec(value);
  if (invalid !== null) {
    const code = invalid[0].codePointAt(0) ?? 0;
    throw new Error(
      `XML writer: character U+${code.toString(16).toUpperCase().padStart(4, "0")} is not allowed in XML 1.0`,
    );
  }
  return value.replace(special, (c) => ESCAPES[c] ?? c);
}
