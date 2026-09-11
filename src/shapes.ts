// What each file in the index holds, as schemas rather than as trust. Every
// step validates at its boundary: prose from Slack, the DOM, and files on disk
// are all somebody else's output, and a TypeScript type checks none of them.
//
// Absent and null mean different things throughout. A field that is missing has
// never been looked for; null says it was and Slack has none.

import { z } from "zod";

const id = z.string().regex(/^[UBW][A-Z0-9]{5,}$/, "not a Slack user id");

/** A name or title that reads as `Label: value` means a parser slipped a line,
 *  which is how an email once became somebody's job title. */
const plain = (field: string) =>
  z.string().refine((v) => !/^[A-Z][A-Za-z ]{2,20}:\s/.test(v), {
    message: `${field} looks like another field's label`,
  });

const email = z.string().regex(/^\S+@\S+\.\S+$/, "not an address");

/** One person as the People directory draws them. The avatar URL carries the
 *  user id, so both come from the same string. */
export const Avatar = z.object({
  display: z.string().nullable(),
  avatar: z.string().url(),
  seen: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "not a date"),
});

/** One person's profile attributes, as stored — the id is the key. */
export const Attributes = z.object({
  display: plain("display").min(1),
  email: email.nullable(),
  title: plain("title").nullable(),
  at: z.string(),
});

/** One person as an answer from Slack parses, before storing. */
export const Parsed = z.object({
  id,
  display: plain("display").min(1),
  email: email.nullable(),
  title: plain("title").nullable(),
});

/** One person in the joined index. A key is absent where its half has not run
 *  for them, which is why avatar, email and title are optional rather than
 *  nullable-and-always-present. */
export const User = z.object({
  display: z.string().nullable(),
  avatar: z.string().url().optional(),
  email: email.nullable().optional(),
  title: z.string().nullable().optional(),
});

export const Avatars = z.record(id, Avatar);
export const AttributesById = z.record(id, Attributes);
export const Users = z.record(id, User);

export type Avatar = z.infer<typeof Avatar>;
export type Attributes = z.infer<typeof Attributes>;
export type Parsed = z.infer<typeof Parsed>;
export type User = z.infer<typeof User>;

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
