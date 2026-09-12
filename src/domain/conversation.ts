// A channel, a group or a DM — what a notification happens in and what a
// message belongs to, so neither owns it.

import { z } from "zod";

export const conversation = z.string().regex(/^[CDG][A-Z0-9]+$/, "not a conversation id");
