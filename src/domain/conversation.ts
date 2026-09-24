// A channel, a group or a DM — what a notification happens in and what a
// message belongs to, so neither owns it.

import { z } from "zod";

export const conversation = z.string().regex(/^[CDG][A-Z0-9]+$/, "not a conversation id");

/** What a conversation is. The id does not say: a group DM's id can begin
 *  with `C` as a channel's does, and a `G` can be a private channel. */
export const Kind = z.enum(["channel", "dm", "group_dm"]);

/** What each conversation is and what it is called, as a conversation read's
 *  header says: `#name` for a channel, `DM` and `Group DM` for the others. The
 *  name is a channel's, without the `#` a card draws in front of it; a DM and
 *  a group DM are named after who is in them, which a header does not say. */
export const Conversations = z.record(
  conversation,
  z.object({ kind: Kind, name: z.string().min(1).optional() }),
);

export type Kind = z.infer<typeof Kind>;
export type Conversations = z.infer<typeof Conversations>;
