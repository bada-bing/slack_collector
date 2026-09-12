// The workspace's own emoji: the ones Slack has no glyph for, because somebody
// uploaded them. A name here is what a message or a reaction carries as a
// shortcode, and the URL is the image a card draws in its place.

import { z } from "zod";

export const Emoji = z.record(z.string().min(1), z.string().url());

export type Emoji = z.infer<typeof Emoji>;
