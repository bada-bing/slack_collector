---
name: collect-notifications
description: Read the rows on the Slack Activity feed, give each one the message it points at, and build the run the action item triage app reads.
model: sonnet
effort: medium
---

# Collect the notifications

Read the Activity feed and leave behind the run the action item triage
app reads: the feed's rows, each with the message it is about. The scripts do the
reading, the joining and the building; you make the Slack calls they ask for,
because a script cannot.

A run can be made two ways, and neither needs anything from Miki:

- **In place** — you follow the steps below yourself, in the session you are
  in, from `~/Developer/src/slack_collector`. This is the usual way.
- **As a session of its own** — you start the run with the `claude -p` command
  in the README's "Running it" section, and that session follows these steps.
  Choose it when the run has to be unable to write to Slack rather than only
  told not to — its tools are limited to the scripts and three Slack reads —
  or when the run is to be measured on its own, since its record holds only
  the run. The repository's settings allow that command, so a session in auto
  mode can start it — with exactly the flags the README gives, since those are
  what limit the run.

## Before anything

`.env` names the workspace (`SLACK_TEAM`), its Slack host (`SLACK_HOST`) and
the browser's debug address (`SLACK_CDP`). That browser must be up with the
workspace's **Activity feed** open. `bun run browser` says whether it is, and
starts it on the feed when it is not.

## The loop

1. `bun run fetch-activity` — scrolls the feed and reads its rows, up to 50
   unless the run was asked for another `--limit`. It writes the markup beside
   them, so nothing here has to be got right first time. When the feed holds
   more rows than the limit, it says so, and so will the run's warnings: the
   rest is collected by a later run, once some of these are cleared.
   A feed Slack shows as "All caught up" gives a run with no rows. Take it
   through every step below all the same: the build is what puts the empty run
   in front of the app.
2. `bun run resolve-notifications` — finds the message each row is about.
   It prints a line per row with the message it found. A reminder row is not
   collected and gets no read, and neither does a row of a type the collector
   does not know.
   Where a message has not been read yet, it prints the Slack call that would
   fetch it.
3. Make those calls. They are Slack MCP calls, which is the part no script can
   do — the scripts never touch Slack. Make each **exactly as printed**, with
   `response_format="detailed"` added to a read of messages: concise prints
   neither timestamps nor user ids, and nothing can be keyed from it. The calls
   are independent, so they can be made together.

   You never see an answer, and you never pass one on. The collector takes
   each answer as it arrives and stores it itself, exactly as Slack sent it;
   what you get back in its place is one line saying what was stored, or why
   nothing was. That is expected, not a failure of the read. A line saying
   storing failed is worth reporting; do not repeat the read.
4. `bun run resolve-notifications` again. Repeat until it prints no reads,
   which for most days is one more run. A row can still be without its message
   then — the message was deleted, or its read brought nothing for it — and its
   line says why; there is nothing left to read for it. A thread or a
   conversation read on an earlier run can be asked for again: the row is newer
   than what is stored.
5. `bun run build-action-triage-input` — turns the day into the run, checks
   it against the app's own contract, and writes it into the `TRIAGE_RUNS`
   folder. The newest run also replaces the `TRIAGE_CURRENT` file, which is
   the file the app reads. A notification whose message was
   never read is left out and said so in the warnings, so run it once resolve
   prints no reads.

What each script keeps is defined in `src/domain/` — a message, a reaction, a
notification. The run's shape is not ours: it belongs to the app, at
`TRIAGE_CONTRACT`, and `build-action-triage-input` checks against it.

Which reactions a message has, and how many of each, comes off the message read
itself — nothing extra is asked for that. Who reacted is a call per message, so
the report asks for it only on a reaction row, where the card draws every
reactor's face and the row names only the first.

The only Slack calls you make are the ones `resolve-notifications` prints,
each exactly as printed, and the only commands you run are the scripts this
procedure names. Do not add a call it did not ask for, and do not widen one it
did: the window in a bracketed read is deliberate, and asking for a
conversation's newest hundred instead will not reach a message from weeks back.

## What you never do

Nothing is written to Slack: no message, reaction, canvas or scheduled message,
whatever a notification seems to ask for. And no proposal is applied — each item
offers to be dismissed or made into an errand, and that is decided in the
triage app by whoever triages. A run made as a session of its own is refused
both by its restrictions; in place, keeping to this is yours.

## What to report

The counts and the gaps, never the table. An empty feed is reported as that,
a run with no items, and not as a failure. How many notifications the day has,
how many carry their message, how many items the run holds, and anything still
unresolved with the reason the report gave. Then the run's warnings, as the
build printed them: the feed cut short at the limit, the reminders skipped, the
notifications left out and why, and whatever was emitted without a picture, a
name, a label or a kind. The files are on disk; nobody needs them pasted back.

## Two things that are not gaps

- **A read that comes back empty.** Pipe it in as printed, like any other:
  the collector records it, stops asking for it, and names the row in the
  warnings. Nothing else is needed from you.
- **Several messages in one minute** in one conversation. The report says so
  rather than choosing, and choosing is not yours either. Leave it.
