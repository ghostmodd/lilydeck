// XML reader over sax (strict mode, parser API only: no Node streams, V10).
// Rejects any DOCTYPE, so there are no user-defined entities at all (08-security "Правила XML").
import sax from "sax";
import { ok, type DiagnosticCode, type Result } from "../../diagnostics/index.ts";
import { parseLimits } from "../../schema/limit_options.ts";
import { yieldToMacrotask } from "../macrotask.ts";
import {
  DEFAULT_XML_LIMITS,
  type ParseXmlAsyncOptions,
  type ParseXmlOptions,
  type XmlLimits,
  type XmlNode,
  type XmlNsScope,
} from "./contract.ts";
import { declarationAgrees, decodeXml, detectEncoding, type XmlEncoding } from "./decode.ts";
import { failure } from "./failure.ts";
import { resolvePrefix } from "./query.ts";

const XML_NAMESPACE = "http://www.w3.org/XML/1998/namespace";
/** Namespace bindings of a closed sax tag; see `onclosetag`. */
const NO_BINDINGS: Record<string, string> = Object.freeze(Object.create(null));
const ROOT_SCOPE: XmlNsScope = {
  declarations: new Map([["xml", XML_NAMESPACE]]),
  parent: undefined,
};

/**
 * Characters written to sax at once. sax 1.6.1 buffers the attributes of an open tag and
 * checks each new one against all earlier ones, so the attribute limit is also checked
 * between chunks: an oversized tag stops after at most one chunk past the limit.
 */
const CHUNK_CHARS = 16 * 1024;
/** Chunks `parseXmlAsync` parses between yields to the event loop. */
const CHUNKS_PER_YIELD = 8;

/** Parts of sax 1.6.1 that @types/sax 1.2.7 does not declare. */
interface SaxExtras {
  readonly STATE: Readonly<Record<string, number>>;
}
type SaxOptions = sax.SAXOptions & { strictEntities: boolean };
type SaxParser = sax.SAXParser & {
  readonly state: number;
  /** Attributes of the tag being read, collected until the tag ends (xmlns mode). */
  readonly attribList: readonly unknown[];
  /** In xmlns mode the current tag carries its namespace bindings. */
  readonly tag: sax.QualifiedTag;
  /** Parser position at which `write` next checks its buffers against `sax.MAX_BUFFER_LENGTH`. */
  bufferCheckPosition: number;
};

const { STATE } = sax as unknown as SaxExtras;
const DOCTYPE_STATES: ReadonlySet<number | undefined> = new Set([
  STATE["DOCTYPE"],
  STATE["DOCTYPE_QUOTED"],
  STATE["DOCTYPE_DTD"],
  STATE["DOCTYPE_DTD_QUOTED"],
]);
const PARSER_OPTIONS: SaxOptions = {
  xmlns: true,
  // Only the five XML entities; without this sax also expands HTML entities such as &nbsp;.
  strictEntities: true,
  trim: false,
  normalize: false,
  position: true,
};

interface Attribute {
  readonly name: string;
  readonly value: string;
}

interface MutableNode {
  readonly name: string;
  readonly attrs: Record<string, string>;
  readonly children: (XmlNode | { text: string })[];
  readonly scope: XmlNsScope;
}

/** Thrown from sax handlers to stop parsing at once; never escapes `parseXml`. */
class Stop extends Error {
  constructor(
    readonly code: DiagnosticCode,
    message: string,
    readonly data: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

/** Parses one XML part into a tree. Never throws on malformed input. */
export function parseXml(bytes: Uint8Array, options: ParseXmlOptions = {}): Result<XmlNode> {
  const steps = parseSteps(bytes, options);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

/**
 * `parseXml` that yields to the event loop every few chunks and stops with
 * `import/aborted` once `signal` is aborted, so a large part does not block an abort.
 */
export async function parseXmlAsync(
  bytes: Uint8Array,
  options: ParseXmlAsyncOptions = {},
): Promise<Result<XmlNode>> {
  const steps = parseSteps(bytes, options);
  for (let chunk = 1; ; chunk++) {
    if (options.signal?.aborted === true) {
      return failure("import/aborted", "Parsing was aborted.", partData(options));
    }
    const step = steps.next();
    if (step.done) return step.value;
    if (chunk % CHUNKS_PER_YIELD === 0) await yieldToMacrotask();
  }
}

function partData(options: ParseXmlOptions): Record<string, unknown> {
  return options.part === undefined ? {} : { part: options.part };
}

/** The shared reader: one step per chunk written to sax, the result when done. */
function* parseSteps(
  bytes: Uint8Array,
  options: ParseXmlOptions,
): Generator<undefined, Result<XmlNode>, undefined> {
  const parsed = parseLimits(DEFAULT_XML_LIMITS, options.limits);
  if (!parsed.ok) return parsed;
  const limits = parsed.value;
  const context = partData(options);
  if (bytes.length > limits.maxXmlPartBytes) {
    return failure("limit/xml-size", "XML part is larger than the limit.", {
      ...context,
      limit: limits.maxXmlPartBytes,
      actual: bytes.length,
    });
  }
  const encoding = detectEncoding(bytes);
  const text = decodeXml(bytes, encoding);
  if (text === undefined) {
    return failure("import/xml-malformed", `XML part is not valid ${encoding}.`, context);
  }
  try {
    const builder = createTreeBuilder(encoding, limits);
    for (let start = 0; start < text.length; start += CHUNK_CHARS) {
      builder.write(text.slice(start, start + CHUNK_CHARS));
      yield;
    }
    return ok(builder.close());
  } catch (thrown) {
    if (thrown instanceof Stop)
      return failure(thrown.code, thrown.message, { ...context, ...thrown.data });
    // sax itself failed on hostile input: still a malformed document, not an exception for the caller.
    return failure("import/xml-malformed", "XML part could not be parsed.", context);
  }
}

interface TreeBuilder {
  write(chunk: string): void;
  close(): XmlNode;
}

function createTreeBuilder(encoding: XmlEncoding, limits: XmlLimits): TreeBuilder {
  const parser = sax.parser(true, PARSER_OPTIONS) as SaxParser;
  // sax 1.6.1 checks its buffers (attribute value, comment, tag name, ...) against the global
  // `sax.MAX_BUFFER_LENGTH` (64 Ki) at the end of every write once the position passes the
  // scheduled check. Fed in chunks, a construct longer than 64 Ki would fail mid-way, which
  // one write of the whole part never did. The part is already capped by `maxXmlPartBytes`,
  // so every buffer is too: this parser never schedules the check (the global stays untouched).
  parser.bufferCheckPosition = Number.POSITIVE_INFINITY;
  const stack: MutableNode[] = [];
  let attributes: Attribute[] = [];
  let root: MutableNode | undefined;
  let declarations = 0;

  const position = () => ({ line: parser.line + 1, column: parser.column });
  const tooManyAttributes = () =>
    new Stop("limit/xml-attributes", "XML element has more attributes than the limit.", {
      limit: limits.maxXmlAttributes,
      ...position(),
    });

  parser.onerror = (error) => {
    if (DOCTYPE_STATES.has(parser.state))
      throw new Stop("import/xml-doctype", "XML contains a DOCTYPE.");
    throw new Stop(
      "import/xml-malformed",
      `XML is malformed: ${error.message.split("\n")[0] ?? ""}`,
      position(),
    );
  };
  parser.ondoctype = () => {
    throw new Stop("import/xml-doctype", "XML contains a DOCTYPE.");
  };
  parser.onprocessinginstruction = ({ name, body }) => {
    if (name === "xml" && !declarationAgrees(body, encoding)) {
      throw new Stop(
        "import/xml-malformed",
        "XML declaration names an encoding other than the actual one.",
      );
    }
  };
  // In xmlns mode sax reports every attribute, duplicates included, right before onopentag.
  parser.onattribute = ({ name, value }) => {
    attributes.push({ name, value });
    if (attributes.length > limits.maxXmlAttributes) throw tooManyAttributes();
  };
  parser.onopentag = ({ name }) => {
    if (stack.length >= limits.maxXmlDepth) {
      throw new Stop("limit/xml-depth", "XML nesting is deeper than the limit.", {
        limit: limits.maxXmlDepth,
      });
    }
    const parent = stack.at(-1);
    if (parent === undefined && root !== undefined) {
      throw new Stop("import/xml-malformed", "XML has more than one root element.");
    }
    const parentScope = parent?.scope ?? ROOT_SCOPE;
    const node = openElement(name, attributes, parentScope);
    attributes = [];
    if (node.scope !== parentScope) {
      declarations += node.scope.declarations.size;
      if (declarations > limits.maxXmlNamespaceDeclarations) {
        throw new Stop(
          "limit/xml-namespaces",
          "XML part declares more namespaces than the limit.",
          { limit: limits.maxXmlNamespaceDeclarations, ...position() },
        );
      }
    }
    if (parent === undefined) root = node;
    else parent.children.push(node);
    stack.push(node);
  };
  parser.onclosetag = () => {
    stack.pop();
    // After this event sax 1.6.1 copies every binding in scope of the closed tag (for…in
    // over its namespace prototype chain) into an object it never uses: work proportional
    // to bindings in scope for every element. The closed tag's bindings are never read
    // again, so they are dropped first.
    parser.tag.ns = NO_BINDINGS;
  };
  const appendText = (value: string): void => {
    const current = stack.at(-1);
    if (current === undefined) return; // whitespace outside the root; sax rejects anything else
    const last = current.children.at(-1);
    if (last !== undefined && "text" in last) last.text += value;
    else current.children.push({ text: value });
  };
  parser.ontext = appendText;
  parser.oncdata = appendText;

  return {
    write(chunk) {
      parser.write(chunk);
      if (parser.attribList.length > limits.maxXmlAttributes) throw tooManyAttributes();
    },
    close() {
      parser.close();
      if (root === undefined) throw new Stop("import/xml-malformed", "XML has no root element.");
      return root;
    },
  };
}

function openElement(
  name: string,
  attributes: readonly Attribute[],
  parentScope: XmlNsScope,
): MutableNode {
  const attrs = Object.create(null) as Record<string, string>;
  let declared: Map<string, string> | undefined;
  for (const { name: attrName, value } of attributes) {
    if (Object.hasOwn(attrs, attrName)) {
      throw new Stop("import/xml-malformed", "XML element has a duplicate attribute.", {
        attribute: attrName,
      });
    }
    attrs[attrName] = value;
    const prefix =
      attrName === "xmlns" ? "" : attrName.startsWith("xmlns:") ? attrName.slice(6) : undefined;
    if (prefix !== undefined) (declared ??= new Map()).set(prefix, value);
  }
  // Only the element's own declarations, linked to the parent: never a copy of the parent scope.
  const scope =
    declared === undefined ? parentScope : { declarations: declared, parent: parentScope };
  checkExpandedNames(attributes, scope);
  return { name, attrs, children: [], scope };
}

/** Two prefixed attributes whose prefixes bind the same URI are the same attribute (Namespaces in XML). */
function checkExpandedNames(attributes: readonly Attribute[], scope: XmlNsScope): void {
  const seen = new Set<string>();
  for (const { name } of attributes) {
    const colon = name.indexOf(":");
    if (colon === -1) continue;
    const prefix = name.slice(0, colon);
    if (prefix === "xmlns") continue;
    const expanded = `${resolvePrefix(scope, prefix) ?? ""} ${name.slice(colon + 1)}`;
    if (seen.has(expanded)) {
      throw new Stop("import/xml-malformed", "XML element has a duplicate namespaced attribute.", {
        attribute: name,
      });
    }
    seen.add(expanded);
  }
}
