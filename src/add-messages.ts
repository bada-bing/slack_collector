// Collect the messages a day's notifications point at. Slack's message tools
// answer in prose, so a session makes the call and pipes the answer in; this
// parses it, validates it and folds it into a table.
//
//   <slack_read_channel result> | bun run add-messages C0EXAMPLE [--for <target>]
//   <slack_read_thread result>  | bun run add-messages C0EXAMPLE [--for <target>]
//
// `--for` names what the read was made for, as resolve-notifications prints it.
// An answer holding no messages is then recorded against it as found nothing —
// a deleted message, or one in a conversation no longer readable — so it is not
// asked for again.
//
// The conversation is always given, though a conversation read names its own:
// a thread read names none, and where both are known the two are checked
// against each other, which is what catches one read's result being piped in
// under another's id. Two shapes are accepted and nothing else.
//
// `slack_read_channel`:
//
//   Channel: #example (C0EXAMPLE)
//
//   === Message from alice <alice@example.com> (U0EXAMPLE) at 2026-09-08 15:48:59 CEST ===
//   Message TS: 1788875339.735379
//   the text, over as many lines as it takes
//   Thread: 5 replies (latest: 2026-09-08 16:02:11 CEST)
//
// `slack_read_thread`:
//
//   === THREAD PARENT MESSAGE ===
//   From: alice <alice@example.com> (U0EXAMPLE)
//   Time: 2026-09-03 16:30:46 CEST
//   Message TS: 1788445846.039909
//   the text
//
//   === THREAD REPLIES (4 total) ===
//
//   --- Reply 1 of 4 ---
//   From: bob (U0EXAMPL2)
//   Time: 2026-09-08 16:59:00 CEST
//   Message TS: 1788879540.064779
//   the text

import { z } from "zod";
import { check } from "./check.ts";
import { Conversations } from "./domain/conversation.ts";
import { Message, Messages } from "./domain/message.ts";
import { CONVERSATIONS, MESSAGES, MESSAGES_LOG, MESSAGES_RAW, READS, UNFOUND } from "./paths.ts";

/** Who wrote it: a display name, an address when they have one, the id, and the
 *  workspace a guest belongs to. Slackbot has neither address nor workspace. */
const AUTHOR =
  String.raw`(?<display>.+?)(?:[ \t]+<(?<email>[^>]+)>)?[ \t]+\((?<id>[UBW][A-Z0-9]{4,})(?:,[ \t]*external:[ \t]*(?<external>[^)]+))?\)`;

/** What the answer appends after the text, and what therefore ends it. */
const TRAILER = /^(?:Thread|Files|Reactions|Attachments):[ \t].*$/;

/** What a read reports about a message's reactions: a name and a tally each,
 *  and nothing about who. `Reactions: key (2), +1::skin-tone-4 (1)` */
function reactionsOf(block: string): { emoji: string; count: number }[] {
  const line = /^Reactions:[ \t]*(.+)$/m.exec(block)?.[1];
  if (!line) return [];
  return [...line.matchAll(/([^,(]+?)[ \t]*\((\d+)\)/g)].map((m) => ({
    emoji: m[1]!.trim(),
    count: Number(m[2]),
  }));
}

/** The text of a block: everything after the ts line, minus the lines the
 *  answer adds about the message rather than in it. */
function textOf(block: string): string {
  const lines = block.split("\n");
  const start = lines.findIndex((l) => /^Message TS:/.test(l));
  // Wherever it sits, not only at the end: an attachment is printed after the
  // reactions, so a message carrying one keeps its trailer in the middle.
  const body = lines.slice(start + 1).filter((l) => !TRAILER.test(l.trim()));
  while (body.length && !body.at(-1)!.trim()) body.pop();
  return body.join("\n").trim();
}

/** A conversation read says how long a message's thread is, in a trailer the
 *  text has already been stripped of. A thread read says nothing of the kind:
 *  its own "(N total)" counts the page it returned, not the thread. */
function repliesOf(block: string): number | null {
  const said = /^Thread:[ \t]*(\d+)[ \t]+repl/m.exec(block);
  return said ? Number(said[1]) : null;
}

function one(block: string, header: RegExp, conversation: string, thread: string | null): unknown | null {
  const who = header.exec(block)?.groups;
  const ts = /^Message TS:[ \t]*(\d{10}\.\d{6})[ \t]*$/m.exec(block)?.[1];
  const at = /^(?:Time:[ \t]*(?<a>.+?)|.*[ \t]at[ \t]+(?<b>[\d-]{10}[ \t][\d:]{8}[ \t]\S+))[ \t]*(?:===)?[ \t]*$/m.exec(block)?.groups;
  if (!who || !ts) return null;
  return {
    conversation,
    ts,
    at: (at?.a ?? at?.b ?? "").trim(),
    author: {
      id: who.id,
      display: who.display!.trim(),
      email: who.email ?? null,
      external: who.external?.trim() ?? null,
    },
    text: textOf(block),
    reactions: reactionsOf(block),
    replies: repliesOf(block),
    thread,
  };
}

/** A conversation's result: a header naming it, then one block per message.
 *  Threads are not part of it, so nothing here knows about them. */
function fromChannel(answer: string, conversation: string): unknown[] {
  const head = /^Channel:[ \t]*(?<name>.+?)[ \t]*\((?<id>[CDG][A-Z0-9]+)\)[ \t]*$/m.exec(answer);
  if (!head?.groups) return [];
  if (head.groups.id !== conversation) {
    console.error(`that result is from ${head.groups.id}, not ${conversation} — nothing was written`);
    process.exit(1);
  }
  const header = new RegExp(String.raw`^=== Message from ${AUTHOR}[ \t]+at[ \t]+.*?===`, "m");
  return answer
    .split(/^(?==== Message from )/m)
    .slice(1)
    .map((block) => one(block, header, conversation, null))
    .filter((m): m is object => m !== null);
}

/** A thread's result: the parent, then its replies. Every one of them belongs
 *  to the parent's ts, which is what makes a reply findable at all. */
function fromThread(answer: string, conversation: string): unknown[] {
  if (!answer.includes("=== THREAD PARENT MESSAGE ===")) return [];
  const header = new RegExp(String.raw`^From:[ \t]*${AUTHOR}[ \t]*$`, "m");
  const [parentBlock, ...rest] = answer.split(/^=== THREAD REPLIES.*$/m);
  const root = /^Message TS:[ \t]*(\d{10}\.\d{6})/m.exec(parentBlock ?? "")?.[1];
  if (!root) return [];
  const parent = one(parentBlock!, header, conversation, root);
  const replies = (rest.join("") || "")
    .split(/^--- Reply \d+ of \d+ ---$/m)
    .slice(1)
    .map((block) => one(block, header, conversation, root))
    .filter((m): m is object => m !== null);
  return parent ? [parent, ...replies] : replies;
}

const conversation = process.argv[2];
if (!conversation || !/^[CDG][A-Z0-9]+$/.test(conversation)) {
  console.error("usage: <a read's result> | bun run add-messages <conversation id>");
  process.exit(2);
}

const forAt = process.argv.indexOf("--for");
const target = forAt === -1 ? undefined : process.argv[forAt + 1];
if (forAt !== -1 && !target) {
  console.error("--for wants the target resolve-notifications printed");
  process.exit(2);
}

const incoming = await Bun.stdin.text();
if (!incoming.trim()) {
  console.error("nothing on stdin — pipe a Slack answer in");
  process.exit(2);
}

const raw = fromThread(incoming, conversation).length
  ? fromThread(incoming, conversation)
  : fromChannel(incoming, conversation);

const append = async (path: string, text: string) => {
  const file = Bun.file(path);
  await Bun.write(path, ((await file.exists()) ? await file.text() : "") + text);
};
const stamp = new Date().toISOString();

/** Say that the read was made, whatever it brought back, so resolve does not
 *  ask for it again in the same run. */
async function made() {
  if (!target) return;
  const reads = (await Bun.file(READS).exists()) ? await Bun.file(READS).json() : {};
  reads[target] = stamp;
  await Bun.write(READS, JSON.stringify(reads, null, 2) + "\n");
}

/** Record what every conversation a read's header has named is, from the
 *  whole raw log rather than this answer alone: a conversation read once stays
 *  known, and the latest read wins, so a renamed channel follows. A header
 *  reads `#name` for a channel, and `DM` or `Group DM` for the others. */
async function nameConversations() {
  const log = await Bun.file(MESSAGES_RAW).text();
  const known: Record<string, { kind: string; name?: string }> = {};
  for (const m of log.matchAll(/^Channel:[ \t]*(?<name>.+?)[ \t]*\((?<id>[CDG][A-Z0-9]+)\)[ \t]*$/gm)) {
    const name = m.groups!.name!;
    known[m.groups!.id!] =
      name === "DM" ? { kind: "dm" }
      : name === "Group DM" ? { kind: "group_dm" }
      : { kind: "channel", name: name.replace(/^#/, "") };
  }
  const sorted = Object.fromEntries(Object.entries(known).sort(([a], [b]) => (a < b ? -1 : 1)));
  await Bun.write(CONVERSATIONS, JSON.stringify(check(Conversations, sorted, "the conversations"), null, 2) + "\n");
}

/** A conversation's header with nothing after it, or Slack saying so in words. */
const empty = (answer: string) =>
  /no messages/i.test(answer) ||
  /^Channel:[ \t]*.+?\([CDG][A-Z0-9]+\)[ \t]*$/m.test(answer) && !/^=== Message from /m.test(answer);

if (!raw.length) {
  if (empty(incoming)) {
    await append(MESSAGES_RAW, `\n=== collected ${stamp} ===\n${incoming}`);
    await nameConversations();
    if (!target) {
      console.log("that answer held no messages — nothing collected, and without --for");
      console.log("nothing records that the read was made");
      process.exit(0);
    }
    const unfound = (await Bun.file(UNFOUND).exists()) ? await Bun.file(UNFOUND).json() : {};
    unfound[target] = stamp;
    await Bun.write(UNFOUND, JSON.stringify(unfound, null, 2) + "\n");
    await made();
    console.log(`that answer held no messages — ${target} recorded as found nothing -> ${UNFOUND}`);
    process.exit(0);
  }
  console.error("that answer matches neither shape this reads, so nothing was written.");
  console.error("The header of src/add-messages.ts says what is expected.");
  console.error(incoming.split("\n").slice(0, 6).join("\n"));
  process.exit(1);
}

const messages = check(z.array(Message), raw, "that answer");

await append(MESSAGES_RAW, `\n=== collected ${stamp} ===\n${incoming}`);
await nameConversations();
await append(MESSAGES_LOG, messages.map((m) => JSON.stringify(m)).join("\n") + "\n");

// The log is the record; this table is derived from all of it, so collecting
// the same answer twice changes nothing and a later read corrects an earlier.
// Read the log through the shape rather than as plain JSON: a line written
// before a field existed gains that field's default here, so adding one costs
// no migration.
const log = (await Bun.file(MESSAGES_LOG).text())
  .split("\n")
  .filter(Boolean)
  .map((line, i) => check(Message, JSON.parse(line), `${MESSAGES_LOG} line ${i + 1}`));
const folded: Record<string, Message> = {};
let superseded = 0;
for (const m of log) {
  const key = `${m.conversation}:${m.ts}`;
  if (folded[key]) superseded++;
  // A thread read knows which thread a message belongs to and a channel read
  // does not, so what one learned is not lost when the other runs later.
  folded[key] = {
    ...m,
    thread: m.thread ?? folded[key]?.thread ?? null,
    replies: m.replies ?? folded[key]?.replies ?? null,
    reactions: m.reactions.length ? m.reactions : (folded[key]?.reactions ?? []),
  };
}
const sorted = Object.fromEntries(Object.entries(folded).sort(([a], [b]) => (a < b ? -1 : 1)));
await Bun.write(MESSAGES, JSON.stringify(check(Messages, sorted, "the folded table"), null, 2) + "\n");
await made();

console.log(`${messages.length} messages in this answer`);
console.log(`log ${log.length} rows -> ${Object.keys(folded).length} messages (${superseded} superseded) -> ${MESSAGES}`);
const cursor = /use cursor:?\s+`?(?<c>[A-Za-z0-9+/=]+)`?/.exec(incoming)?.groups?.c;
console.log(cursor ? `next cursor: ${cursor}` : "no further pages");
