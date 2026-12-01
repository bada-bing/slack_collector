// One thing Slack put in front of me on the Activity feed, and what a run of
// the feed collects. Kept apart from the user index: that index is a
// workspace's people and outlives any run, while a day's notifications are one
// moment of the feed and are never rewritten.
//
// The Unreads view answers a different question — what has happened that I have
// not seen, rather than what wants something from me — so its rows are not
// these, and would get shapes of their own.

import { z } from "zod";

import { conversation, Kind } from "./conversation.ts";
import { Message } from "./message.ts";
import { id } from "./user.ts";

/** One notification, as the page renders it. A row that does not
 *  parse keeps its key and carries `error` instead of the rest, so a change in
 *  Slack's key shape is reported rather than dropped.
 *
 *  What a ts means depends on the row: a mention's is its message, a thread
 *  row's is the thread's root and it has no message of its own, a reminder's is
 *  the message reminded about. None of them dates the row — `stamp` is the
 *  feed's own rendering, and a clock time is what makes a row today's. */
export const Notification = z.object({
  index: z.number(),
  raw: z.string().nullable(),
  stamp: z.string().nullable(),
  error: z.string().optional(),
  type: z.string().nullable().optional(),
  reason: z.string().nullable().optional(),
  conversation: z
    .object({
      id: conversation.nullable(),
      name: z.string().nullable(),
      /** What the feed draws the conversation as, where it draws it at all. */
      kind: Kind.nullable().optional(),
      /** Whether the feed draws the channel as private. Null where it says
       *  nothing, which is every conversation but a channel. */
      private: z.boolean().nullable().optional(),
    })
    .optional(),
  ts: z.string().nullable().optional(),
  thread_ts: z.string().nullable().optional(),
  reminder: z.string().nullable().optional(),
  sender: z
    .object({
      label: z.string().nullable(),
      id: id.nullable(),
      avatar: z.string().url().nullable(),
    })
    .optional(),
  preview: z.array(z.string()).optional(),
  icon: z.string().nullable().optional(),
  emoji: z.record(z.string(), z.string()).optional(),
  groups: z.record(z.string(), z.string()).optional(),
});

/** How far a run read the feed: the most rows it would take, and whether the
 *  feed had more than that. Absent on runs from before there was a limit. */
const Sweep = z.object({
  limit: z.number().int().positive().optional(),
  more: z.boolean().default(false),
  /** Whether the sweep saw the feed end — reached its bottom and waited there
   *  with nothing more drawn — or stopped at the limit. False where it gave up
   *  before either, so notifications may be missing. Absent on older runs. */
  ended: z.boolean().optional(),
});

/** A day's notifications: which day they are from, and the moment they were
 *  read. Which feed they came from is configured, so it is an input and not
 *  recorded here. No rows at all is a feed Slack drew as "All caught up": a
 *  live run that finds no rows and no such feed writes nothing. */
export const Notifications = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "not a date"),
  at: z.string(),
  ...Sweep.shape,
  rows: z.array(Notification),
});

/** The markup the rows were read from, kept as it arrived: this is the run's
 *  raw input, and parsing it again is how a change to the parsing is tried. */
export const HtmlRows = z.object({
  at: z.string(),
  ...Sweep.shape,
  html: z.array(z.string()),
});

/** A notification with the message it points at, once that has been read. A
 *  message stays null while nobody has read the conversation yet, and `why`
 *  says which of the two that is. */
export const Resolved = Notification.extend({
  message: Message.nullable(),
  /** Where that message lives in Slack, so nothing downstream has to build a
   *  link out of ids. Null while the message is unknown. */
  ref: z.string().url().nullable(),
  why: z.string().optional(),
});

/** A day's notifications, each with the message it points at. */
export const ResolvedNotifications = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "not a date"),
  at: z.string(),
  ...Sweep.shape,
  rows: z.array(Resolved),
});

export type Notification = z.infer<typeof Notification>;
export type Resolved = z.infer<typeof Resolved>;
export type HtmlRows = z.infer<typeof HtmlRows>;
