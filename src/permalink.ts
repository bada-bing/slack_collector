// Where a message lives in Slack, as a link that opens it.
//
// Slack addresses a message by its conversation and its timestamp, the dot
// dropped and a `p` in front. A reply carries its thread as well, or the link
// opens the conversation at the wrong place.

import type { Message } from "./domain/message.ts";

/** The workspace's own Slack host. In .env, since it names the Slack being
 *  read, and a link to another workspace's message would not open. */
const host = Bun.env.SLACK_HOST;
if (!host) throw new Error("SLACK_HOST is not set — see .env in the README");

export function permalink(message: Message): string {
  const at = `https://${host}/archives/${message.conversation}/p${message.ts.replace(".", "")}`;
  // The root of a thread needs no thread of its own: the link already opens it.
  return message.thread && message.thread !== message.ts
    ? `${at}?thread_ts=${message.thread}&cid=${message.conversation}`
    : at;
}
