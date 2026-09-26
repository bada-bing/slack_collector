// Read every saved Slack answer again, and write the message tables from them.
//
//   bun run rebuild-messages
//
// data/messages-raw.txt keeps every answer add-messages absorbed, under a
// heading naming the conversation it was for. Reading them again with the
// code as it is now rewrites data/messages.jsonl, and data/messages.json and
// data/conversations.json derived from it — so a fix to how an answer is read
// reaches the messages already collected, and no read has to be made again.
//
// What the answers were read for — data/reads.json, data/unfound.json — is a
// record of reads made rather than of what they said, and is left as it is.

import { z } from "zod";
import { check } from "./check.ts";
import { Message } from "./domain/message.ts";
import { answersOf, conversationsOf, empty, fold, parse } from "./messages.ts";
import { CONVERSATIONS, MESSAGES, MESSAGES_LOG, MESSAGES_RAW } from "./paths.ts";

const raw = await Bun.file(MESSAGES_RAW).text();
const answers = answersOf(raw);

// An answer saved before headings named the conversation cannot be read
// again: a thread read names none of its own.
const unnamed = answers.filter((a) => !a.conversation);
if (unnamed.length) {
  console.error(`${unnamed.length} answers in ${MESSAGES_RAW} name no conversation, so nothing was rewritten:`);
  for (const a of unnamed.slice(0, 5)) console.error(`  collected ${a.stamp}`);
  process.exit(1);
}

const log: Message[] = [];
let none = 0;
for (const a of answers) {
  const parsed = parse(a.answer, a.conversation!);
  if (!parsed.length) {
    if (empty(a.answer)) {
      none++;
      continue;
    }
    throw new Error(`the answer collected ${a.stamp} matches neither shape — nothing was rewritten`);
  }
  log.push(...check(z.array(Message), parsed, `the answer collected ${a.stamp}`));
}

const { table, superseded } = fold(log);
await Bun.write(MESSAGES_LOG, log.map((m) => JSON.stringify(m)).join("\n") + "\n");
await Bun.write(MESSAGES, JSON.stringify(table, null, 2) + "\n");
await Bun.write(CONVERSATIONS, JSON.stringify(conversationsOf(raw), null, 2) + "\n");

console.log(`${answers.length} answers, ${none} with no messages -> ${log.length} rows in ${MESSAGES_LOG}`);
console.log(`  ${Object.keys(table).length} messages (${superseded} superseded) -> ${MESSAGES}`);
