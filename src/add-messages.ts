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
// under another's id. Two shapes are accepted and nothing else; src/messages.ts
// shows them.

import { z } from "zod";
import { check } from "./check.ts";
import { Message } from "./domain/message.ts";
import { conversationsOf, empty, fold, heading, parse } from "./messages.ts";
import { CONVERSATIONS, MESSAGES, MESSAGES_LOG, MESSAGES_RAW, READS, UNFOUND } from "./paths.ts";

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

let raw: unknown[];
try {
  raw = parse(incoming, conversation);
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}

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

/** Every conversation a read's header has named, from the whole raw log. */
async function nameConversations() {
  const log = await Bun.file(MESSAGES_RAW).text();
  await Bun.write(CONVERSATIONS, JSON.stringify(conversationsOf(log), null, 2) + "\n");
}

/** Save the answer in the raw log, under a heading that says what it is for. */
const save = () => append(MESSAGES_RAW, `\n${heading(stamp, conversation, target)}\n${incoming}`);

if (!raw.length) {
  if (empty(incoming)) {
    await save();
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

await save();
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
const { table, superseded } = fold(log);
await Bun.write(MESSAGES, JSON.stringify(table, null, 2) + "\n");
await made();

console.log(`${messages.length} messages in this answer`);
console.log(`log ${log.length} rows -> ${Object.keys(table).length} messages (${superseded} superseded) -> ${MESSAGES}`);
const cursor = /use cursor:?\s+`?(?<c>[A-Za-z0-9+/=]+)`?/.exec(incoming)?.groups?.c;
console.log(cursor ? `next cursor: ${cursor}` : "no further pages");
