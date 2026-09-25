// Write the table of Slack's standard shortcodes, name to glyph.
//
//   bun run build-shortcodes        # -> src/emoji-shortcodes.json
//
// Slack names its standard emoji after iamcal's emoji-data, published as
// emoji-datasource, so the table is read from there and from nothing else. A
// name another set uses — GitHub's `thinking` for Slack's `thinking_face` — is
// never one Slack writes, and a workspace is free to upload an emoji under it,
// so keeping such names would turn the workspace's own emoji into glyphs.
//
// The version is pinned, so the table changes only when it is raised here.

const VERSION = "16.0.0";
const SOURCE = `https://cdn.jsdelivr.net/npm/emoji-datasource@${VERSION}/emoji.json`;
const OUT = `${import.meta.dir}/emoji-shortcodes.json`;

type Entry = { unified: string; short_names: string[] };

const response = await fetch(SOURCE);
if (!response.ok) throw new Error(`${SOURCE} answered ${response.status}`);
const entries = (await response.json()) as Entry[];

/** The glyph a code point sequence spells: `1F937-200D-2642-FE0F`. */
const glyphOf = (unified: string) =>
  String.fromCodePoint(...unified.split("-").map((hex) => parseInt(hex, 16)));

const table: Record<string, string> = {};
for (const entry of entries) {
  for (const name of entry.short_names) {
    if (table[name]) throw new Error(`${name} names two emoji in emoji-datasource ${VERSION}`);
    table[name] = glyphOf(entry.unified);
  }
}

const sorted = Object.fromEntries(Object.entries(table).sort(([a], [b]) => (a < b ? -1 : 1)));
await Bun.write(OUT, JSON.stringify(sorted) + "\n");
console.log(`${Object.keys(sorted).length} shortcodes for ${entries.length} emoji -> ${OUT}`);
