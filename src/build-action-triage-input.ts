// Turn a day's resolved notifications into the run the action item triage app
// reads.
//
//   bun run build-action-triage-input [data/activity/<run>-notifications.json]
//
// Everything the app needs that Slack does not report — who I am, which user
// groups I belong to, what can be done about an item — is settled here, since
// the collector is the only end that knows the workspace. The result is checked
// against the app's own contract before it is written, so both ends agree by
// running the same validator rather than by staying in step.

import { mkdirSync, renameSync } from "node:fs";
import { check } from "./check.ts";
import { aliasesOf, glyph, substitute } from "./emoji.ts";
import { exchangeOf } from "./exchange.ts";
import { ResolvedNotifications, type Resolved } from "./domain/activity-notifications.ts";
import { Conversations } from "./domain/conversation.ts";
import { Emoji } from "./domain/emoji.ts";
import { Reactors } from "./domain/reaction.ts";
import { UserGroups } from "./domain/user-group.ts";
import { Users } from "./domain/user.ts";
import { Messages, type Message } from "./domain/message.ts";
import { ACTIVITY, CONVERSATIONS, EMOJI, GROUPS, MESSAGES, REACTIONS, UNLISTED, USERS } from "./paths.ts";

/** The app's contract, which owns the shape and the validator. Absolute, since
 *  it lives in another repository. */
const CONTRACT = Bun.env.TRIAGE_CONTRACT;
if (!CONTRACT) throw new Error("TRIAGE_CONTRACT is not set — see .env in the README");

/** Where the triage app's input goes: every run into a folder of its own,
 *  kept, and the newest also as the one file the app reads. Both live outside
 *  this repository, beside whatever else the app is given. */
const CURRENT = Bun.env.TRIAGE_CURRENT;
const RUNS = Bun.env.TRIAGE_RUNS;
if (!CURRENT || !RUNS) throw new Error("TRIAGE_CURRENT and TRIAGE_RUNS must be set — see .env in the README");

const me = Bun.env.SLACK_ME;
if (!me) throw new Error("SLACK_ME is not set — see .env in the README");
const myGroups = (Bun.env.SLACK_MY_USER_GROUPS ?? "").split(",").filter(Boolean);

/** What can be done about anything the feed put in front of me. The app carries
 *  out both, and neither needs anything the card cannot supply. */
const PROPOSALS = [
  { name: "dismiss", args: {}, resolves: true },
  { name: "create-errand", args: {}, resolves: true },
];

/** What could not be resolved, said once however often it was met. */
const warnings = new Set<string>();

const given = process.argv[2];
const path =
  given ??
  [...new Bun.Glob("*-notifications.json").scanSync(ACTIVITY)]
    .sort()
    .at(-1)
    ?.replace(/^/, `${ACTIVITY}/`);
if (!path) throw new Error(`no notifications in ${ACTIVITY} — run resolve-notifications first`);

const day = check(ResolvedNotifications, await Bun.file(path).json(), path);

// Named for the run it was built from, and kept: yesterday's run is still
// worth serving again, or testing with.
const runName = path.split("/").pop()!.replace(/-notifications\.json$/, "");
mkdirSync(RUNS, { recursive: true });
const TRIAGE_INPUT = `${RUNS}/${runName}.json`;

async function table<T>(file: string, schema: Parameters<typeof check<T>>[0]): Promise<T> {
  return (await Bun.file(file).exists()) ? check(schema, await Bun.file(file).json(), file) : ({} as T);
}
const listed = await table(USERS, Users);
const unlisted = await table(UNLISTED, Users);
const reactors = await table(REACTIONS, Reactors);
const emoji = await table(EMOJI, Emoji);
/** The workspace's names for standard emoji, which are glyphs like any other. */
const aliases = aliasesOf(emoji);
const groups = await table(GROUPS, UserGroups);
const messages = await table(MESSAGES, Messages);
const conversations = await table(CONVERSATIONS, Conversations);

/** Which of the workspace's own emoji this run actually uses. The map belongs
 *  to the run, so it carries those and not the workspace's several hundred. */
const used = new Set<string>();

/** A shortcode with no glyph is the workspace's own, so it stays a shortcode
 *  and the image is looked up beside it. One with no image either is reported:
 *  the card can draw neither, and nothing else would say so. */
function unknown(name: string) {
  const own = name.split("::")[0]!;
  if (emoji[own]) used.add(own);
  else warnings.add(`no glyph and no image for :${own}: — left as a shortcode`);
  return `:${name}:`;
}

/** Anyone the run names, in the shape the app draws them in. An app and
 *  Slackbot are users Slack does not list among people, which is the same thing
 *  the index means by unlisted. */
function person(id: string, display?: string | null, avatar?: string | null) {
  const known = listed[id] ?? unlisted[id];
  const name = known?.display ?? display ?? id;
  const picture = known?.avatar ?? avatar ?? null;
  if (!picture) warnings.add(`no avatar for ${id} — emitted null`);
  return { id, display: name, avatar: picture, is_bot: id in unlisted || id.startsWith("B") };
}

/** A message's reactions, each with whoever left it where that has been read.
 *  A message read gives the emoji and the count; who reacted is a call of its
 *  own, so the list is empty rather than absent until it has been made. */
function reactionsOf(key: string, message: Resolved["message"]) {
  const named = reactors[key] ?? [];
  return (message?.reactions ?? []).map((r) => ({
    ...r,
    emoji: glyph(r.emoji, aliases) ?? unknown(r.emoji),
    users: (named.find((n) => n.emoji === r.emoji)?.users ?? []).map((u) => person(u.id, u.display)),
  }));
}

/** Who a DM or a group DM is with, which is how Slack names one: the authors
 *  of its messages that are not mine, or else the row's sender. Null where it
 *  holds only my own messages and the row names nobody else. */
function members(id: string, row: Resolved): string | null {
  const others = new Map<string, string | null>();
  for (const m of Object.values(messages)) {
    if (m.conversation === id && m.author.id !== me) others.set(m.author.id, m.author.display);
  }
  if (!others.size && row.sender?.id && row.sender.id !== me) others.set(row.sender.id, row.sender.label);
  const names = [...others].map(([uid, display]) => (listed[uid] ?? unlisted[uid])?.display ?? display ?? uid);
  return names.length ? names.join(", ") : null;
}

/** Where a notification happened, and what that is. The feed says what it
 *  draws a conversation as, and a read's header says it too; the id says it
 *  only for a DM, since a group DM's id can begin with `C` as a channel's
 *  does. What neither says is reported rather than guessed at. */
function conversationOf(row: Resolved) {
  const id = row.conversation!.id!;
  const known = conversations[id];
  const kind = row.conversation!.kind ?? known?.kind ?? (id.startsWith("D") ? "dm" : null);
  if (!kind) warnings.add(`${id} could be a channel or a group dm — emitted as a channel`);
  const name = row.conversation!.name ?? known?.name ?? (kind === "dm" || kind === "group_dm" ? members(id, row) : null);
  if (!name) warnings.add(`no name for ${id} — emitted its id`);
  return {
    id,
    name: name ?? id,
    kind: kind ?? ("channel" as const),
    is_private: row.conversation!.private ?? null,
  };
}

/** One notification as a reason the item is here. The actor is the row's
 *  sender: usually the author, but a reactor on a reaction row, and nobody at
 *  all on a reminder. */
function reasonOf(row: Resolved) {
  const sender = row.sender?.id
    ? { actor: person(row.sender.id, row.sender.label, row.sender.avatar) }
    : {};
  return {
    reason: row.reason!,
    ts: row.ts ?? row.message!.ts,
    raw: row.raw!,
    ...sender,
  };
}

/** One message in the shape the app draws it, whether it is the one the
 *  notification is about or one of those around it. */
/** A user group mention reaches a message as the id alone, where a user
 *  mention carries its name, so the group's handle is filled in from the
 *  groups the Activity feed has named. One the feed never named is left as it
 *  is, and reported. */
function labelled(text: string): string {
  return text.replace(/<!subteam\^(S[A-Z0-9]+)(\|[^>]*)?>/g, (whole, id: string, label?: string) => {
    if (label) return whole;
    const handle = groups[id];
    if (!handle) {
      warnings.add(`no label for user group ${id} — left as its id`);
      return whole;
    }
    return `<!subteam^${id}|${handle}>`;
  });
}

/** An app such as Jira mentions somebody with a link of its own,
 *  `<slack://user?team=T0…&amp;id=U0…|@Romano>`, which is Slack's user mention
 *  under another name, so it is written as one: `<@U0…|Romano>`. */
function mentioned(text: string): string {
  return text.replace(/<slack:\/\/user\?[^|>]*?\bid=([UW][A-Z0-9]+)[^|>]*\|@?([^>]*)>/g, "<@$1|$2>");
}

function asMessage(m: Message) {
  return {
    ts: m.ts,
    text: mentioned(labelled(substitute(m.text, unknown, aliases))),
    author: person(m.author.id, m.author.display),
    reactions: reactionsOf(`${m.conversation}:${m.ts}`, m),
    files: m.files,
  };
}

/** Several notifications about the same message are one item, the leading one
 *  first — which is the feed's own order, newest first. What surrounds the
 *  message is not collected yet, so the exchange is left empty. */
/** A message with the thread it sits in. */
function aroundOf(lead: Resolved) {
  const around = exchangeOf(messages, lead.message!);
  return {
    message: asMessage(lead.message!),
    exchange: {
      reply_count: around.reply_count,
      last_activity: around.last_activity,
      history: around.history.map(asMessage),
      ...(around.in_reply_to ? { in_reply_to: asMessage(around.in_reply_to) } : {}),
    },
  };
}

/** An invitation as the event it is. The message at its ts is my own "has
 *  joined the channel", which nobody wrote, so the card would otherwise show me
 *  inviting myself: it states the invitation instead and attributes it to
 *  whoever invited, as Slack's own row does, and Slackbot where the row names
 *  nobody. There is no exchange to place it in. */
function invitationOf(lead: Resolved, conversation: ReturnType<typeof conversationOf>) {
  const channel = `<#${conversation.id}|${conversation.name}>`;
  const inviter = lead.sender?.id ? person(lead.sender.id, lead.sender.label, lead.sender.avatar) : null;
  const message = {
    ts: lead.message!.ts,
    text: inviter ? `<@${inviter.id}|${inviter.display}> invited you to ${channel}` : `You were added to ${channel}`,
    author: inviter ?? person("USLACKBOT", "Slackbot"),
    reactions: [],
    files: [],
  };
  return { message, exchange: { reply_count: 0, last_activity: lead.message!.ts, history: [] } };
}

function itemOf(rows: Resolved[]) {
  const lead = rows[0]!;
  const conversation = conversationOf(lead);
  const { message, exchange } =
    lead.reason === "channel.invitation" ? invitationOf(lead, conversation) : aroundOf(lead);
  return {
    id: `${lead.message!.conversation}:${lead.message!.ts}`,
    content: { message },
    context: {
      location: {
        conversation,
        thread: lead.message!.thread === lead.message!.ts ? null : lead.message!.thread,
      },
      reasons: rows.map(reasonOf),
      exchange,
    },
    meta: { ref: lead.ref! },
    proposals: PROPOSALS,
  };
}

// The feed held more than the run would take, so what is on the board is not
// all that is owed. Clearing some and running again brings in the rest.
if (day.more) warnings.add(`the feed has more than ${day.limit} rows — cut short at the limit`);
if (day.ended === false) warnings.add("the sweep stopped before the end of the feed — notifications may be missing");

// Reminders are not collected, so they are counted rather than listed one by
// one: what matters is that none of the feed's rows went unaccounted for.
const reminders = day.rows.filter((row) => row.reason === "reminder").length;
if (reminders) warnings.add(`${reminders} reminder${reminders === 1 ? "" : "s"} skipped — reminders are not collected`);

/** How a warning names a row: by its key, or, for a row with no key at all,
 *  by where the feed drew it. */
const nameOf = (row: Resolved) => row.raw ?? `row ${row.index + 1} of the feed, stamped ${row.stamp ?? "nothing"}`;

// A row is left out rather than failing the run: a type nothing maps has no
// reason the triage app could show, and a row without its message is no item.
const carried = day.rows.filter((row) => {
  if (row.reason === "reminder") return false;
  if (!row.error && !row.reason) {
    warnings.add(`${nameOf(row)}: a type the collector does not know, ${row.type} — left out`);
    return false;
  }
  if (!row.message || !row.ref) {
    warnings.add(`${nameOf(row)}: ${row.why ?? "no message"} — left out`);
    return false;
  }
  return true;
});

const grouped = new Map<string, Resolved[]>();
for (const row of carried) {
  const key = `${row.message!.conversation}:${row.message!.ts}`;
  grouped.set(key, [...(grouped.get(key) ?? []), row]);
}

// The items first: building one is what raises most of the warnings, so a run
// assembled around them in one breath would carry none of them.
const items = [...grouped.values()].map(itemOf);

const run = {
  collector: "slack",
  surface: "activity",
  collected_at: day.at,
  my_user_groups: myGroups,
  me: person(me),
  warnings: [...warnings],
  custom_emoji_map: Object.fromEntries([...used].sort().map((n) => [n, emoji[n]!])),
  items,
};

// The app validates every run it is given, so running its own check here
// refuses a run where it was built rather than where it is served. It is
// written aside and checked first: a build that fails leaves the last good run
// in place, and the one that failed beside it to be looked at.
const aside = `${TRIAGE_INPUT}.checking`;
await Bun.write(aside, JSON.stringify(run, null, 2) + "\n");
const validated = Bun.spawnSync(["bun", `${CONTRACT}/validate.ts`, aside], {
  stdout: "inherit",
  stderr: "inherit",
});

console.log(`${day.rows.length} notifications -> ${run.items.length} items`);
for (const [key, rows] of grouped) {
  console.log(`  ${key}  ${rows.map((r) => r.reason).join(", ")}`);
}
for (const warning of warnings) console.log(`  ! ${warning}`);

if (validated.exitCode !== 0) {
  console.error(`\nthat run does not match the contract — ${TRIAGE_INPUT} is unchanged`);
  console.error(`the run that failed is at ${aside}`);
  process.exit(validated.exitCode ?? 1);
}

await Bun.write(TRIAGE_INPUT, Bun.file(aside));
await Bun.file(aside).delete();
console.log(`-> ${TRIAGE_INPUT}`);

// The app reads one file, and it is the newest run: building an older run
// again leaves it alone. It is replaced whole, so the app never reads half of
// one run and half of another.
const newest = [...new Bun.Glob("*.json").scanSync(RUNS)].sort().at(-1);
if (newest === `${runName}.json`) {
  await Bun.write(`${CURRENT}.writing`, Bun.file(TRIAGE_INPUT));
  renameSync(`${CURRENT}.writing`, CURRENT);
  console.log(`-> ${CURRENT}`);
} else {
  console.log(`  ${CURRENT} left as it is: a newer run is there`);
}
