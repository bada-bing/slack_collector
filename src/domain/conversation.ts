// A channel, a group or a DM — what a notification happens in and what a
// message belongs to, so neither owns it.

import { z } from "zod";

export const conversation = z.string().regex(/^[CDG][A-Z0-9]+$/, "not a conversation id");

/** What a conversation is called, id to name, without the `#` a card draws
 *  in front of a channel. A DM is named after whoever is on the other side,
 *  which a read does not say, so a DM is not in here. */
export const ConversationNames = z.record(conversation, z.string().min(1));

export type ConversationNames = z.infer<typeof ConversationNames>;
