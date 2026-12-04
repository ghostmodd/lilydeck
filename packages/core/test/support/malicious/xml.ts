// Generator of hostile XML documents for tests (11-testing "Вредоносные файлы").

const encoder = new TextEncoder();

/** DOCTYPE declaring an external entity that points at a local file. */
export function externalEntityXml(): Uint8Array {
  return encoder.encode(
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<!DOCTYPE r [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>\n' +
      "<r>&xxe;</r>",
  );
}

/** "Billion laughs": each entity expands to ten copies of the previous one. */
export function entityExpansionXml(levels = 10): Uint8Array {
  let dtd = '<!ENTITY lol0 "lol">';
  for (let i = 1; i < levels; i++) {
    dtd += `<!ENTITY lol${i} "${`&lol${i - 1};`.repeat(10)}">`;
  }
  return encoder.encode(
    `<?xml version="1.0"?>\n<!DOCTYPE lolz [${dtd}]>\n<lolz>&lol${levels - 1};</lolz>`,
  );
}

/** Elements nested `depth` levels deep. */
export function deepXml(depth: number): Uint8Array {
  return encoder.encode("<a>".repeat(depth) + "</a>".repeat(depth));
}

/** Well-formed document of at least `bytes` bytes. */
export function largeXml(bytes: number): Uint8Array {
  return encoder.encode(`<r>${"x".repeat(bytes)}</r>`);
}
