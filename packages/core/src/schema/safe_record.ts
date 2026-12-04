import { z } from "zod";

/**
 * Key that a JSON object can own (`JSON.parse` makes it an own property) but a plain
 * object cannot take by assignment: `out["__proto__"] = v` replaces the prototype.
 */
export const PROTO_KEY = "__proto__";

/**
 * `z.record` that rejects an own `__proto__` key (08-security.md, "Правила JSON-входа").
 * Zod drops such a key from the parsed output without an issue, so a check on the
 * output cannot see it; this record reports it while parsing, as an `invalid_key` issue
 * at the key (`schema/invalid-value` with `data.reason = "key"`), and then parses the
 * other keys as usual. The schema stays a record (`def.type === "record"`), so the
 * schema walks and the JSON Schema generator treat it as one; clones (`.refine`,
 * `.meta`) keep the check because they are built by the same constructor.
 */
const ZodSafeRecord: z.core.$constructor<z.ZodRecord> = z.core.$constructor(
  "ZodSafeRecord",
  (inst, def) => {
    z.ZodRecord.init(inst, def);
    const parse = inst._zod.parse;
    inst._zod.parse = (payload, ctx) => {
      const input = payload.value;
      if (typeof input === "object" && input !== null && Object.hasOwn(input, PROTO_KEY)) {
        payload.issues.push({
          code: "invalid_key",
          origin: "record",
          issues: [],
          input: PROTO_KEY,
          path: [PROTO_KEY],
          inst,
        });
      }
      return parse(payload, ctx);
    };
  },
);

/** Use instead of `z.record` for every map keyed by strings from untrusted input. */
export function safeRecord<K extends z.core.$ZodRecordKey, V extends z.core.SomeType>(
  keyType: K,
  valueType: V,
): z.ZodRecord<K, V> {
  return new ZodSafeRecord({
    type: "record",
    keyType,
    valueType: valueType as unknown as z.core.$ZodType,
  }) as unknown as z.ZodRecord<K, V>;
}
