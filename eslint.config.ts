import { builtinModules } from "node:module";
import js from "@eslint/js";
import svelteParser from "svelte-eslint-parser";
import tseslint from "typescript-eslint";

/**
 * Dependency and isomorphism rules from docs/spec/13-repo.md and 09-extensibility.md.
 *
 * Every rule is a `no-restricted-imports` pattern on the import specifier. All imports
 * inside packages/core/src are relative with explicit `.ts` extensions, so a regular
 * expression over the specifier identifies the target module. In flat config a later
 * block replaces the options of the same rule, so each module class gets one complete
 * list built from the reusable groups below.
 */

type Pattern = { regex: string; message: string; importNames?: string[] };
type PathRule = {
  name: string;
  message: string;
  importNames?: string[];
  allowImportNames?: string[];
};

const CORE = "packages/core/src";

const nodeBuiltins: PathRule[] = builtinModules
  .filter((name) => !name.startsWith("_"))
  .map((name) => ({
    name,
    message: "Core is isomorphic: Node modules are forbidden (13-repo.md, Isomorphism).",
  }));

const nodePrefix: Pattern = {
  regex: "^node:",
  message: "Core is isomorphic: Node modules are forbidden (13-repo.md, Isomorphism).",
};

/** A module directory reached by a relative specifier, e.g. `../export/registry.ts`. */
const dir = (name: string): string => `^(\\.{1,2}/)+(.*/)?${name}(/|$)`;

const entry = (name: string): Pattern => ({
  regex: dir(name),
  message: `Entry point modules must not import each other; '${name}/' is off limits here (13-repo.md).`,
});

const internal = (name: "zip" | "xml"): Pattern => ({
  regex: dir(`internal/${name}`),
  message: `internal/${name} is not allowed from this module (13-repo.md, Dependency rules).`,
});

/** A feature part of any feature, reached from outside the feature folder. */
const featurePart = (part: "import" | "export" | "render"): Pattern => ({
  regex: `^(\\.{1,2}/)+(.*/)?features/[a-z_]+/${part}(\\.ts)?$`,
  message: `features/*/${part}.ts is only usable from the ${part}/ entry point (09-extensibility.md, Registries).`,
});

/** A sibling part inside the same feature folder (`./export.ts`). Only schema.ts is shared. */
const siblingPart = (part: "import" | "export" | "render" | "outline"): Pattern => ({
  regex: `^\\./${part}(\\.ts)?$`,
  message: "Parts of one feature must not import each other, except schema.ts (13-repo.md).",
});

/** A feature render part uses the render/ module only through its contract (and read helpers). */
const renderInternals: Pattern = {
  regex: "^(\\.{1,2}/)+render/(?!(contract|read)(\\.ts)?$)",
  message:
    "features/*/render.ts may import only render/contract.ts or render/read.ts from render/ (09-extensibility.md).",
};

/** A feature export part uses the export/ module only through its contract (S2). */
const exportInternals: Pattern = {
  regex: "^(\\.{1,2}/)+export/(?!contract(\\.ts)?$)",
  message:
    "features/*/export.ts may import only export/contract.ts from export/ (09-extensibility.md).",
};

const fflate: Pattern = {
  regex: "^fflate($|/)",
  message: "fflate is imported only from internal/zip (13-repo.md).",
};
const sax: Pattern = {
  regex: "^sax($|/)",
  message: "sax is imported only from internal/xml (13-repo.md).",
};
/**
 * An allowlist, not a blacklist: every fflate archive API (Unzip, UnzipInflate, Zip,
 * ZipDeflate, unzip*, zip*, …) and a namespace import are rejected, as is any API added
 * by a later fflate release. Only the raw deflate/inflate streams remain (08-security.md).
 */
const fflateArchiveApi: PathRule = {
  name: "fflate",
  allowImportNames: ["Inflate", "Deflate", "inflateSync", "deflateSync", "zlibSync"],
  message: "Only deflate/inflate streams of fflate are allowed (08-security.md, supply chain).",
};

const NETWORK_GLOBALS = [
  "fetch",
  "XMLHttpRequest",
  "WebSocket",
  "EventSource",
  "importScripts",
  // Other doors out of the sandbox: beacons, workers, QUIC and WebRTC channels (N4).
  "navigator",
  "Worker",
  "SharedWorker",
  "WebTransport",
  "RTCPeerConnection",
];

const GLOBAL_OBJECTS = "/^(globalThis|self|window)$/";
const ZOD_SOURCE = "/^zod/";
const ZOD_RECORDS = "/^(record|partialRecord|looseRecord)$/";

/** Selectors for `no-restricted-syntax` that every core source obeys. */
const CORE_SYNTAX = [
  {
    selector: "MemberExpression[property.name='constructor'][object.property.name='constructor']",
    message:
      "`x.constructor.constructor` is `Function`: dynamic code is forbidden (08-security.md).",
  },
  {
    selector:
      "CallExpression[callee.property.name=/^(push|unshift|splice|max|min|fromCharCode|fromCodePoint)$/] > SpreadElement",
    message:
      "A spread into a call throws RangeError past ~100k items; use a loop, reduce or sink.pushAll (08-security.md, N1).",
  },
  {
    selector: "CallExpression[callee.property.name='apply'][arguments.length=2]",
    message:
      "f.apply(thisArg, array) has the same argument limit as a spread; use a loop (08-security.md, N1).",
  },
  {
    selector: "ImportExpression",
    message: "Dynamic import() bypasses the import rules; use a static import (08-security.md).",
  },
  {
    selector: `MemberExpression[object.name=${GLOBAL_OBJECTS}][computed=true]:not([property.type='Literal'])`,
    message: "A computed property of the global object hides which global is reached (N4).",
  },
  {
    selector: `:matches(VariableDeclarator[init.name=${GLOBAL_OBJECTS}], AssignmentExpression[right.name=${GLOBAL_OBJECTS}])`,
    message:
      "Do not alias the global object: it hides `fetch`, `navigator` and friends (08-security.md).",
  },
  {
    selector: `ImportDeclaration[source.value=${ZOD_SOURCE}] > ImportNamespaceSpecifier[local.name!='z']`,
    message: "Import zod as `z` so the record rules can see its use (08-security.md, F1).",
  },
  {
    selector: `ImportDeclaration[source.value=${ZOD_SOURCE}] > ImportSpecifier[imported.name='z'][local.name!='z']`,
    message: "Import zod as `z` so the record rules can see its use (08-security.md, F1).",
  },
];

/** `record`, `partialRecord` and `looseRecord` of zod skip `__proto__` keys: use safeRecord. */
const ZOD_RECORD_SYNTAX = [
  {
    selector: `MemberExpression[object.name=/^(z|zod)$/][property.name=${ZOD_RECORDS}]`,
    message: "use safeRecord (08-security.md, F1): z.record accepts __proto__ keys.",
  },
  {
    selector: `MemberExpression[object.name=/^(z|zod)$/][property.value=${ZOD_RECORDS}]`,
    message: "use safeRecord (08-security.md, F1): z.record accepts __proto__ keys.",
  },
  {
    selector: "MemberExpression[property.name=/^(partialRecord|looseRecord)$/]",
    message:
      "use safeRecord (08-security.md, F1): z.partialRecord and z.looseRecord accept __proto__ keys.",
  },
  {
    selector: `ImportDeclaration[source.value=${ZOD_SOURCE}] > ImportSpecifier[imported.name=${ZOD_RECORDS}]`,
    message: "use safeRecord (08-security.md, F1): zod's record accepts __proto__ keys.",
  },
  {
    selector: `ExportNamedDeclaration[source.value=${ZOD_SOURCE}] > ExportSpecifier[local.name=${ZOD_RECORDS}]`,
    message: "use safeRecord (08-security.md, F1): zod's record accepts __proto__ keys.",
  },
];

const ENTRY_POINTS = ["import", "export", "render", "semantic", "bundle"] as const;
type EntryPoint = (typeof ENTRY_POINTS)[number];
const otherEntries = (self?: EntryPoint): Pattern[] =>
  ENTRY_POINTS.filter((e) => e !== self).map(entry);

const restrict = (patterns: Pattern[], extraPaths: PathRule[] = []) => ({
  "no-restricted-imports": [
    "error",
    {
      paths: [...nodeBuiltins, fflateArchiveApi, ...extraPaths],
      patterns: [nodePrefix, ...patterns],
    },
  ],
});

const coreBlocks = [
  // Root modules (and anything not covered by a more specific block below): only root.
  {
    files: [`${CORE}/**/*.ts`],
    rules: restrict([
      ...otherEntries(),
      internal("zip"),
      internal("xml"),
      featurePart("import"),
      featurePart("export"),
      featurePart("render"),
      fflate,
      sax,
    ]),
  },
  // The root registry (features/index.ts) reaches feature folders with `./<type>/…`.
  {
    files: [`${CORE}/features/*.ts`],
    rules: restrict([
      ...otherEntries(),
      internal("zip"),
      internal("xml"),
      featurePart("import"),
      featurePart("export"),
      featurePart("render"),
      {
        regex: "^\\./[a-z_]+/(import|export|render)(\\.ts)?$",
        message:
          "The root registry imports only schema.ts and outline.ts of a feature (09-extensibility.md).",
      },
      fflate,
      sax,
    ]),
  },
  // Feature parts that belong to the root entry point: no sibling parts except schema.ts.
  {
    files: [`${CORE}/features/*/schema.ts`, `${CORE}/features/*/outline.ts`],
    rules: restrict([
      ...otherEntries(),
      internal("zip"),
      internal("xml"),
      featurePart("import"),
      featurePart("export"),
      featurePart("render"),
      siblingPart("import"),
      siblingPart("export"),
      siblingPart("render"),
      siblingPart("outline"),
      fflate,
      sax,
    ]),
  },
  {
    files: [`${CORE}/import/**/*.ts`],
    rules: restrict([
      ...otherEntries("import"),
      featurePart("export"),
      featurePart("render"),
      fflate,
      sax,
    ]),
  },
  {
    files: [`${CORE}/export/**/*.ts`],
    rules: restrict([
      ...otherEntries("export"),
      featurePart("import"),
      featurePart("render"),
      fflate,
      sax,
    ]),
  },
  // Common render code reaches a feature only through the registry (09-extensibility.md).
  {
    files: [`${CORE}/render/**/*.ts`],
    ignores: [`${CORE}/render/registry.ts`],
    rules: restrict([
      ...otherEntries("render"),
      internal("zip"),
      internal("xml"),
      featurePart("import"),
      featurePart("export"),
      featurePart("render"),
      fflate,
      sax,
    ]),
  },
  {
    files: [`${CORE}/render/registry.ts`],
    rules: restrict([
      ...otherEntries("render"),
      internal("zip"),
      internal("xml"),
      featurePart("import"),
      featurePart("export"),
      fflate,
      sax,
    ]),
  },
  {
    files: [`${CORE}/semantic/**/*.ts`],
    rules: restrict([
      ...otherEntries("semantic"),
      internal("zip"),
      internal("xml"),
      featurePart("import"),
      featurePart("export"),
      featurePart("render"),
      fflate,
      sax,
    ]),
  },
  {
    files: [`${CORE}/bundle/**/*.ts`],
    rules: restrict([
      ...otherEntries("bundle"),
      internal("xml"),
      featurePart("import"),
      featurePart("export"),
      featurePart("render"),
      fflate,
      sax,
    ]),
  },
  // Feature import part: root, its own schema.ts, internal/xml and the import contract.
  {
    files: [`${CORE}/features/*/import.ts`],
    rules: restrict([
      ...otherEntries("import"),
      internal("zip"),
      featurePart("export"),
      featurePart("render"),
      siblingPart("export"),
      siblingPart("render"),
      siblingPart("outline"),
      fflate,
      sax,
    ]),
  },
  {
    files: [`${CORE}/features/*/export.ts`],
    rules: restrict([
      ...otherEntries("export"),
      internal("zip"),
      featurePart("import"),
      featurePart("render"),
      siblingPart("import"),
      siblingPart("render"),
      siblingPart("outline"),
      exportInternals,
      fflate,
      sax,
    ]),
  },
  {
    files: [`${CORE}/features/*/render.ts`],
    rules: restrict([
      ...otherEntries("render"),
      internal("zip"),
      internal("xml"),
      featurePart("import"),
      featurePart("export"),
      siblingPart("import"),
      siblingPart("export"),
      siblingPart("outline"),
      renderInternals,
      fflate,
      sax,
    ]),
  },
  // The only homes of the two parsing libraries.
  {
    files: [`${CORE}/internal/zip/**/*.ts`],
    rules: restrict([...otherEntries(), internal("xml"), sax]),
  },
  {
    files: [`${CORE}/internal/xml/**/*.ts`],
    rules: restrict([...otherEntries(), internal("zip"), fflate]),
  },
  // Tests next to the code may cross module boundaries (round-trip through several entry
  // points) but stay isomorphic: they also run in the browser project.
  {
    files: [`${CORE}/**/*.test.ts`],
    rules: restrict([]),
  },
  // Isomorphism: Node globals are forbidden everywhere in core sources.
  // No network, no dynamic code (08-security.md): the core never reaches out and never evals.
  {
    files: [`${CORE}/**/*.ts`],
    // no-implied-eval resolves `setTimeout("code")` through declared globals.
    languageOptions: { globals: { setTimeout: "readonly", setInterval: "readonly" } },
    rules: {
      "no-restricted-globals": [
        "error",
        ...["Buffer", "process", "global", "require", "module", "__dirname", "__filename"].map(
          (name) => ({ name, message: "Core is isomorphic: Node globals are forbidden." }),
        ),
        ...NETWORK_GLOBALS.map((name) => ({
          name,
          message: "Core never touches the network (08-security.md).",
        })),
      ],
      // `globalThis.fetch`, `self.fetch`, `window.fetch` are the same door.
      "no-restricted-properties": [
        "error",
        ...["globalThis", "self", "window"].flatMap((object) =>
          [...NETWORK_GLOBALS, "eval", "Function"].map((property) => ({
            object,
            property,
            message: "Core never touches the network or evaluates code (08-security.md).",
          })),
        ),
      ],
      "no-restricted-syntax": ["error", ...CORE_SYNTAX, ...ZOD_RECORD_SYNTAX],
      "no-eval": ["error", { allowIndirect: false }],
      "no-new-func": "error",
      "no-implied-eval": "error",
    },
  },
  // The one home of the safe record wrapper.
  {
    files: [`${CORE}/schema/safe_record.ts`],
    rules: { "no-restricted-syntax": ["error", ...CORE_SYNTAX] },
  },
];

/** apps/* use only the public entry points of the `lilideck` package. */
const appImportRule = {
  "no-restricted-imports": [
    "error",
    {
      patterns: [
        {
          regex: "^lilideck/(?!(import|export|render|semantic|bundle|schema/[^/]+\\.json)$)",
          message: "Apps import only the public entry points of lilideck (12-preview-app.md).",
        },
        {
          regex: "packages/core",
          message: "Apps import only the public entry points of lilideck (12-preview-app.md).",
        },
      ],
    },
  ],
};

const appBlocks = [
  {
    files: ["apps/**/*.ts"],
    // e2e tests build hand-made pptx files with the core's test builders (decision I89).
    ignores: ["apps/*/e2e/**"],
    rules: appImportRule,
  },
  // `.svelte` components are parsed with svelte-eslint-parser (script blocks in TypeScript);
  // the compiler and svelte-check own every other rule there, so only the import rule runs.
  {
    files: ["apps/**/*.svelte"],
    languageOptions: { parser: svelteParser, parserOptions: { parser: tseslint.parser } },
    rules: { ...appImportRule, "no-undef": "off" },
  },
];

/**
 * packages/mcp (13-repo.md, "Правила пакета packages/mcp"): the core only through the public
 * entry points of `lilideck`; the SDK only through the root of `@modelcontextprotocol/server`
 * (`/stdio` in src/node/); the client SDK is a test dependency; Node modules and the
 * globals `Buffer` and `process` only in src/node/; src/http/ and src/node/ are reached only
 * from where the table allows.
 */
const MCP = "packages/mcp/src";

const MCP_NODE_MESSAGE =
  "lilideck-mcp is isomorphic outside src/node/: Node modules are forbidden (13-repo.md).";

const mcpNodeBuiltins: PathRule[] = nodeBuiltins.map(({ name }) => ({
  name,
  message: MCP_NODE_MESSAGE,
}));

const mcpCore: Pattern[] = [
  {
    regex: "^lilideck/(?!(import|export|render|semantic|bundle|schema/[^/]+\\.json)$)",
    message: "The server uses only the public entry points of lilideck (13-repo.md).",
  },
  {
    regex: "(^|/)packages/core(/|$)|^(\\.\\./)+core(/|$)",
    message: "The core is imported by package name only, never by a relative path (13-repo.md).",
  },
  {
    regex: "^@modelcontextprotocol/client($|/)",
    message:
      "@modelcontextprotocol/client is a test dependency; src/ must not import it (13-repo.md).",
  },
];

const mcpServerRootOnly: Pattern = {
  regex: "^@modelcontextprotocol/server/",
  message:
    "Only the root of @modelcontextprotocol/server outside src/node/; /stdio is for src/node/ (13-repo.md).",
};

const mcpServerStdioOnly: Pattern = {
  regex: "^@modelcontextprotocol/server/(?!stdio$)",
  message:
    "src/node/ may use only the root and /stdio of @modelcontextprotocol/server (13-repo.md).",
};

const mcpDir = (name: "http" | "node"): Pattern => ({
  regex: `^(\\.{1,2}/)+(.*/)?${name}(/|$)`,
  message: `src/${name}/ is not reachable from this module (13-repo.md, packages/mcp rules).`,
});

/** The package's own name: src/ reaches its modules by relative path, never through it. */
const mcpSelf: Pattern = {
  regex: "^lilideck-mcp($|/)",
  message:
    "src/ imports its own modules by relative path; lilideck-mcp/* would bypass the rules below (13-repo.md).",
};

/**
 * Specifiers that name a module outside the rules above: an absolute path, a URL of any
 * scheme but `node:` (`file:`, `data:`, a drive letter), or a percent-encoded name that the
 * directory patterns would not recognise.
 */
const mcpOpaque: Pattern[] = [
  {
    regex: "^([/\\\\]|(?!node:)[A-Za-z][A-Za-z0-9+.-]*:)",
    message:
      "src/ imports by package name or relative path only: no absolute paths or URLs (13-repo.md).",
  },
  {
    regex: "%",
    message: "Percent-encoded import specifiers bypass the import rules (13-repo.md).",
  },
];

/** Dynamic `import()` is not checked by `no-restricted-imports`: there is none in src/. */
const MCP_DYNAMIC_IMPORT = {
  selector: "ImportExpression",
  message: "Dynamic import() bypasses the import rules; use a static import (13-repo.md).",
};

const MCP_NODE_GLOBALS = [
  "Buffer",
  "process",
  "global",
  "require",
  "module",
  "__dirname",
  "__filename",
];
/**
 * The global object under any name: through it every Node global is one alias, destructuring
 * or `Reflect.get` away, so isomorphic code uses bare globals (`crypto`, `atob`) only.
 */
const MCP_GLOBAL_OBJECT_NAMES = ["globalThis", "self", "window", "global"];
const MCP_GLOBAL_OBJECTS = `/^(${MCP_GLOBAL_OBJECT_NAMES.join("|")})$/`;
const MCP_NODE_GLOBAL_NAMES = `/^(${MCP_NODE_GLOBALS.join("|")})$/`;

/** `globalThis.process`, `self["Buffer"]`, `(globalThis as any).process` and the like. */
const MCP_GLOBAL_ALIASES = ["object.name", "object.expression.name"].flatMap((object) =>
  ["property.name", "property.value"].map((property) => ({
    selector: `MemberExpression[${object}=${MCP_GLOBAL_OBJECTS}][${property}=${MCP_NODE_GLOBAL_NAMES}]`,
    message: "Node globals are allowed only in src/node/, also through globalThis (13-repo.md).",
  })),
);

const mcpIsomorphicRules = (patterns: Pattern[]) => ({
  "no-restricted-imports": [
    "error",
    {
      paths: mcpNodeBuiltins,
      patterns: [{ ...nodePrefix, message: MCP_NODE_MESSAGE }, mcpSelf, ...mcpOpaque, ...patterns],
    },
  ],
  "no-restricted-globals": [
    "error",
    ...MCP_NODE_GLOBALS.map((name) => ({
      name,
      message: "Node globals are allowed only in src/node/ (13-repo.md).",
    })),
    ...MCP_GLOBAL_OBJECT_NAMES.filter((name) => !MCP_NODE_GLOBALS.includes(name)).map((name) => ({
      name,
      message:
        "The global object is not used outside src/node/: it reaches Node globals (13-repo.md).",
    })),
  ],
  "no-restricted-syntax": ["error", MCP_DYNAMIC_IMPORT, ...MCP_GLOBAL_ALIASES],
  // Code from strings reaches every global without naming it.
  "no-eval": "error",
  "no-implied-eval": "error",
  "no-new-func": "error",
});

/**
 * Sources in any module flavour. Only TypeScript belongs in src/ (a test checks it); the
 * JavaScript extensions are here so that a stray file is still held to the rules.
 */
const mcpFiles = (glob: string): string[] =>
  ["ts", "mts", "cts", "js", "mjs", "cjs"].map((ext) => `${glob}.${ext}`);

/** As in the core: no-implied-eval resolves `setTimeout("code")` through declared globals. */
const MCP_TIMER_GLOBALS = {
  globals: { setTimeout: "readonly", setInterval: "readonly" },
} as const;

const mcpBlocks = [
  {
    files: mcpFiles(`${MCP}/**/*`),
    ignores: [`${MCP}/http/**`, `${MCP}/node/**`],
    languageOptions: MCP_TIMER_GLOBALS,
    rules: mcpIsomorphicRules([...mcpCore, mcpServerRootOnly, mcpDir("http"), mcpDir("node")]),
  },
  {
    files: mcpFiles(`${MCP}/http/**/*`),
    languageOptions: MCP_TIMER_GLOBALS,
    rules: mcpIsomorphicRules([...mcpCore, mcpServerRootOnly, mcpDir("node")]),
  },
  {
    files: mcpFiles(`${MCP}/node/**/*`),
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: [...mcpCore, mcpServerStdioOnly, mcpSelf, ...mcpOpaque] },
      ],
      "no-restricted-syntax": ["error", MCP_DYNAMIC_IMPORT],
    },
  },
];

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/coverage/**",
      "**/.svelte-kit/**",
      "packages/core/.vitest/**",
      "**/.vitest/**",
      ".omc/**",
      ".claude/**",
      ".agents/**",
      "docs/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.ts"],
    rules: {
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
    },
  },
  ...coreBlocks,
  ...appBlocks,
  ...mcpBlocks,
);
