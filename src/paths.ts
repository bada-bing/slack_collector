/** Where the tool keeps what it collects. One place, so nothing guesses. */
export const DATA = "data";
export const AVATARS = `${DATA}/avatars.json`;
/** Every search answer, appended as it arrived. The raw is the source; profiles
 *  are derived from it, so re-parsing can never double-count. */
export const SEARCH_RAW = `${DATA}/search-raw.txt`;
/** Parsed rows, appended as they arrive — a log, so an answer absorbed twice is
 *  harmless and nothing has to be read to write. */
export const ATTRIBUTES_LOG = `${DATA}/attributes.jsonl`;
/** The log folded down: one row per person, latest wins. */
export const ATTRIBUTES = `${DATA}/attributes.json`;
export const USERS = `${DATA}/users.json`;
/** One run of the Activity feed: the rows it read, beside the markup they were
 *  read from. Named by the moment of the run, since a day has several. */
export const ACTIVITY = `${DATA}/activity`;
/** People the People directory does not list — apps, Slackbot — in the same
 *  shape as users.json, since nothing joins them: each is added whole. */
export const UNLISTED = `${DATA}/unlisted.json`;
/** Every answer about messages, appended as it arrived — the raw is the source,
 *  and the table below is only ever derived from it. */
export const MESSAGES_RAW = `${DATA}/messages-raw.txt`;
/** Parsed messages, appended as they arrive. */
export const MESSAGES_LOG = `${DATA}/messages.jsonl`;
/** The log folded down: one entry per message, latest wins. */
export const MESSAGES = `${DATA}/messages.json`;
/** What each conversation is and what it is called, derived from the headers
 *  of every conversation read in the raw log. */
export const CONVERSATIONS = `${DATA}/conversations.json`;
/** Reads that came back with no messages, by what they were made for, so a
 *  message Slack will not return is asked for once rather than on every pass. */
export const UNFOUND = `${DATA}/unfound.json`;
/** When each read was last made, by what it was made for. A read made after
 *  the feed was read is as fresh as the run can have it, so it is not asked
 *  for again in that run, whatever it brought back. */
export const READS = `${DATA}/reads.json`;
/** Every reactions read, appended as it arrived. */
export const REACTIONS_RAW = `${DATA}/reactions-raw.txt`;
/** Who reacted to which message, one entry per message, latest read wins. */
export const REACTIONS = `${DATA}/reactions.json`;
/** Mail domains discovered so far. Accumulated, not configured: nothing
 *  enumerates a workspace's domains, so the list is only as complete as the
 *  addresses that have been seen. */
export const DOMAINS = `${DATA}/domains.json`;

/** The workspace's own emoji, name to image. Seeded from the Customize page,
 *  which is the only place the image URL exists. */
export const EMOJI = `${DATA}/emoji.json`;

/** The workspace's user groups, id to handle. Grown from the Activity feed's
 *  markup, which names a group wherever a row mentions one. */
export const GROUPS = `${DATA}/groups.json`;
