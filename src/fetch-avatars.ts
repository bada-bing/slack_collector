// Fetch every workspace member's id, display name and picture, from Slack's
// People directory in the browser — the only place an avatar URL exists.
//
//   bun run fetch-avatars        # -> data/avatars.json
//
//   "U0EXAMPLE": { "display": "alice",
//                  "avatar": "https://ca.slack-edge.com/T0TEAM-U0EXAMPLE-5b0…-192",
//                  "seen": "2026-09-08" }
//
// It reads the page through src/page/directory.js, walks each page of the
// pagination, and puts back the page it started on. Nothing here passes through
// a model. How the directory behaves — and the two URL shapes that are easy to
// reject by accident — is in the README.

import { attach, type Page } from "./cdp.ts";
import { AVATARS } from "./paths.ts";
import { check } from "./check.ts";
import { type Avatar, Avatars } from "./domain/user.ts";

const script = await Bun.file(new URL("./page/directory.js", import.meta.url)).text();
const call = (fn: string) => `JSON.stringify(window.__directory.${fn})`;

/** Walk a page to the bottom until every card has drawn, and leave it there:
 *  the caller reads before scrolling back. Progress buys more rounds, so a page
 *  that stops drawing gives up rather than hanging. */
async function draw(page: Page): Promise<boolean> {
  let lastDrawn = -1;
  let patience = 12;
  for (let round = 0; round < 60; round++) {
    const state = (await page.evaluate(call("draw()"))) as { done: boolean; drawn: number };
    if (state.done) return true;
    patience = state.drawn > lastDrawn ? 12 : patience - 1;
    lastDrawn = state.drawn;
    if (patience <= 0) return false;
    await new Promise((r) => setTimeout(r, 350));
  }
  return false;
}

/** Which workspace to read. In .env, since it names the Slack being read. */
const team = Bun.env.SLACK_TEAM;
if (!team) throw new Error("SLACK_TEAM is not set — see .env in the README");

const page = await attach((url) => url.includes(`/client/${team}`) && !url.includes("activity"));
await page.evaluate(script);

type View = { people: { id: string | null; avatar: string | null; display: string | null }[]; page: string | null };

let probe = (await page.evaluate(call("read()"))) as View;
for (let wait = 0; !probe.people.length && wait < 6; wait++) {
  await new Promise((r) => setTimeout(r, 500));
  probe = (await page.evaluate(call("read()"))) as View;
}
if (!probe.people.length) {
  page.close();
  throw new Error("no member cards in that tab — open Slack's People directory in it");
}

const seen = new Date().toISOString().slice(0, 10);
const people = new Map<string, Avatar>();
const unidentified: string[] = [];
const undrawn: number[] = [];

let pages = 0;
for (; pages < 40; pages++) {
  if (!(await draw(page))) undrawn.push(pages + 1);
  const view = (await page.evaluate(call("read()"))) as View;
  for (const p of view.people) {
    // The id is parsed out of the avatar URL, so neither arrives without the
    // other — and the schema wants that stated rather than assumed.
    if (p.id && p.avatar) people.set(p.id, { display: p.display, avatar: p.avatar, seen });
    else unidentified.push(p.display ?? "?");
  }
  await page.evaluate(call("top()"));
  const turn = (await page.evaluate(call("next()"))) as { turned: boolean };
  if (!turn.turned) break;
  await new Promise((r) => setTimeout(r, 600));
}

await page.evaluate(call(`goTo(${Number(probe.page ?? 1)})`));
page.close();

// A sweep that missed people must not replace one that did not: everybody on a
// page that never drew, or past the last page read, would drop out of the
// index. So an incomplete sweep is written beside the index, to be looked at,
// and the index is left as it was.
const cut = pages === 40;
const incomplete = undrawn.length > 0 || cut;
const out = incomplete ? `${AVATARS}.incomplete` : AVATARS;

const rows = [...people].sort(([a], [b]) => (a < b ? -1 : 1));
const drawn = check(Avatars, Object.fromEntries(rows), "what the directory gave");

// A complete sweep updates the index rather than replacing it. Somebody the
// directory no longer lists keeps the entry they had — a picture update-avatar
// learned, or that of somebody who has left, whose old messages still show up —
// and its date says when the directory last listed them.
const stored = (await Bun.file(AVATARS).exists())
  ? check(Avatars, await Bun.file(AVATARS).json(), AVATARS)
  : {};
const kept = Object.keys(stored).filter((id) => !people.has(id));
const index = incomplete
  ? drawn
  : Object.fromEntries(Object.entries({ ...stored, ...drawn }).sort(([a], [b]) => (a < b ? -1 : 1)));
await Bun.write(out, JSON.stringify(check(Avatars, index, "the index"), null, 2) + "\n");

const initials = rows.map(([, e]) => (e.display ?? "?")[0]!.toUpperCase()).sort();
console.log(`${rows.length} people over ${cut ? pages : pages + 1} pages -> ${out}`);
if (!incomplete && kept.length) {
  console.log(`  ${kept.length} the directory does not list kept as they were: ${kept.slice(0, 5).map((id) => stored[id]!.display ?? id).join(", ")}`);
}
console.log(`  initials ${initials[0]} … ${initials.at(-1)} — with an A to Z sort, that is the coverage check`);
if (unidentified.length) {
  console.log(`  ${unidentified.length} cards yielded no id, so those people can only come from a`);
  console.log(`  profile read: ${unidentified.slice(0, 5).join(", ")}`);
}
if (undrawn.length) console.log(`  page ${undrawn.join(", ")} never drew fully`);
if (cut) console.log(`  stopped at ${pages} pages without reaching the last`);
if (incomplete) {
  console.error(`\nthat sweep missed people, so ${AVATARS} is unchanged — sweep again`);
  process.exit(1);
}
