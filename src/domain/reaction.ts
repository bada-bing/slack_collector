// A reaction to a message, in the two halves it arrives in. A message read
// tallies them and names nobody; a reactions read names who, and is a call of
// its own — so what is known about a message's reactions and who left them are
// kept apart rather than one pretending to hold the other.

import { z } from "zod";

/** One reaction as a message read reports it: a name and a tally, never who.
 *  A skin-tone variant is a reaction of its own, as Slack counts it. */
export const Reaction = z.object({
  emoji: z.string().min(1),
  count: z.number().int().positive(),
});

/** Who reacted to one message, which only a reactions read reports. */
export const Reactors = z.record(
  z.string(),
  z.array(
    Reaction.extend({
      users: z.array(z.object({ id: z.string(), display: z.string().min(1) })),
    }),
  ),
);

export type Reaction = z.infer<typeof Reaction>;
