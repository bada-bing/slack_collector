// Collect who reacted to a message. A message read tallies its reactions but
// names nobody, so this is the other half — and a call per message, which is
// why it is only made where a card shows the faces.
//
//   <slack_get_reactions result> | bun run add-reactions C0EXAMPLE 1788798074.453009
//
// The result names neither the conversation nor the message, so both are given:
//
//   Reactions on message:
//
//   :suspicious: × 1 — alice (U0EXAMPLE)
//   :heart: × 2 — bob (U0EXAMPL2), carol (U0EXAMPL3)

import { check } from "./check.ts";
import { Reactors } from "./domain/reaction.ts";
import { REACTIONS, REACTIONS_RAW } from "./paths.ts";

const [, , conversation, ts] = process.argv;
if (!conversation || !/^[CDG][A-Z0-9]+$/.test(conversation) || !ts || !/^\d{10}\.\d{6}$/.test(ts)) {
  console.error("usage: <a reactions result> | bun run add-reactions <conversation id> <timestamp>");
  process.exit(2);
}

const incoming = await Bun.stdin.text();
if (!incoming.trim()) {
  console.error("nothing on stdin — pipe a reactions result in");
  process.exit(2);
}

/** `:emoji: × 3 — display (U0EXAMPLE), display (U0EXAMPL2)` */
const LINE = /^:(?<emoji>[^:\s]+):[ \t]*[×x][ \t]*(?<count>\d+)[ \t]*[—-][ \t]*(?<who>.+)$/gm;
const WHO = /(?<display>.+?)[ \t]*\((?<id>[UBW][A-Z0-9]{4,})\)/g;

const reactions = [...incoming.matchAll(LINE)].map((m) => ({
  emoji: m.groups!.emoji!,
  count: Number(m.groups!.count),
  users: [...m.groups!.who!.matchAll(WHO)].map((u) => ({
    id: u.groups!.id!,
    display: u.groups!.display!.replace(/^,[ \t]*/, "").trim(),
  })),
}));

// A message with none is a fact worth storing: it stops the same call being
// asked for again on every run.
if (!reactions.length && !/no reactions/i.test(incoming)) {
  console.error("that result matches neither a reactions list nor 'no reactions', so nothing was written.");
  console.error(incoming.split("\n").slice(0, 4).join("\n"));
  process.exit(1);
}

const stamp = new Date().toISOString();
const file = Bun.file(REACTIONS_RAW);
await Bun.write(
  REACTIONS_RAW,
  ((await file.exists()) ? await file.text() : "") +
    `\n=== collected ${stamp} ${conversation}:${ts} ===\n${incoming}`,
);

const store = Bun.file(REACTIONS);
const known = (await store.exists()) ? check(Reactors, await store.json(), REACTIONS) : {};
known[`${conversation}:${ts}`] = reactions;
const sorted = Object.fromEntries(Object.entries(known).sort(([a], [b]) => (a < b ? -1 : 1)));
await Bun.write(REACTIONS, JSON.stringify(check(Reactors, sorted, "the reactions store"), null, 2) + "\n");

const people = reactions.reduce((n, r) => n + r.users.length, 0);
console.log(`${reactions.length} reactions by ${people} people on ${conversation}:${ts}`);
console.log(`${Object.keys(sorted).length} messages in ${REACTIONS}`);
