// Reading Slack's answers about messages, and folding them into the tables.
//
// add-messages absorbs one answer as it arrives, and rebuild-messages reads
// every saved answer again, so both read an answer the same way: through this.
// An answer is prose, not JSON, and two shapes are accepted and nothing else.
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

import { check } from "./check.ts";
import { Conversations } from "./domain/conversation.ts";
import { Message, Messages } from "./domain/message.ts";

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
    throw new Error(`that result is from ${head.groups.id}, not ${conversation} — nothing was written`);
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

/** The messages in an answer, read as a thread where it is one. */
export function parse(answer: string, conversation: string): unknown[] {
  const thread = fromThread(answer, conversation);
  return thread.length ? thread : fromChannel(answer, conversation);
}

/** A conversation's header with nothing after it, or Slack saying so in words. */
export const empty = (answer: string) =>
  /no messages/i.test(answer) ||
  /^Channel:[ \t]*.+?\([CDG][A-Z0-9]+\)[ \t]*$/m.test(answer) && !/^=== Message from /m.test(answer);

/** The heading an answer is saved under in the raw log: when it was absorbed,
 *  which conversation it was piped in for, and what the read was for. A thread
 *  read names no conversation of its own, so without the heading an answer
 *  could not be read again. */
export function heading(stamp: string, conversation: string, target?: string): string {
  return `=== collected ${stamp} for ${conversation}${target ? ` as ${target}` : ""} ===`;
}

/** Every answer in the raw log, in the order it arrived. An answer saved
 *  before headings named the conversation has none. */
export function answersOf(log: string): { stamp: string; conversation?: string; target?: string; answer: string }[] {
  const HEADING = /^=== collected (\S+?)(?: for ([CDG][A-Z0-9]+)(?: as (\S+))?)? ===$/gm;
  const found = [...log.matchAll(HEADING)];
  return found.map((m, i) => ({
    stamp: m[1]!,
    ...(m[2] ? { conversation: m[2] } : {}),
    ...(m[3] ? { target: m[3] } : {}),
    answer: log.slice(m.index! + m[0].length + 1, found[i + 1]?.index ?? log.length).replace(/\n$/, ""),
  }));
}

/** The table, folded from the log: one entry per message, the latest read
 *  winning — except that what one kind of read learned is not lost when the
 *  other runs later. A thread read knows which thread a message belongs to and
 *  a channel read does not, and a channel read knows how long its thread is. */
export function fold(log: Message[]): { table: Messages; superseded: number } {
  const folded: Record<string, Message> = {};
  let superseded = 0;
  for (const m of log) {
    const key = `${m.conversation}:${m.ts}`;
    if (folded[key]) superseded++;
    folded[key] = {
      ...m,
      thread: m.thread ?? folded[key]?.thread ?? null,
      replies: m.replies ?? folded[key]?.replies ?? null,
      reactions: m.reactions.length ? m.reactions : (folded[key]?.reactions ?? []),
    };
  }
  const table = Object.fromEntries(Object.entries(folded).sort(([a], [b]) => (a < b ? -1 : 1)));
  return { table: check(Messages, table, "the folded table"), superseded };
}

/** What every conversation a read's header has named is, from the whole raw
 *  log rather than one answer: a conversation read once stays known, and the
 *  latest read wins, so a renamed channel follows. A header reads `#name` for a
 *  channel, and `DM` or `Group DM` for the others. */
export function conversationsOf(log: string): Conversations {
  const known: Record<string, { kind: string; name?: string }> = {};
  for (const m of log.matchAll(/^Channel:[ \t]*(?<name>.+?)[ \t]*\((?<id>[CDG][A-Z0-9]+)\)[ \t]*$/gm)) {
    const name = m.groups!.name!;
    known[m.groups!.id!] =
      name === "DM" ? { kind: "dm" }
      : name === "Group DM" ? { kind: "group_dm" }
      : { kind: "channel", name: name.replace(/^#/, "") };
  }
  const sorted = Object.fromEntries(Object.entries(known).sort(([a], [b]) => (a < b ? -1 : 1)));
  return check(Conversations, sorted, "the conversations");
}
