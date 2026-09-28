// Slack writes an emoji as a shortcode — `:heart:`, `:+1::skin-tone-4:` — and
// the app expects a glyph, keeping a shortcode to mean the one thing a glyph
// cannot say: that the emoji is the workspace's own and its image is elsewhere.
// So this translates, and what it cannot translate it leaves marked as such.
//
// The table holds Slack's own names for its standard emoji, written by
// `bun run build-shortcodes`. A workspace can also name a standard emoji
// itself, as an alias on its Customize page, and that name is a standard emoji
// too: its image is Slack's own, and the image's file name is its code points.

const table: Record<string, string> = await Bun.file(
  `${import.meta.dir}/emoji-shortcodes.json`,
).json();

/** Slack names a skin tone from 2 to 6; Unicode modifies the glyph before it. */
const TONES: Record<string, string> = {
  "2": "\u{1F3FB}",
  "3": "\u{1F3FC}",
  "4": "\u{1F3FD}",
  "5": "\u{1F3FE}",
  "6": "\u{1F3FF}",
};

/** A shortcode as it appears in text, skin tone and all. */
const SHORTCODE = /:([a-z0-9_+'-]+(?:::skin-tone-\d)?):/g;

/** A workspace's aliases for standard emoji, name to glyph, read off the image
 *  each alias points at — `…/production-standard-emoji-assets/…/1f4aa.png` is
 *  💪. The workspace's own uploads are not among them. */
export function aliasesOf(workspace: Record<string, string>): Record<string, string> {
  const aliases: Record<string, string> = {};
  for (const [name, url] of Object.entries(workspace)) {
    const points = /production-standard-emoji-assets\/.*\/([0-9a-f]+(?:-[0-9a-f]+)*)(?:@\dx)?\.png$/.exec(url)?.[1];
    if (points) aliases[name] = String.fromCodePoint(...points.split("-").map((hex) => parseInt(hex, 16)));
  }
  return aliases;
}

/** The glyph a shortcode stands for, or null where the workspace made it up.
 *
 *  A tone modifies the person in the glyph, so it follows that first codepoint
 *  rather than the whole sequence — and the variation selector right after it,
 *  which asked for a coloured rendering, has to go, since the tone already says
 *  so. Appending it instead leaves two glyphs side by side. A selector further
 *  along belongs to another part of the sequence, the ♂ of a man shrugging,
 *  and stays. */
export function glyph(name: string, aliases: Record<string, string> = {}): string | null {
  const [base, tone] = name.split("::skin-tone-");
  const found = table[base!] ?? aliases[base!];
  if (!found) return null;
  if (!tone || !TONES[tone]) return found;
  const [first, ...rest] = [...found];
  return first + TONES[tone] + (rest[0] === "\uFE0F" ? rest.slice(1) : rest).join("");
}

/** Every shortcode in a text as its glyph. One with no glyph is left as it was,
 *  which is what tells the app to look the image up. */
export function substitute(
  text: string,
  missing?: (name: string) => void,
  aliases: Record<string, string> = {},
): string {
  return text.replace(SHORTCODE, (whole, name: string, at: number) => {
    // An emoji stands apart from the words around it — `5 💯`, never `5:100:`
    // — so one written up against a letter or a digit is not an emoji: it is
    // a clock time, `12:26:59`, or an identifier, `user:admin:42`. A space,
    // punctuation and another emoji's colon all set one apart.
    if (/[\p{L}\p{N}]/u.test(text[at - 1] ?? "") || /[\p{L}\p{N}]/u.test(text[at + whole.length] ?? "")) return whole;
    const found = glyph(name, aliases);
    if (!found) missing?.(name);
    return found ?? whole;
  });
}
