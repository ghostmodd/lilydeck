/** Entry point `lilydeck-mcp/node` (14-mcp.md): disk, stdio, HTTP server, command line. Node 22+. */
export { createFileDeckStore } from "./file_deck_store.ts";
export { createFileWorkspace } from "./file_workspace.ts";
export { serveStdio } from "./serve_stdio.ts";
export { createNodeListener, serveHttp } from "./serve_http.ts";
export type { ServeHttpOptions } from "./serve_http.ts";
export { runCli } from "./cli.ts";
export type { CliIo } from "./cli.ts";
