// The workspace's user groups: a group mention in a message carries the id
// alone, and the handle is what a card draws for it. Slack lists groups nowhere
// the collector can read, so the table holds only the groups it has seen named
// on the Activity feed.

import { z } from "zod";

export const group = z.string().regex(/^S[A-Z0-9]+$/, "not a user group id");

/** Group id to handle, as Slack writes it: `S0EXAMPLE` -> `@team`. */
export const UserGroups = z.record(group, z.string().regex(/^@\S+$/, "not a group handle"));

export type UserGroups = z.infer<typeof UserGroups>;
