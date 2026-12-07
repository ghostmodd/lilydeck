/**
 * Strict checking of `HttpOptions` (14-mcp.md, "HTTP"): every mistake is a `TypeError` at
 * creation, listing the problems, before any request is served.
 */
import {
  buildOAuthProtectedResourceMetadata,
  getOAuthProtectedResourceMetadataUrl,
  type AuthMetadataOptions,
  type OAuthProtectedResourceMetadata,
  type OAuthTokenVerifier,
} from "@modelcontextprotocol/server";
import { z } from "zod";

/** Default `maxRequestBytes`: 16 MiB. */
export const DEFAULT_MAX_REQUEST_BYTES = 16 * 1024 * 1024;

/** Well-known path of the RFC 8414 document of the authorization server. */
const AUTHORIZATION_SERVER_METADATA_PATH = "/.well-known/oauth-authorization-server";

export interface CheckedOAuth {
  verifier: OAuthTokenVerifier;
  requiredScopes: string[];
  /** The token audience this server accepts: `metadata.resourceServerUrl`. */
  resource: URL;
  /** Advertised in `WWW-Authenticate` as `resource_metadata`. */
  resourceMetadataUrl: string;
  /** Path of the RFC 9728 document and the document itself. */
  resourceMetadataPath: string;
  resourceMetadata: OAuthProtectedResourceMetadata;
  /** Path of the RFC 8414 document and the document (the host's `oauthMetadata`). */
  authorizationServerMetadataPath: string;
  authorizationServerMetadata: AuthMetadataOptions["oauthMetadata"];
}

export interface CheckedHttpOptions {
  /** Lower case, without ports. */
  allowedHosts: readonly string[];
  path: string;
  oauth: CheckedOAuth | undefined;
  maxRequestBytes: number;
}

/** A host name without a port, as `URL` normalises it (lower case, IPv6 in brackets). */
const isBareHostname = (value: string): boolean => {
  try {
    return new URL(`http://${value}`).hostname === value.toLowerCase() && !value.includes("/");
  } catch {
    return false;
  }
};

/** An absolute path in the normal form of `URL`, without query or fragment. */
const isNormalPath = (value: string): boolean => {
  if (!value.startsWith("/") || value.startsWith("//")) return false;
  try {
    return new URL(value, "http://h").pathname === value;
  } catch {
    return false;
  }
};

const OAuthSchema = z.strictObject({
  verifier: z.custom<OAuthTokenVerifier>(
    (value) =>
      typeof value === "object" &&
      value !== null &&
      typeof (value as Record<string, unknown>).verifyAccessToken === "function",
    { message: "Expected an OAuthTokenVerifier with verifyAccessToken." },
  ),
  metadata: z.custom<AuthMetadataOptions>(
    (value) =>
      typeof value === "object" &&
      value !== null &&
      (value as Record<string, unknown>).resourceServerUrl instanceof URL &&
      typeof (value as Record<string, unknown>).oauthMetadata === "object" &&
      (value as Record<string, unknown>).oauthMetadata !== null,
    { message: "Expected AuthMetadataOptions with resourceServerUrl (URL) and oauthMetadata." },
  ),
  requiredScopes: z.array(z.string().min(1)).optional(),
});

const HttpOptionsSchema = z.strictObject({
  allowedHosts: z
    .array(z.string().refine(isBareHostname, { message: "Expected a host name without a port." }))
    .min(1, { message: "Expected at least one host name." }),
  path: z
    .string()
    .refine(isNormalPath, { message: "Expected an absolute path without query or fragment." })
    .optional(),
  oauth: OAuthSchema.optional(),
  allowAnonymous: z.boolean().optional(),
  maxRequestBytes: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
});

function fail(problems: readonly string[]): never {
  throw new TypeError(`createHttpHandler: invalid options: ${problems.join("; ")}`);
}

function checkOAuth(oauth: z.infer<typeof OAuthSchema>, path: string): CheckedOAuth {
  const { metadata } = oauth;
  const resource = metadata.resourceServerUrl;
  if (resource.pathname !== path) {
    fail([
      `options/oauth/metadata/resourceServerUrl: its path '${resource.pathname}' differs from the endpoint path '${path}'.`,
    ]);
  }
  let resourceMetadata: OAuthProtectedResourceMetadata;
  try {
    resourceMetadata = buildOAuthProtectedResourceMetadata(metadata);
  } catch (error) {
    // The SDK refuses a non-HTTPS issuer outside localhost, a query or a fragment in it.
    return fail([
      `options/oauth/metadata/oauthMetadata/issuer: ${error instanceof Error ? error.message : "invalid"}.`,
    ]);
  }
  const resourceMetadataUrl = getOAuthProtectedResourceMetadataUrl(resource);
  return {
    verifier: oauth.verifier,
    requiredScopes: [...(oauth.requiredScopes ?? [])],
    resource,
    resourceMetadataUrl,
    resourceMetadataPath: new URL(resourceMetadataUrl).pathname,
    resourceMetadata,
    authorizationServerMetadataPath: AUTHORIZATION_SERVER_METADATA_PATH,
    authorizationServerMetadata: metadata.oauthMetadata,
  };
}

/**
 * Checks the options; throws `TypeError` listing the problems. `authenticates` comes from the
 * instance's checked settings, never from a property of the instance itself.
 */
export function parseHttpOptions(authenticates: boolean, options: unknown): CheckedHttpOptions {
  if (typeof options !== "object" || options === null || Array.isArray(options)) {
    fail(["options must be an object with allowedHosts."]);
  }
  const parsed = HttpOptionsSchema.safeParse(options);
  if (!parsed.success) {
    fail(
      parsed.error.issues.flatMap((issue) => {
        const at = ["options", ...issue.path.map(String)].join("/");
        return issue.code === "unrecognized_keys"
          ? issue.keys.map((key) => `${at}/${key}: unknown option.`)
          : [`${at}: ${issue.message}`];
      }),
    );
  }
  const value = parsed.data;
  if (value.oauth !== undefined && !authenticates) {
    fail([
      "options/oauth: requires the authenticate callback; only the host can turn token information into a subject.",
    ]);
  }
  if (!authenticates && value.allowAnonymous !== true) {
    fail([
      "the instance has no authenticate callback; set auth.authenticate or allowAnonymous: true.",
    ]);
  }
  const path = value.path ?? "/mcp";
  return {
    allowedHosts: Object.freeze(value.allowedHosts.map((host) => host.toLowerCase())),
    path,
    oauth: value.oauth === undefined ? undefined : checkOAuth(value.oauth, path),
    maxRequestBytes: value.maxRequestBytes ?? DEFAULT_MAX_REQUEST_BYTES,
  };
}
