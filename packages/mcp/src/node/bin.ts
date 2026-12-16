#!/usr/bin/env node
/** The `lilydeck-mcp` executable: runs `runCli` and exits with its code. */
import { runCli } from "./cli.ts";

process.exitCode = await runCli();
