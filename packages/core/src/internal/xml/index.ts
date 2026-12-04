// internal/xml: node model, strict reader over sax, escaping writer. See CONTRACTS.md, "internal/xml".
export { DEFAULT_XML_LIMITS } from "./contract.ts";
export type {
  ParseXmlAsyncOptions,
  ParseXmlOptions,
  XmlChild,
  XmlFragment,
  XmlLimits,
  XmlNode,
  XmlNsScope,
  XmlText,
} from "./contract.ts";
export { parseXml, parseXmlAsync } from "./parse_xml.ts";
export {
  attr,
  child,
  children,
  elements,
  is,
  isElement,
  localName,
  lookupNamespace,
  namespaceOf,
  resolvePrefix,
  textContent,
} from "./query.ts";
export { concat, el, text, xmlDocument } from "./write.ts";
export type { LiteralKeys, LiteralName, XmlAttrValue, XmlContent } from "./write.ts";
