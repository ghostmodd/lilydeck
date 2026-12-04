import { FORMAT_VERSION } from "../../src/schema/version.ts";
import type { Deck } from "../../src/schema/deck.ts";
import canonicalExample from "../fixtures/spec/01-canonical.example.json" with { type: "json" };

/**
 * Spec examples are copied into fixtures as is (docs/spec/README.md). The spec describes
 * format "1.0"; before 1.0 the package reads only its own version (decisions.md I1), so
 * loaders substitute the version and nothing else.
 */
export function withCurrentVersion<T extends { version: string }>(document: T): T {
  return { ...structuredClone(document), version: FORMAT_VERSION };
}

/** The example of 01-canonical.md, "Пример". A fresh deep copy on every call. */
export function canonicalExampleDeck(): Deck {
  return withCurrentVersion(canonicalExample) as Deck;
}

/** The example exactly as written in the spec (version "1.0"). */
export function canonicalExampleRaw(): unknown {
  return structuredClone(canonicalExample);
}
