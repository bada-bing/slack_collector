// Learn one person's picture, without sweeping the directory.
//
//   bun run update-avatar U0EXAMPLE                    # the open tab
//   bun run update-avatar U0EXAMPLE C0CHANNEL         # a conversation id, or a url
//   bun run update-avatar USLACKBOT <url> --sender Slackbot
//
// Any page that draws somebody carries their picture, and most avatar URLs
// carry the user id — so this scans the images for that id. Slackbot's URL
// carries no id, so `--sender` says whose messages to take the picture from
// instead, which is stated rather than guessed.
//
// A URL that differs from the stored one replaces it: same person, new hash,
// means they changed their picture.

import { attach } from "./cdp.ts";
import { AVATARS, UNLISTED } from "./paths.ts";
import { check } from "./check.ts";
import { Avatars, Users } from "./domain/user.ts";

const id = process.argv[2];
const url = process.argv[3]?.startsWith("--") ? undefined : process.argv[3];
const senderFlag = process.argv.indexOf("--sender");
const sender = senderFlag > 0 ? process.argv[senderFlag + 1] : undefined;
if (!id) {
  console.error("usage: update-avatar <user id> [url] [--sender <name>]");
  process.exit(2);
}

const team = Bun.env.SLACK_TEAM;
if (!team) throw new Error("SLACK_TEAM is not set — see .env in the README");

/** A conversation's own page, which is where somebody is drawn. Verified for a
 *  channel and for a DM; a *user* id is not a route and Slack ignores it. */
const conversation = (id: string) => `https://app.slack.com/client/${team}/${id}`;

const page = url
  ? await attach.open(/^https?:/.test(url) ? url : conversation(url))
  : await attach((u) => u.includes(`/client/${team}`) && !u.includes("activity"));

/** Every image on the page, with what drew it, so a caller can see why a match
 *  was or was not made. */
const IMAGES = `(() => {
  const seen = [...document.querySelectorAll('img')].map((i) => ({
    src: i.getAttribute('src') || '',
    sender: (i.closest('[data-qa="message_container"]')?.querySelector('[data-qa="message_sender"]')?.innerText || '')
      .split('\\n')[0] || null,
  })).filter((i) => i.src);
  return JSON.stringify(seen);
})()`;

// Wait for the page to settle rather than for the first image: a Slack client
// mid-load has two or three, and stopping there finds nobody.
type Seen = { src: string; sender: string | null };
let images: Seen[] = [];
let steady = 0;
for (let round = 0; round < 14 && steady < 2; round++) {
  await new Promise((r) => setTimeout(r, 1200));
  const now = (await page.evaluate(IMAGES)) as Seen[];
  steady = now.length && now.length === images.length ? steady + 1 : 0;
  images = now;
}
page.close();

// The URL's trailing number is the pixel size and it is swappable, so identity
// is the hash before it. A picture read at 24 is the same picture as one read at
// 192, and only a different hash means somebody changed theirs.
const size = (src: string) => Number(/-(\d+)(?:\.\w+)?$/.exec(src)?.[1] ?? 0);
const hash = (src: string) => /-([a-z0-9]+)-\d+(?:\.\w+)?$/.exec(src)?.[1] ?? src;

/** Store one size, whatever size it was read at. */
const WANTED = 192;
const canonical = (src: string) =>
  size(src) ? src.replace(/-\d+((?:\.\w+)?)$/, `-${WANTED}$1`) : src;
// With --sender, an image inside that sender's messages is only theirs if it
// carries nobody else's id: a Slackbot message draws the faces of people it
// mentions, and taking one of those files somebody else's picture under this id.
const someoneElse = (src: string) => /\/T[A-Z0-9]+-([UBW][A-Z0-9]{5,})-/.exec(src)?.[1];
const mine = sender
  ? images.filter((i) => i.sender === sender && (someoneElse(i.src) ?? id) === id)
  : images.filter((i) => i.src.includes(id));
const found = mine.sort((a, b) => size(b.src) - size(a.src)).map((i) => canonical(i.src))[0];

if (!found) {
  console.error(sender
    ? `no image on that page sits in a message from "${sender}".`
    : `no image on that page carries ${id}.`);
  console.error(`${images.length} images seen; the senders drawn were:`);
  console.error("  " + [...new Set(images.map((i) => i.sender).filter(Boolean))].slice(0, 8).join(", "));
  process.exit(1);
}

// Write where the person already is: somebody the directory does not list has
// their whole record in unlisted.json, and putting a picture in avatars.json
// too would leave the same person in two files.
const unlistedFile = Bun.file(UNLISTED);
const unlisted = (await unlistedFile.exists())
  ? check(Users, await unlistedFile.json(), UNLISTED)
  : {};

let had: string | undefined;
if (unlisted[id]) {
  had = unlisted[id]!.avatar;
  unlisted[id] = { ...unlisted[id]!, avatar: found };
  await Bun.write(UNLISTED, JSON.stringify(check(Users, unlisted, UNLISTED), null, 2) + "\n");
} else {
  const file = Bun.file(AVATARS);
  const avatars = (await file.exists()) ? check(Avatars, await file.json(), AVATARS) : {};
  had = avatars[id]?.avatar;
  avatars[id] = {
    display: avatars[id]?.display ?? null,
    avatar: found,
    seen: new Date().toISOString().slice(0, 10),
  };
  await Bun.write(AVATARS, JSON.stringify(
    check(Avatars, Object.fromEntries(Object.entries(avatars).sort(([a], [b]) => (a < b ? -1 : 1))), AVATARS),
    null, 2) + "\n");
}

if (!had) console.log(`${id}: learned ${found}`);
else if (hash(had) === hash(found)) console.log(`${id}: unchanged`);
else console.log(`${id}: changed\n  was ${had}\n  now ${found}`);
