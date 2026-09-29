// One message, as Slack's own tools report it. The collector never reads a
// message off the page: a row in the feed says that something wants attention,
// and the message itself is asked for afterwards.

import { z } from "zod";

import { conversation } from "./conversation.ts";
import { Reaction } from "./reaction.ts";

export const Message = z.object({
  conversation,
  ts: z.string().regex(/^\d{10}\.\d{6}$/, "not a message timestamp"),
  /** The moment as the answer prints it, local and to the second. It is what a
   *  row's stamp can be compared against; the ts is epoch and cannot. */
  at: z.string(),
  author: z.object({
    id: z.string().regex(/^[UBW][A-Z0-9]{4,}$/, "not a Slack user id"),
    display: z.string().min(1),
    email: z.string().nullable(),
    /** The workspace a guest belongs to, as Slack names it. */
    external: z.string().nullable(),
  }),
  text: z.string(),
  /** Empty where the message has none, so nothing needs a guard. Who reacted
   *  is a separate question, and a separate store. */
  reactions: z.array(Reaction).default([]),
  /** The files the message carries — an image, a PDF, a snippet — named as the
   *  answer names them. Nothing of their content is read. Empty where it has
   *  none, and on a line logged before files were read. */
  files: z.array(z.object({ id: z.string(), name: z.string(), type: z.string(), size: z.string() })).default([]),
  /** How many replies the thread has, which only a conversation read reports
   *  and only about the message the thread hangs off. Null everywhere else —
   *  including on a reply, which knows nothing about its siblings. */
  replies: z.number().int().nonnegative().nullable().default(null),
  /** The thread this belongs to, when it was read as one. Reading a channel
   *  says nothing about threads, so it is null there rather than false. */
  thread: z.string().nullable(),
});

/** Every message read so far, keyed `<conversation>:<ts>` — the pair is what
 *  identifies a message, since a ts is only unique within its conversation. */
export const Messages = z.record(z.string(), Message);

export type Message = z.infer<typeof Message>;
export type Messages = z.infer<typeof Messages>;
