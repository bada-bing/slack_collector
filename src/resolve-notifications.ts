// Join a day's notifications to the messages they point at.
//
//   bun run resolve-notifications [data/activity/<run>-rows.json]
//
// It holds no state and calls nothing: it reads a day's rows and the message
// table fresh, writes the join, and reports each gap beside the read that would
// close it. A session makes those reads, pipes them into add-messages, and runs
// this again — the same loop as build-users, and for the same reason.

import { check } from "./check.ts";
import { HISTORY, incomplete } from "./exchange.ts";
import { ResolvedNotifications, type Resolved } from "./domain/activity-notifications.ts";
import { type Message, Messages } from "./domain/message.ts";
import { Reactors } from "./domain/reaction.ts";
import { ACTIVITY, MESSAGES, READS, REACTIONS, UNFOUND } from "./paths.ts";
import { permalink } from "./permalink.ts";
import { covers, momentOf } from "./stamp.ts";

const given = process.argv[2];
const path =
  given ??
  [...new Bun.Glob("*-rows.json").scanSync(ACTIVITY)].sort().at(-1)?.replace(/^/, `${ACTIVITY}/`);
if (!path) throw new Error(`no notifications in ${ACTIVITY} — run fetch-activity first`);

const day = await Bun.file(path).json();
const table = (await Bun.file(MESSAGES).exists())
  ? check(Messages, await Bun.file(MESSAGES).json(), MESSAGES)
  : {};
const messages = Object.values(table);
/** What a read came back empty for, by the target it was printed with. */
const unfound: Record<string, string> = (await Bun.file(UNFOUND).exists())
  ? await Bun.file(UNFOUND).json()
  : {};
/** When each read was last made, by the same target. */
const reads: Record<string, string> = (await Bun.file(READS).exists())
  ? await Bun.file(READS).json()
  : {};
/** Whether a read was made after the feed was, which is as fresh as this run
 *  can have it: asking again would bring back the same answer. */
const readSince = (target: string) => (reads[target] ?? "") >= day.at;
const reactors = (await Bun.file(REACTIONS).exists())
  ? check(Reactors, await Bun.file(REACTIONS).json(), REACTIONS)
  : {};

/** What a row needs read. A row that names a thread is read as one, whatever
 *  else it names: a reply lives nowhere else, so a read of the conversation
 *  around its timestamp comes back empty. A row that names a message with no
 *  thread is read on its own, which is a mention, a reaction or a reminder on
 *  a top-level message. A row that names neither — a DM, a channel with unread
 *  traffic, an app's bundle — leaves only the conversation to read. */
type Need =
  | { read: "thread"; conversation: string; root: string }
  | { read: "message"; conversation: string; ts: string }
  | { read: "conversation"; conversation: string };

/** What a read is made for, which is also how an empty answer is recorded. */
const targetOf = (n: Need) =>
  n.read === "thread" ? `${n.conversation}:${n.root}` : n.read === "message" ? `${n.conversation}:${n.ts}` : n.conversation;

const needs: Need[] = [];
const wants = (row: any, conversation: string): Need =>
  row.thread_ts
    ? { read: "thread", conversation, root: row.thread_ts }
    : row.ts
      ? { read: "message", conversation, ts: row.ts }
      : { read: "conversation", conversation };

/** A message as the Activity feed previews it, cut down to what two texts can
 *  be compared on: the feed draws a mention by its name and a link by its
 *  label, shows no emoji, and names a file that has no text. Only letters and
 *  digits are kept, lower-cased, since the feed's rendering differs from the
 *  stored text in everything else. */
const readable = (text: string) =>
  text
    .replace(/<[@#!](?:subteam\^)?[A-Z0-9]+\|@?([^>]*)>/g, "$1")
    .replace(/<!(here|channel|everyone)>/g, "$1")
    .replace(/<([^>|]+)\|([^>]*)>/g, "$2")
    .replace(/:[a-z0-9_+'-]+(?:::skin-tone-\d)?:/g, "")
    .replace(/&lt;|&gt;|&amp;/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");

/** Whether a message is the one the feed's preview shows. The preview is cut
 *  short, so the message has to start with it. */
const previewed = (m: Message, preview: string | undefined) => {
  const shown = readable((preview ?? "").replace(/…$/, "")).slice(0, 60);
  if (shown.length < 3) return false;
  const text = readable([m.text, ...m.files.map((f) => f.name)].join(" "));
  return text.startsWith(shown) || text.slice(0, 60) === shown.slice(0, text.length);
};

/** The clock time a message was written, as the feed would stamp it. */
const minuteOf = (m: Message) => m.at.slice(11, 16);
const dayOf = (m: Message) => m.at.slice(0, 10);

/** A row with the message it turned out to be about, and where that lives. */
const carrying = (row: any, message: Message): Resolved => ({
  ...row,
  message,
  ref: permalink(message),
});

const rows: Resolved[] = day.rows.map((row: any): Resolved => {
  const conversation = row.conversation?.id;
  if (row.error) return { ...row, message: null, ref: null, why: "the row itself did not parse" };
  // A reminder is set by me rather than wanted of me, so it is not collected.
  // Asking for no read is the point: a reminded reply is out of a channel
  // read's reach, and the row would otherwise be asked for on every pass.
  if (row.reason === "reminder") return { ...row, message: null, ref: null, why: "a reminder, which is not collected" };
  // A type nothing maps has no reason for the triage app to show, so the build
  // leaves it out, and reading its message would be for nothing.
  if (!row.reason) return { ...row, message: null, ref: null, why: `a type the collector does not know, ${row.type}` };
  if (!conversation) return { ...row, message: null, ref: null, why: "the row names no conversation" };

  const need = (): Resolved => {
    const want = wants(row, conversation);
    if (unfound[targetOf(want)]) {
      return { ...row, message: null, ref: null, why: `Slack returned nothing for its ${want.read}` };
    }
    if (readSince(targetOf(want))) {
      return { ...row, message: null, ref: null, why: `its ${want.read} was read and holds nothing for it` };
    }
    needs.push(want);
    return { ...row, message: null, ref: null, why: `its ${want.read} has not been read` };
  };

  // A row that names its message needs no matching at all, and no stamp: it is
  // either in the table or it has to be read. That holds when the row names a
  // thread as well — a mention inside a thread names the reply it is about,
  // which can be any of them, and the thread is only how that reply is reached.
  if (row.ts) {
    const known = table[`${conversation}:${row.ts}`];
    return known ? carrying(row, known) : need();
  }

  // What is held can predate the row: a thread or a conversation read on an
  // earlier run knows nothing of what put the row back on the feed. So the
  // newest message held counts only where it is as new as the row's stamp, or
  // where it was read after the feed was and nothing newer can be had.
  const current = (m: Message, target: string) => covers(m, row.stamp, day) || readSince(target);

  // A thread row names no message, but the feed previews the reply that put
  // the row there, as the second of its previews: that reply is the one the
  // card leads with, whoever wrote it and whatever came after it. Only where no
  // stored reply matches the preview is the thread's latest taken — which is
  // why the feed stamps the row with that reply's time.
  if (row.thread_ts) {
    const replies = messages
      .filter((m) => m.conversation === conversation && m.thread === row.thread_ts)
      .sort((a, b) => Number(a.ts) - Number(b.ts));
    const shown = replies.filter((m) => previewed(m, row.preview?.[1])).at(-1);
    if (shown) return carrying(row, shown);
    const latest = replies.at(-1);
    if (latest && current(latest, `${conversation}:${row.thread_ts}`)) return carrying(row, latest);
  } else {
    // A row naming no message at all — a DM, an app's DM, a channel post —
    // leads with the conversation's newest message. A clock stamp names the
    // minute of it, which picks it out of what is held; otherwise the newest
    // message held is taken, once it is known to be current.
    // A thread's root sits in the conversation too; its replies do not.
    const own = messages
      .filter((m) => m.conversation === conversation && (!m.thread || m.thread === m.ts))
      .sort((a, b) => Number(a.ts) - Number(b.ts));
    const moment = momentOf(row.stamp, day);
    if (moment && "minute" in moment && moment.minute) {
      const candidates = own.filter((m) => dayOf(m) === moment.day && minuteOf(m) === moment.minute);
      if (candidates.length === 1) return carrying(row, candidates[0]!);
      if (candidates.length > 1) {
        return { ...row, message: null, ref: null, why: `${candidates.length} messages at ${row.stamp}` };
      }
    }
    const newest = own.at(-1);
    if (newest && current(newest, conversation)) return carrying(row, newest);
  }

  return need();
});

// A thread read brings its own root message back too, so a row wanting that
// message on its own is already served. The two are different reads of
// different things, which is why comparing the calls would not notice: what
// they have in common is the message they cover.
const threads = new Set(
  needs.filter((n) => n.read === "thread").map((n) => `${n.conversation}:${n.root}`),
);
/** The window a read of one message asks for: a microsecond either side of it,
 *  since both ends are exclusive. That is narrow enough to hold nothing else,
 *  and it carries the message's own ts, which is how the collector knows what
 *  the answer was for when it arrives. Asking for the newest hundred instead
 *  would never reach a message from weeks back. */
const bracket = (ts: string) => {
  const [s, us] = ts.split(".");
  const micro = BigInt(s!) * 1000000n + BigInt(us!);
  const at = (m: bigint) => `${m / 1000000n}.${String(m % 1000000n).padStart(6, "0")}`;
  return `oldest="${at(micro - 1n)}", latest="${at(micro + 1n)}"`;
};

const calls = new Set<string>();
let covered = 0;
for (const need of needs) {

  if (need.read === "thread") {
    calls.add(
      `slack_read_thread(channel_id="${need.conversation}", message_ts="${need.root}")`,
    );
  } else if (need.read === "conversation") {
    // The newest message is the one such a row leads with, so one is enough.
    calls.add(
      `slack_read_channel(channel_id="${need.conversation}", limit=1)`,
    );
  } else if (threads.has(`${need.conversation}:${need.ts}`)) {
    covered++;
  } else {
    calls.add(
      `slack_read_channel(channel_id="${need.conversation}", ${bracket(need.ts)})`,
    );
  }
}

// A card shows the thread around the message, so a thread the table holds only
// part of wants a read of its own — which is the same read whichever of its
// messages the row was about, since a thread is named by its root.
for (const row of rows) {
  if (!row.message || !incomplete(table, row.message)) continue;
  const root = row.message.thread ?? row.message.ts;
  calls.add(
    `slack_read_thread(channel_id="${row.message.conversation}", message_ts="${root}", limit=${HISTORY})`,
  );
}

// A reaction row is the one kind whose card draws the reactors' faces, and the
// row names only the first of them. Every other message needs its reactions
// tallied, which a message read already gives, and nobody named.
const faces = new Set<string>();
for (const row of rows) {
  const key = `${row.conversation?.id}:${row.ts}`;
  if (row.reason === "reaction" && row.ts && !reactors[key]) {
    calls.add(
      `slack_get_reactions(channel_id="${row.conversation!.id}", message_ts="${row.ts}")`,
    );
    faces.add(key);
  }
}

const out = path.replace(/-rows\.json$/, "-notifications.json");
const resolution = check(
  ResolvedNotifications,
  { date: day.date, at: day.at, limit: day.limit, more: day.more, ended: day.ended, rows },
  "the joined notifications",
);
await Bun.write(out, JSON.stringify(resolution, null, 2) + "\n");

const found = rows.filter((r) => r.message);
console.log(`${found.length} of ${rows.length} notifications carry their message -> ${out}`);
if (faces.size) {
  const rows = faces.size === 1 ? "row" : "rows";
  console.log(`  ${faces.size} reaction ${rows} do not yet name who reacted`);
}
for (const row of rows) {
  const what = row.message
    ? `${row.message.author.display}: ${row.message.text.replace(/\s+/g, " ").slice(0, 48)}`
    : `— ${row.why ?? "unresolved"}`;
  console.log(`  ${row.stamp}  ${(row.reason ?? "?").padEnd(20)} ${what}`);
}
if (calls.size) {
  const reads = calls.size === 1 ? "read" : "reads";
  console.log(`\n${calls.size} ${reads} would close the gaps:`);
  for (const call of calls) console.log(`  ${call}`);
  if (covered) {
    const rows = covered === 1 ? "row" : "rows";
    console.log(`  (${covered} more ${rows} want a message one of those reads brings back)`);
  }
}
