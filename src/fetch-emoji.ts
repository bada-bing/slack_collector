// Fetch every emoji the workspace uploaded itself, from Slack's Customize page
// in the browser — the only place an image URL exists.
//
//   bun run fetch-emoji        # -> data/emoji.json
//
//   "suspicious": "https://emoji.slack-edge.com/T0TEAM/suspicious/bc70…gif"
//
// Slack gives no glyph for these, so a message keeps the shortcode and a card
// draws the image instead. There is no way to ask for one by name — the page
// ignores a query and offers nothing to type into — so the list is read whole
// and kept, which is why this is a seed and not a lookup.

import { attach, type Page } from "./cdp.ts";
import { check } from "./check.ts";
import { Emoji } from "./domain/emoji.ts";
import { EMOJI } from "./paths.ts";

const script = await Bun.file(new URL("./page/emoji.js", import.meta.url)).text();
const call = (fn: string) => `JSON.stringify(window.__emoji.${fn})`;

/** The workspace's own Slack host, which the Customize page belongs to. */
const host = Bun.env.SLACK_HOST;
if (!host) throw new Error("SLACK_HOST is not set — see .env in the README");

/** Read what is drawn, scroll, and read again until the list stops giving
 *  anything new. Rounds without a new name are what ends it: the scroller
 *  reports a position, but a position at rest is also what a still-loading list
 *  looks like. */
async function sweep(page: Page): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  let patience = 8;
  for (let round = 0; round < 400 && patience > 0; round++) {
    const view = (await page.evaluate(call("read()"))) as { emoji: [string, string][] };
    const before = found.size;
    for (const [name, url] of view.emoji) found.set(name, url);
    patience = found.size > before ? 8 : patience - 1;
    const at = (await page.evaluate(call("scroll()"))) as { end: boolean };
    if (at.end) patience = Math.min(patience, 2);
    await new Promise((r) => setTimeout(r, 400));
  }
  return found;
}

// A page of its own rather than the client's tab: the Customize page is a
// different site, and navigating the client away from the Activity feed would
// cost the very thing every other step reads.
const page = await attach.open(`https://${host}/customize/emoji`);
await new Promise((r) => setTimeout(r, 5000));
await page.evaluate(script);

const found = await sweep(page);
page.close();

if (!found.size) throw new Error(`no emoji drew on https://${host}/customize/emoji — is that page reachable?`);

const rows = [...found].sort(([a], [b]) => (a < b ? -1 : 1));
const table = check(Emoji, Object.fromEntries(rows), "what the Customize page gave");

// A sweep updates the table rather than replacing it. The list ends when a few
// scrolls bring nothing new, which a list still loading looks like too, so a
// sweep can stop early without knowing it; an emoji already stored keeps its
// entry whether this sweep reached it or not.
const stored = (await Bun.file(EMOJI).exists()) ? check(Emoji, await Bun.file(EMOJI).json(), EMOJI) : {};
const kept = Object.keys(stored).filter((name) => !found.has(name));
const merged = Object.fromEntries(Object.entries({ ...stored, ...table }).sort(([a], [b]) => (a < b ? -1 : 1)));
await Bun.write(EMOJI, JSON.stringify(check(Emoji, merged, "the emoji table"), null, 2) + "\n");

console.log(`${rows.length} custom emoji read, ${Object.keys(merged).length} in ${EMOJI}`);
if (kept.length) console.log(`  kept ${kept.length} stored emoji that this sweep did not reach`);
console.log(`  ${rows[0]![0]} … ${rows.at(-1)![0]} — the list is sorted A to Z, so that is the coverage check`);
