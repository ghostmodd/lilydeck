// Namespace-aware queries over parsed nodes. Elements and prefixed attributes are matched by
// namespace URI and local name, never by the literal prefix (08-security "Правила XML").
import type { XmlChild, XmlNode, XmlNsScope } from "./contract.ts";

const XML_NAMESPACE = "http://www.w3.org/XML/1998/namespace";

export function isElement(child: XmlChild): child is XmlNode {
  return "name" in child;
}

export function localName(qualifiedName: string): string {
  const colon = qualifiedName.indexOf(":");
  return colon === -1 ? qualifiedName : qualifiedName.slice(colon + 1);
}

/** Namespace URI bound to `prefix` in `scope` or the scopes it is chained to; `undefined` if unbound. */
export function resolvePrefix(scope: XmlNsScope, prefix: string): string | undefined {
  for (
    let current: XmlNsScope | undefined = scope;
    current !== undefined;
    current = current.parent
  ) {
    const uri = current.declarations.get(prefix);
    if (uri !== undefined) return uri;
  }
  return undefined;
}

/** Namespace URI bound to `prefix` at `node` (`""` = default namespace), or `undefined` if unbound. */
export function lookupNamespace(node: XmlNode, prefix: string): string | undefined {
  if (prefix === "xml") return XML_NAMESPACE;
  if (node.scope !== undefined) return resolvePrefix(node.scope, prefix);
  return node.attrs[prefix === "" ? "xmlns" : `xmlns:${prefix}`];
}

/** Namespace URI of the element itself; `""` when it is in no namespace. */
export function namespaceOf(node: XmlNode): string {
  const colon = node.name.indexOf(":");
  return lookupNamespace(node, colon === -1 ? "" : node.name.slice(0, colon)) ?? "";
}

/** Whether `node` is the element `{ns}local`. */
export function is(node: XmlNode, ns: string, local: string): boolean {
  return localName(node.name) === local && namespaceOf(node) === ns;
}

/** Child elements in document order, text skipped. */
export function elements(node: XmlNode): XmlNode[] {
  return node.children.filter(isElement);
}

/** First child element `{ns}local`. */
export function child(node: XmlNode, ns: string, local: string): XmlNode | undefined {
  return node.children.find((c): c is XmlNode => isElement(c) && is(c, ns, local));
}

/** All child elements `{ns}local`, in document order. */
export function children(node: XmlNode, ns: string, local: string): XmlNode[] {
  return node.children.filter((c): c is XmlNode => isElement(c) && is(c, ns, local));
}

/**
 * Attribute value. Without `ns`, the unprefixed attribute `local` (unprefixed attributes are
 * in no namespace). With `ns`, a prefixed attribute whose prefix resolves to `ns`.
 */
export function attr(node: XmlNode, local: string, ns?: string): string | undefined {
  if (ns === undefined) return Object.hasOwn(node.attrs, local) ? node.attrs[local] : undefined;
  for (const name of Object.keys(node.attrs)) {
    const colon = name.indexOf(":");
    if (colon === -1 || name.slice(colon + 1) !== local) continue;
    const prefix = name.slice(0, colon);
    if (prefix !== "xmlns" && lookupNamespace(node, prefix) === ns) return node.attrs[name];
  }
  return undefined;
}

/** Concatenated text of the node and its descendants, in document order. */
export function textContent(node: XmlNode): string {
  let result = "";
  for (const c of node.children) result += isElement(c) ? textContent(c) : c.text;
  return result;
}
