import { z } from "zod";

// PostgreSQL text and JSONB cannot represent NUL or unpaired surrogates.
const plain = (limit: number) =>
  z
    .string()
    .max(limit)
    .refine((value) => !/[\0\uD800-\uDFFF]/u.test(value), "Invalid Unicode text.");
const required = (limit: number) => plain(limit).min(1).regex(/\S/, "Enter some text.");

export const memoryQuery = required(160);
export const memoryPage = z.int32().nonnegative();
export const memoryInput = z.strictObject({
  base_version: z.int32().positive().describe("Current file version from get_artifact_context"),
  base_revision: z.int32().nonnegative().describe("Memory revision reviewed, or zero for the first save"),
  purpose: plain(2000),
  constraints: plain(2000),
  decisions: z.array(z.strictObject({ decision: required(500), reason: required(500) })).max(12),
  sources: plain(2000),
});
