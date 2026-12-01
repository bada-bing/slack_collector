// Read the rows off Slack's Activity feed in the browser — who is asking for
// something and why, never what they wrote.
//
//   bun run fetch-activity [--limit 50]         # -> data/activity/<run>-rows.json
//   bun run fetch-activity --from <html rows>   # read that markup again instead
//
// Everything still on the feed is wanted, whenever it arrived: clearing a
// notification is what takes it off, so what remains is what is still owed.
// The limit bounds how far back a run reads, and a run that reaches it says so,
// so the rest can be collected once the first of them are cleared.
//
// A run also writes the markup it read, beside the rows it read from it, so a
// change to the parsing can be tried against the same feed rather than against
// whatever Slack shows next. `--from` does exactly that: it needs the browser
// as a DOM to put the markup back into, and touches no Slack. A live run reads
// its rows the same way, from the markup it gathered, so the two cannot differ.

import { attach, type Page } from "./cdp.ts";
import { ACTIVITY, GROUPS } from "./paths.ts";
import { check } from "./check.ts";
import { HtmlRows, type Notification, Notifications } from "./domain/activity-notifications.ts";
import { UserGroups } from "./domain/user-group.ts";

const script = await Bun.file(new URL("./page/activity.js", import.meta.url)).text();
const call = (fn: string) => `JSON.stringify(window.__activity.${fn})`;

/** The feed's tab that shows all of it. */
const ALL = "activity-saved-view-tab-all";

/** How many rows a run takes unless told otherwise. */
const LIMIT = 50;

const arg = (flag: string) => {
  const at = process.argv.indexOf(flag);
  if (at === -1) return undefined;
  const value = process.argv[at + 1];
  if (!value) throw new Error(`${flag} wants a value`);
  return value;
};

const htmlPath = arg("--from");
const given = arg("--limit");
const limit = given === undefined ? LIMIT : Number(given);
if (!Number.isInteger(limit) || limit < 1) throw new Error(`--limit wants a whole number of rows, not ${given}`);

/** Scroll the feed from the top, keeping each row's markup by its key, until
 *  there are more rows than the limit or the feed stops drawing new ones. The
 *  list is virtualized — rows scrolled past leave the DOM — so a row is kept
 *  the first time it is drawn, in the order the feed draws them. One row past
 *  the limit is what tells a feed that was cut short from one that ended. */
/** How many rounds, 0.7 s apart, the bottom of the feed is given to draw more
 *  before the feed counts as ended: about six seconds. */
const BOTTOM = 8;

type Swept = { at: string; tab: string | null; empty: boolean; html: string[]; more: boolean; ended: boolean };

async function sweep(page: Page): Promise<Swept> {
  const found = new Map<string, string>();
  let at = "";
  let tab: string | null = null;
  let empty = false;
  let patience = 4;
  let bottom = 0;
  await page.evaluate(call("top()"));
  await new Promise((r) => setTimeout(r, 700));
  for (let round = 0; round < 200 && patience > 0 && found.size <= limit; round++) {
    const drawn = (await page.evaluate(call("html()"))) as {
      at: string;
      tab: string | null;
      empty: boolean;
      rows: { key: string | null; html: string }[];
    };
    at ||= drawn.at;
    tab = drawn.tab;
    empty = drawn.empty;
    const before = found.size;
    for (const row of drawn.rows) {
      // A row with no key is kept under its markup, so it is reported by the
      // parse rather than dropped here.
      const key = row.key ?? row.html;
      if (!found.has(key)) found.set(key, row.html);
    }
    const { end } = (await page.evaluate(call("scroll()"))) as { end: boolean };
    if (found.size > before) {
      patience = 4;
      bottom = 0;
    } else if (end) {
      // At the bottom, Slack loads the next part of the feed only now, and
      // can take seconds to draw it: a feed that stops drawing here has not
      // necessarily ended. So the bottom is given time, and a new row sends
      // the sweep on.
      if (++bottom >= BOTTOM) break;
    } else {
      patience -= 1;
    }
    await new Promise((r) => setTimeout(r, 700));
  }
  await page.evaluate(call("top()"));
  const html = [...found.values()];
  const more = html.length > limit;
  return { at, tab, empty, html: html.slice(0, limit), more, ended: more || bottom >= BOTTOM };
}

let raw: HtmlRows;
if (htmlPath) {
  raw = check(HtmlRows, await Bun.file(htmlPath).json(), htmlPath);
} else {
  const team = Bun.env.SLACK_TEAM;
  if (!team) throw new Error("SLACK_TEAM is not set — see .env in the README");
  const feed = await attach((url) => url.includes(`/client/${team}/activity-inbox`));
  await feed.evaluate(script);
  // In a tab behind another, Slack loads no more of the feed as it scrolls,
  // and the sweep ends early with no warning: 13 of a feed's 18 rows, once.
  // Bringing the tab to the front also brings Chrome in front of whatever is
  // being worked in, so it is done only for a tab that is not shown already.
  const shown = () => feed.evaluate(call("visible()")) as Promise<{ visible: boolean }>;
  if (!(await shown()).visible) await feed.front();
  const { visible } = await shown();
  if (!visible) {
    feed.close();
    throw new Error("the Activity feed's tab is not shown in its window, so Slack would load only part of it — nothing was read");
  }
  const swept = await sweep(feed);
  feed.close();
  // Every tab but All shows only part of the feed, so a run read there would
  // pass for the whole of it, and the cards of what it left out would leave
  // the board.
  if (swept.tab !== ALL) {
    const shown = swept.tab?.replace(/^activity-saved-view-tab-/, "") ?? "unknown";
    throw new Error(`the Activity feed shows its "${shown}" tab, not All, so it holds only part of the feed — nothing was read`);
  }
  // A feed with nothing on it is a run all the same, with no rows: it is what
  // takes the last run's items off the board. Only Slack's "All caught up"
  // says so — no rows without it is a feed that never drew.
  if (!swept.html.length && !swept.empty) throw new Error("no rows in that tab — open Slack's Activity feed in it");
  raw = check(HtmlRows, { at: swept.at, limit, more: swept.more, ended: swept.ended, html: swept.html }, "what the feed gave");
}

// Read in a page of our own: the markup is put back into a blank page and read
// there, which is the same for a live run and a replay.
const page = await attach.open("about:blank", { background: true });
await page.evaluate(script);
const put = (await page.evaluate(call(`restore(${JSON.stringify(raw.html.join("\n"))})`))) as { rows: number };
if (put.rows !== raw.html.length) {
  page.close();
  throw new Error(`${raw.html.length} rows in the markup, ${put.rows} back in the page`);
}
const read = (await page.evaluate(call("read()"))) as { rows: Notification[] };
page.close();

// A run is named after the moment it read, so parsing the same markup again
// rewrites what was made from it — a change to the parsing shows as a diff.
const run = raw.at.replace(/[:.]/g, "-").slice(0, 19);
const local = new Date(raw.at);
const date = `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, "0")}-${String(local.getDate()).padStart(2, "0")}`;
const notifications = check(
  Notifications,
  { date, at: raw.at, limit: raw.limit, more: raw.more, ended: raw.ended, rows: read.rows },
  "what the rows parsed to",
);
await Bun.write(`${ACTIVITY}/${run}-rows.json`, JSON.stringify(notifications, null, 2) + "\n");
if (!htmlPath) {
  await Bun.write(`${ACTIVITY}/${run}-html-rows.json`, JSON.stringify(raw, null, 2) + "\n");
}

// A group is added the first time a row names it and kept after that: the
// table is what every run has seen, so a group mentioned once stays known.
const groups: UserGroups = (await Bun.file(GROUPS).exists())
  ? check(UserGroups, await Bun.file(GROUPS).json(), GROUPS)
  : {};
const added: string[] = [];
for (const row of read.rows) {
  for (const [id, handle] of Object.entries(row.groups ?? {})) {
    if (groups[id]) continue;
    groups[id] = handle;
    added.push(`${handle} (${id})`);
  }
}
if (added.length) {
  const sorted = Object.fromEntries(Object.entries(groups).sort(([a], [b]) => (a < b ? -1 : 1)));
  await Bun.write(GROUPS, JSON.stringify(check(UserGroups, sorted, "the user groups"), null, 2) + "\n");
}

const rows = read.rows;
const caughtUp = rows.length ? "" : " — the feed is all caught up";
console.log(`${rows.length} rows -> ${ACTIVITY}/${run}-rows.json${caughtUp}`);
if (added.length) console.log(`  ${added.length} user groups new to ${GROUPS}: ${added.join(", ")}`);
if (notifications.ended === false) {
  console.log(`  ! the sweep stopped before the end of the feed — notifications may be missing; run it again`);
}
if (notifications.more) {
  console.log(`  ! the feed has more than ${raw.limit} rows — clear some and run again for the rest`);
}
for (const row of rows) {
  const what = row.error ?? `${row.reason ?? `unknown type ${row.type}`}`;
  console.log(`  ${row.stamp}  ${what}  ${row.conversation?.name ?? row.conversation?.id ?? "-"}  ${row.sender?.label ?? "-"}`);
}
const unknown = rows.filter((r) => !r.error && !r.reason);
const senderless = rows.filter((r) => r.sender && !r.sender.id);
const broken = rows.filter((r) => r.error);
if (broken.length) console.log(`  ${broken.length} rows did not parse — the capture is beside the rows`);
if (unknown.length) console.log(`  ${unknown.length} rows carry a type nothing maps: ${[...new Set(unknown.map((r) => r.type))].join(", ")}`);
if (senderless.length) console.log(`  ${senderless.length} rows name no sender id, so the actor can only come from the message itself`);
