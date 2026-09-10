/** Where the tool keeps what it collects. One place, so nothing guesses. */
export const DATA = "data";
export const AVATARS = `${DATA}/avatars.json`;
/** Every search answer, appended as it arrived. The raw is the source; profiles
 *  are derived from it, so re-parsing can never double-count. */
export const SEARCH_RAW = `${DATA}/search-raw.txt`;
/** Parsed rows, appended as they arrive — a log, so a page absorbed twice is
 *  harmless and nothing has to be read to write. */
export const PROFILES_LOG = `${DATA}/profiles.jsonl`;
/** The log folded down: one row per user, latest wins. */
export const PROFILES = `${DATA}/profiles.json`;
export const USERS = `${DATA}/users.json`;

/** The collector's own Chrome. 9223 because the daily browser squats 9222 and
 *  listens there without serving. */
export const CDP = "http://127.0.0.1:9223";
