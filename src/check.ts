// Checking something at a boundary. Prose from Slack, the DOM, and files on
// disk are all somebody else's output, and a TypeScript type checks none of
// them — so every step validates what it reads against a schema.

import type { z } from "zod";

/** Check something at a boundary, or stop with what is wrong and where. */
export function check<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  console.error(`${what} is not what it should be:`);
  for (const issue of result.error.issues.slice(0, 10)) {
    console.error(`  ${issue.path.join(".") || "(root)"}: ${issue.message}`);
  }
  process.exit(1);
}
