// Read today's rows off Slack's Activity feed in the browser — who is asking
// for something and why, never what they wrote.
//
//   bun run fetch-activity                      # -> data/activity/<run>-rows.json
//   bun run fetch-activity --from <html rows>   # read that markup again instead
//
// A run also writes the markup it read, beside the rows it read from it, so a
// change to the parsing can be tried against the same feed rather than against
// whatever Slack shows next. `--from` does exactly that: it needs the browser
// as a DOM to put the markup back into, and touches no Slack.

import { attach, type Page } from "./cdp.ts";
import { ACTIVITY } from "./paths.ts";
import { check } from "./check.ts";
import { HtmlRows, type Notification, Notifications } from "./domain/activity-notifications.ts";

const script = await Bun.file(new URL("./page/activity.js", import.meta.url)).text();
const call = (fn: string) => `JSON.stringify(window.__activity.${fn})`;

/** The feed dates a row by rendering it, and only today's rows carry a time of
 *  day: a clock time, or something relative for the last hour or so. Every
 *  other day reads "Yesterday", a weekday, or a date, and which of those it is
 *  never has to be worked out — it is enough that it is not today. */
const TODAY =
  /^(?:\d{1,2}[:.]\d{2}(?:\s?[ap]\.?m\.?)?|now|just now|\d+\s*(?:s|m|h|secs?|mins?|hrs?|seconds?|minutes?|hours?)\.?)$/i;

const from = process.argv.indexOf("--from") + 1;
const htmlPath = from > 0 ? process.argv[from] : undefined;
if (from > 0 && !htmlPath) throw new Error("--from wants the path of a file of html rows");

let page: Page;
let raw: HtmlRows;

if (htmlPath) {
  raw = check(HtmlRows, await Bun.file(htmlPath).json(), htmlPath);
  page = await attach.open("about:blank");
  await page.evaluate(script);
  const put = (await page.evaluate(
    call(`restore(${JSON.stringify(raw.html.join("\n"))})`),
  )) as { rows: number };
  if (put.rows !== raw.html.length) {
    page.close();
    throw new Error(`${raw.html.length} rows in the file, ${put.rows} back in the page`);
  }
} else {
  const team = Bun.env.SLACK_TEAM;
  if (!team) throw new Error("SLACK_TEAM is not set — see .env in the README");
  page = await attach((url) => url.includes(`/client/${team}/activity-inbox`));
  await page.evaluate(script);
  raw = check(HtmlRows, await page.evaluate(call("html()")), "what the feed gave");
  if (!raw.html.length) {
    page.close();
    throw new Error("no rows in that tab — open Slack's Activity feed in it");
  }
}

const read = (await page.evaluate(call("read()"))) as { rows: Notification[] };
page.close();

// The feed runs newest first, so today ends at the first row not stamped with a
// time of day. Nothing is scrolled: the rows already rendered reach back several
// days, and only today's are wanted.
const older = read.rows.findIndex((r) => !r.stamp || !TODAY.test(r.stamp));
const today = older === -1 ? read.rows : read.rows.slice(0, older);

// A run is named after the moment it read, so parsing the same markup again
// rewrites what was made from it — a change to the parsing shows as a diff.
const run = raw.at.replace(/[:.]/g, "-").slice(0, 19);
const local = new Date(raw.at);
const date = `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, "0")}-${String(local.getDate()).padStart(2, "0")}`;
const notifications = check(Notifications, { date, at: raw.at, rows: today }, "what the rows parsed to");
await Bun.write(`${ACTIVITY}/${run}-rows.json`, JSON.stringify(notifications, null, 2) + "\n");
if (!htmlPath) {
  await Bun.write(`${ACTIVITY}/${run}-html-rows.json`, JSON.stringify(raw, null, 2) + "\n");
}

console.log(`${today.length} rows from today, of ${read.rows.length} rendered -> ${ACTIVITY}/${run}-rows.json`);
// Which stamp ended the day, so a form of stamp nothing here knows cannot
// quietly cut the day short — a row stamped "54 mins" once emptied it.
if (older === -1) {
  console.log("  every rendered row is today's, so there may be more the feed has not drawn");
} else {
  console.log(`  stopped at a row stamped "${read.rows[older]!.stamp}", which is not a time of day`);
}
for (const row of today) {
  const what = row.error ?? `${row.reason ?? `unknown type ${row.type}`}`;
  console.log(`  ${row.stamp}  ${what}  ${row.conversation?.name ?? row.conversation?.id ?? "-"}  ${row.sender?.label ?? "-"}`);
}
const unknown = today.filter((r) => !r.error && !r.reason);
const senderless = today.filter((r) => r.sender && !r.sender.id);
const broken = today.filter((r) => r.error);
if (broken.length) console.log(`  ${broken.length} rows did not parse — the capture is beside the rows`);
if (unknown.length) console.log(`  ${unknown.length} rows carry a type nothing maps: ${[...new Set(unknown.map((r) => r.type))].join(", ")}`);
if (senderless.length) console.log(`  ${senderless.length} rows name no sender id, so the actor can only come from the message itself`);
