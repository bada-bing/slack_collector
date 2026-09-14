// The messages around the one a notification is about.
//
// A thread is the unit: its root is the question and its replies are where it
// got to, so both belong on the card. A message with no thread has only itself
// — reading the conversation around it would be a different question, and one
// nothing asks yet.
//
// Long threads are not carried whole. The newest replies are the ones that say
// where a thread stands, and the count says how much was left behind, so a card
// can send me to Slack for the rest rather than pretend it has it all.

import type { Message, Messages } from "./domain/message.ts";

/** How many replies a card carries. Enough to follow an argument, few enough
 *  that a long thread does not become the page. */
export const HISTORY = 30;

/** The thread a message belongs to, root first, oldest to newest. A message
 *  outside a thread is its own exchange. */
function threadOf(table: Messages, message: Message): Message[] {
  const root = message.thread ?? message.ts;
  return Object.values(table)
    .filter((m) => m.conversation === message.conversation && (m.thread ?? m.ts) === root)
    .sort((a, b) => Number(a.ts) - Number(b.ts));
}

/** How long the thread really is, which only the root was told. Falling back to
 *  what is held says at least as much as is true, never more. */
function lengthOf(messages: Message[]): number {
  const root = messages[0];
  return root?.replies ?? Math.max(messages.length - 1, 0);
}

/** The root, then the newest replies up to the cap — so the question stays on
 *  the card however long the thread ran. */
function carried(messages: Message[]): Message[] {
  const [root, ...replies] = messages;
  if (!root) return [];
  return [root, ...replies.slice(-HISTORY)];
}

/** Whether the exchange is still missing replies a read would bring back. */
export function incomplete(table: Messages, message: Message): boolean {
  const messages = threadOf(table, message);
  const held = Math.max(messages.length - 1, 0);
  return held < Math.min(lengthOf(messages), HISTORY);
}

/** The root, where this message is the reply that answers it. Slack's replies
 *  are flat — a reply names no message — so the only one that can be said to
 *  answer the root is the first, and only where the whole thread is held: with
 *  the oldest replies missing, the first one held is not the first there was. */
function answered(messages: Message[], message: Message, length: number): Message | undefined {
  const [root, ...replies] = messages;
  const whole = replies.length === length;
  return whole && replies[0]?.ts === message.ts ? root : undefined;
}

/** What a card says about the exchange: what it holds, how long the thread
 *  really is, when it last moved, and the message this one answers. */
export function exchangeOf(table: Messages, message: Message) {
  const messages = threadOf(table, message);
  const length = lengthOf(messages);
  return {
    reply_count: length,
    last_activity: messages.at(-1)?.ts ?? message.ts,
    history: carried(messages),
    in_reply_to: answered(messages, message, length),
  };
}
