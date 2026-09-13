// Slack writes an emoji as a shortcode — `:heart:`, `:+1::skin-tone-4:` — and
// the app expects a glyph, keeping a shortcode to mean the one thing a glyph
// cannot say: that the emoji is the workspace's own and its image is elsewhere.
// So this translates, and what it cannot translate it leaves marked as such.
//
// The table is a copy, not a read of the app's: it is data the collector needs
// to do its own job, and a run must not depend on the app being installed
// beside it.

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

/** The glyph a shortcode stands for, or null where the workspace made it up.
 *
 *  A tone modifies the person in the glyph, so it follows that first codepoint
 *  rather than the whole sequence — and the variation selector that asked for a
 *  coloured rendering has to go, since the tone already says so. Appending it
 *  instead leaves two glyphs side by side. */
export function glyph(name: string): string | null {
  const [base, tone] = name.split("::skin-tone-");
  const found = table[base!];
  if (!found) return null;
  if (!tone || !TONES[tone]) return found;
  const [first, ...rest] = [...found];
  return first + TONES[tone] + rest.filter((c) => c !== "\uFE0F").join("");
}

/** Every shortcode in a text as its glyph. One with no glyph is left as it was,
 *  which is what tells the app to look the image up. */
export function substitute(text: string, missing?: (name: string) => void): string {
  return text.replace(SHORTCODE, (whole, name: string) => {
    const found = glyph(name);
    if (!found) missing?.(name);
    return found ?? whole;
  });
}
