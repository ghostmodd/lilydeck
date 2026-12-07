/**
 * Reading a request body under a byte limit (14-mcp.md, "HTTP", step 6): the bytes
 * actually read are counted, so a body without `Content-Length`, or with a false one,
 * cannot get past the limit. A declared length above the limit is refused without reading.
 */
export type BodyRead =
  { kind: "ok"; bytes: Uint8Array } | { kind: "too-large" } | { kind: "unreadable" };

export async function readBody(request: Request, maxBytes: number): Promise<BodyRead> {
  const declared = request.headers.get("content-length");
  if (declared !== null && /^\s*\d+\s*$/.test(declared) && Number(declared) > maxBytes) {
    return { kind: "too-large" };
  }
  if (request.body === null) return { kind: "ok", bytes: new Uint8Array(0) };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > maxBytes) {
        void reader.cancel().catch(() => {});
        return { kind: "too-large" };
      }
      chunks.push(value);
    }
  } catch {
    return { kind: "unreadable" };
  }
  const bytes = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { kind: "ok", bytes };
}
