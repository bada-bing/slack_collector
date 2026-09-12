---
name: collect-notifications
description: Read today's rows off the Slack Activity feed and give each one the message it points at.
model: sonnet
effort: medium
---

# Collect today's notifications

Read the day's Activity feed and leave behind one file: every row of today with
the message it is about. The scripts do the reading and the joining; you make
the Slack calls they ask for, because a script cannot.

## Before anything

`.env` names the workspace (`SLACK_TEAM`), its Slack host (`SLACK_HOST`) and
the browser's debug address (`SLACK_CDP`). That browser must be up with the workspace's **Activity feed**
open. Check it with `curl -s $SLACK_CDP/json/version`, never with `pgrep`.

## The loop

1. `bun run fetch-activity` — reads the rows the feed has drawn and keeps
   today's. It writes the markup beside them, so nothing here has to be got
   right first time.
2. `bun run resolve-notifications` — joins what it can and prints the reads that
   would close the rest, each already paired with the command to pipe it into.
3. Make those calls, **exactly as printed**, and pipe each result into the
   command that line names — `add-messages` for a conversation or a thread,
   `add-reactions` for who reacted — arguments and all. A message read refuses a
   result whose own header names a different conversation. Pass
   `response_format="detailed"`: concise prints neither timestamps nor user ids,
   and nothing can be keyed from it.
4. Run `resolve-notifications` again. Repeat until it reports no gaps.

Which reactions a message has, and how many of each, comes off the message read
itself — nothing extra is asked for that. Who reacted is a call per message, so
the report asks for it only on a reaction row, where the card draws every
reactor's face and the row names only the first.

Do not invent a call the report did not ask for, and do not widen one it did:
the window in a bracketed read is deliberate, and asking for a conversation's
newest hundred instead will not reach a message from weeks back.

## What to report

The counts and the gaps, never the table. How many notifications the day has,
how many carry their message, and anything still unresolved with the reason the
report gave. The file is on disk; nobody needs it pasted back.

## Two things that are not gaps

- **A bracketed read that comes back empty** means the message is a thread
  reply, which channel history does not carry, and the row does not name the
  thread — a reminder about a reply is the case. Search for the text with
  `slack_search_public_and_private`, take the thread from the result's
  permalink, read that thread, and pipe it in under that conversation. Use
  `limit=1`: a search result carries a great deal of surrounding context.
- **Several messages in one minute** in one conversation. The report says so
  rather than choosing, and choosing is not yours either. Leave it.
