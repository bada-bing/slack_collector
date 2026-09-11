// Collect a person's profile attributes — email and title — from Slack, whose
// user tools answer in prose. A session makes the call and pipes the answer in unread; this parses
// it, validates it and folds it into a table.
//
//   <slack_search_users answer>      | bun run add-attributes
//   <slack_read_user_profile answer> | bun run add-attributes
//
// Two answer shapes are accepted, one per call, and nothing else. A shape that
// does not match is an error rather than a run that adds nobody — Slack has
// changed this format once already.
//
// `slack_search_users` with `response_format="concise"`:
//
//   # Search Results for: example.com
//
//   ## Users (2 results)
//   1. alice - U0EXAMPLE - alice@example.com - Frontend Developer
//   2. bob - U0EXAMPL2 - bob@example.com
//
//   For the next page of results use cursor `Q1VSUkVOVF9QQUdFOjI=`
//
// `slack_read_user_profile`, which answers about one person:
//
//   User ID: U0EXAMPLE
//   Username: alice
//   Display Name: alice
//   Real Name: Alice Example
//   Title: Frontend Developer
//   Email: alice@example.com

import { z } from "zod";
import { ATTRIBUTES, ATTRIBUTES_LOG, SEARCH_RAW } from "./paths.ts";

/** What one person's attributes must look like. A title or a name that reads as
 *  `Label: value` means the parser slipped a line, which is how an email once
 *  became somebody's job title. */
const notALabel = (field: string) =>
  z.string().refine((v) => !/^[A-Z][A-Za-z ]{2,20}:\s/.test(v), {
    message: `${field} looks like another field's label`,
  });

const Attributes = z.object({
  id: z.string().regex(/^[UBW][A-Z0-9]{5,}$/, "not a Slack user id"),
  display: notALabel("display").min(1),
  /** Null where Slack gives none — a bot, or a profile that hides it. Recording
   *  the person without one is what takes them off the list still to look up:
   *  they have been looked up, and there is nothing to find. */
  email: z.string().regex(/^\S+@\S+\.\S+$/, "not an address").nullable(),
  title: notALabel("title").nullable(),
});
type Attributes = z.infer<typeof Attributes>;

/** A numbered row. Anchored on the id and the address rather than the
 *  separator, because a name and a title can both contain " - ". */
const ROW =
  /^\s*\d+\.\s+(?<display>.+?)\s+-\s+(?<id>[UBW][A-Z0-9]{5,})\s+-\s+(?<email>\S+@\S+?)(?:\s+-\s+(?<title>.+?))?\s*$/;

function searchRows(text: string): unknown[] {
  const rows: unknown[] = [];
  for (const line of text.split("\n")) {
    const m = ROW.exec(line);
    if (m?.groups) {
      const { display, id, email, title } = m.groups;
      rows.push({ id, display: display!.trim(), email, title: title?.trim() ?? null });
    }
  }
  return rows;
}

/** One labelled block. Spaces and tabs only, never `\s`: an empty field would
 *  otherwise skip the newline and take the next line's text. */
function oneProfile(text: string): unknown[] {
  const field = (label: string) =>
    new RegExp(`^[ \\t]*${label}[ \\t]*:[ \\t]*(\\S.*?)[ \\t]*$`, "im").exec(text)?.[1] ?? null;
  const id = field("User ID");
  if (!id) return [];
  return [{
    id,
    display: field("Display Name") ?? field("Real Name") ?? field("Username") ?? id,
    email: field("Email"),
    title: field("Title"),
  }];
}

const incoming = await Bun.stdin.text();
if (!incoming.trim()) {
  console.error("nothing on stdin — pipe a Slack answer in");
  process.exit(2);
}

const found = searchRows(incoming);
const raw = found.length ? found : oneProfile(incoming);

if (!raw.length) {
  if (/no results found/i.test(incoming)) {
    console.log("that answer held no users — nothing absorbed");
    process.exit(0);
  }
  console.error("that answer matches neither shape this reads, so nothing was written.");
  console.error("Pass response_format=\"concise\" to slack_search_users; if the format itself");
  console.error("has changed, the header of src/add-attributes.ts says what is expected.");
  console.error(incoming.split("\n").slice(0, 6).join("\n"));
  process.exit(1);
}

const checked = z.array(Attributes).safeParse(raw);
if (!checked.success) {
  console.error("parsed, but not a person:");
  for (const issue of checked.error.issues) {
    console.error(`  ${issue.path.join(".")}: ${issue.message}`);
  }
  process.exit(1);
}

const stamp = new Date().toISOString();
const append = async (path: string, text: string) => {
  const file = Bun.file(path);
  await Bun.write(path, ((await file.exists()) ? await file.text() : "") + text);
};

await append(SEARCH_RAW, `\n=== absorbed ${stamp} ===\n${incoming}`);
await append(ATTRIBUTES_LOG, checked.data.map((p) => JSON.stringify({ ...p, at: stamp })).join("\n") + "\n");

// The log is the record; this table is derived from all of it, so absorbing the
// same answer twice changes nothing and a later row corrects an earlier one.
const log = (await Bun.file(ATTRIBUTES_LOG).text()).split("\n").filter(Boolean).map((l) => JSON.parse(l));
const folded: Record<string, Omit<Attributes, "id"> & { at: string }> = {};
let superseded = 0;
for (const { id, ...rest } of log) {
  if (folded[id]) superseded++;
  folded[id] = rest;
}
await Bun.write(ATTRIBUTES, JSON.stringify(folded, null, 2) + "\n");

console.log(`${checked.data.length} in this answer`);
console.log(`log ${log.length} rows -> ${Object.keys(folded).length} people (${superseded} superseded) -> ${ATTRIBUTES}`);
const cursor = /use cursor\s+`?(?<c>[A-Za-z0-9+/=]+)`?/.exec(incoming)?.groups?.c;
console.log(cursor ? `next cursor: ${cursor}` : "no further pages");
