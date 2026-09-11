// Join the two halves of the user index into one table, on user id: the avatars
// and the profile attributes describe the same people, so nothing here matches
// by name.
//
//   bun run build-users        # -> data/users.json
//
//   "U0EXAMPLE": { "display": "alice", "avatar": "https://ca.slack-edge…",
//                  "email": "alice@example.com", "title": "Frontend Developer" }
//
// The report matters more than the file: it names who has an avatar and no
// attributes, which is the list to chase with a name search or a profile read.

import { AVATARS, ATTRIBUTES, USERS } from "./paths.ts";
import { check } from "./check.ts";
import { AttributesById, Avatars, Users } from "./domain/user.ts";

/** Each input is another step's output, so say which step has not run rather
 *  than dying on a file open — and check the file rather than trusting it. */
async function half<T>(path: string, schema: Parameters<typeof check<T>>[0], step: string): Promise<T> {
  const file = Bun.file(path);
  if (!(await file.exists())) {
    console.error(`no ${path} — ${step}`);
    process.exit(1);
  }
  return check(schema, await file.json(), path);
}

const avatars = await half(AVATARS, Avatars, "no avatars yet: run `bun run fetch-avatars`.");
const attributes = await half(
  ATTRIBUTES, AttributesById,
  "no attributes yet: query each domain in data/domains.json and pipe each " +
    "answer through `bun run add-attributes`.");
const byId = new Map(Object.entries(attributes));

const ids = [...new Set([...Object.keys(avatars), ...byId.keys()])].sort();
// Absent and null say different things, and the difference is the stop
// criterion: a field that is missing has never been looked for, while null
// means it was and Slack has none. So a field is written only once its half has
// run for that person, and the report names the missing ones rather than the
// nulls.
const users = Object.fromEntries(ids.map((id) => {
  const known = avatars[id];
  const attrs = byId.get(id);
  return [id, {
    // Both halves carry the same display name, so either will do.
    display: known?.display ?? attrs?.display ?? null,
    ...(known ? { avatar: known.avatar } : {}),
    ...(attrs ? { email: attrs.email, title: attrs.title } : {}),
  }];
}));
await Bun.write(USERS, JSON.stringify(check(Users, users, "the joined index"), null, 2) + "\n");

/** Never looked up, as opposed to looked up and empty. */
const unsearched = ids.filter((id) => !byId.has(id));
const undrawn = ids.filter((id) => !avatars[id]);
const disagree = ids.filter((id) => {
  const a = avatars[id]?.display, b = byId.get(id)?.display;
  return a && b && a !== b;
});

console.log(`${ids.length} users -> ${USERS}`);
console.log(`  ${Object.keys(avatars).length} with an avatar, ${byId.size} with attributes`);
console.log(`  ${unsearched.length} never looked up — search or read their profile, then join again`);
for (const id of unsearched.slice(0, 8)) console.log(`      ${id}  ${avatars[id]!.display ?? "?"}`);
if (undrawn.length) {
  console.log(`  ${undrawn.length} with no avatar looked for — nothing in the directory draws them`);
  for (const id of undrawn.slice(0, 5)) console.log(`      ${id}  ${byId.get(id)!.display}`);
}
if (disagree.length) {
  console.log(`  ${disagree.length} where the two sources name the person differently:`);
  for (const id of disagree.slice(0, 5)) {
    console.log(`      ${id}  avatars "${avatars[id]!.display}" vs attributes "${byId.get(id)!.display}"`);
  }
}
