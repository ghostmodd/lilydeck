/** Length of an asset id in hex characters (02-assets.md, "Метаданные"). */
const ID_HEX_LENGTH = 32;

/** `AssetId`: the first 32 lower-case hex characters of SHA-256 via Web Crypto. */
export async function assetId(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", Uint8Array.from(bytes)));
  let hex = "";
  for (const byte of digest.subarray(0, ID_HEX_LENGTH / 2))
    hex += byte.toString(16).padStart(2, "0");
  return hex;
}
