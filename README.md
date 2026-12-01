# slack_collector

Turns a window of the Slack Activity feed into action items, and never writes to
Slack.

## What is here now

Seeding the user index — the roster of who is who in the workspace.

```sh
bun run fetch-avatars     # the People directory in the browser -> data/avatars.json
… | bun run add-attributes  # one raw user-search answer -> data/attributes.{jsonl,json}
bun run build-users         # both -> data/users.json, and a report
```

Seeding the workspace's own emoji — the ones Slack has no glyph for.

```sh
bun run fetch-emoji         # the Customize page in the browser -> data/emoji.json
```

Reading the Activity feed, and joining each row to its message.

```sh
bun run fetch-activity [--limit 50]         # -> data/activity/<run>-rows.json, and the markup
bun run fetch-activity --from <html rows>   # read that markup again, with no Slack
bun run resolve-notifications               # -> <run>-notifications.json, and the reads still wanted
… | bun run add-messages <conversation>     # one read's result -> data/messages.{jsonl,json}
… | bun run add-reactions <conv> <ts>       # who reacted -> data/reactions.json
bun run rebuild-messages                    # every saved answer read again -> data/messages.{jsonl,json}
```

`add-messages` saves every answer in `data/messages-raw.txt`, under a heading
naming the conversation it was for, since a thread read names none of its own.
`rebuild-messages` reads them all again with the code as it is now, so a fix to
how an answer is read reaches the messages already collected without a read
being made again.

Building what the action item triage app reads.

```sh
bun run build-action-triage-input           # -> $TRIAGE_RUNS/<run>.json and $TRIAGE_CURRENT, validated
```

Checking that every stage of a run gives the same output when it is run again
from its saved input. Each stage runs twice, in a scratch copy of `data/`, so
nothing saved is overwritten; two runs that disagree mean the stage is not
repeatable, and a difference from what was saved means the code or a table it
reads changed since that file was written.

```sh
bun run check-replay [<run>]                # the newest run unless given
```

## The exchange

A card shows the thread around the message, because a reply cannot be judged
without the question. A thread is the unit: its root and its replies, oldest to
newest, and nothing is walked back for a message that has no thread.

Long threads are not carried whole. `HISTORY` in `src/exchange.ts` caps them at
thirty replies, and a thread read returns the **newest** ones, so what a card
holds is the root and where the thread got to. How long it really is comes from
a different read: a conversation read prints `Thread: 140 replies`, and a thread
read prints only how many it returned. That number is the difference between a
card that says "the newest 30 of 140" and one that quietly claims to have it
all — and it is why the count is stored on the root message rather than counted
from what is held.

The cursor a truncated read hands back is deliberately dropped. It is a position
in one paging session, it goes stale, and keeping it would invite the read we
decided not to make: past the cap, the card sends me to Slack.

## Emoji

Slack writes an emoji as a shortcode, and the app expects a glyph — keeping a
shortcode to mean the one thing a glyph cannot say: that the workspace uploaded
this one itself and the image is in the run's map. So the build translates,
using the table in `src/emoji-shortcodes.json`.

The table holds Slack's names and no others. Slack names its standard emoji
after iamcal's emoji-data, and `bun run build-shortcodes` writes the table from
its npm package, `emoji-datasource`, at a pinned version. Another set's names
are never ones Slack writes — GitHub's `thinking` is Slack's `thinking_face` —
and a workspace is free to upload an emoji under one, so a table that knew them
would turn the workspace's own emoji into glyphs.

A workspace can also name a standard emoji itself, as an alias on its Customize
page. An alias is a standard emoji all the same, and becomes its glyph: the
image it points at is Slack's own, and the image's file name is its code
points.

A skin tone follows the glyph's first codepoint rather than the whole sequence,
and the variation selector right after it goes — appended instead, it draws as
two glyphs side by side. A selector further along belongs to another part of
the sequence and stays.

The workspace's own emoji have no glyph at all, and their image URL carries an
unguessable hash, so it can only be read off the Customize page. That page
ignores a query and offers nothing to type into, so one emoji cannot be asked
for by name: the list is read whole, which is why `fetch-emoji` is a seed. The
run then carries only the ones it used, not the workspace's several hundred.

A sweep ends when a few scrolls bring nothing new, which a list still loading
looks like too, so it can stop early without knowing it. That is why it updates
`data/emoji.json` rather than replacing it: an emoji already stored keeps its
entry whether the sweep reached it or not.

## User groups

A group mention reaches a message as the id alone — `<!subteam^S0EXAMPLE>` —
and a card wants the handle, `@team`. Slack lists groups nowhere the collector
can read, but the Activity feed draws a mention with its handle, so every
`fetch-activity` adds the groups its rows name to `data/groups.json`, the first
time each is seen, and keeps them. The table is only as complete as the
mentions the feed has shown, and replaying saved markup with `--from` grows it
the same way. Two attributes carry a handle, and some groups appear under only
one of them, so both are read.

`build-action-triage-input` fills each mention's handle in from the table, as
`<!subteam^S…|@handle>`. A group the table does not hold yet is left as its id,
and the run's warnings name it.

## What the app is given

The app reads a run: the items, and everything about them Slack does not report.
The collector settles that last part, since it is the only end that knows the
workspace — who I am, which user groups I belong to, and what can be done about
an item, which is to dismiss it or make an errand of it.

An item is a message, so notifications about the same message are one item with
a reason each, the leading one first. A notification whose message has not been
read yet is left out and said so in the run's warnings, rather than emitted half
built. So is one of a type the collector does not know, rather than failing the
run: the warning names the type, so it can be given a reason of its own.

An invitation is the exception, since no one wrote its message: the message at
its timestamp is my own "has joined the channel". The item states the event
instead — "@someone invited you to #channel" — attributed to whoever invited,
or to Slackbot where the Activity feed names nobody, and with no thread around
it.

Every user id met along the way — a message's author, a row's sender, whoever
reacted — is looked up in the index at this point and nowhere earlier. The reads
already name people, so what the index adds is the picture. That is also why
re-seeding the index changes a run without re-reading anything from Slack.

A conversation's id does not say what it is: a group DM's can begin with `C` as
a channel's does, and a `G` can be a private channel. Two things do. The
Activity feed draws a channel as an entity with an icon, `lock-filled` where it
is private, a group DM as its members' names in plain text, and a DM with
nothing at all. A conversation read's header reads `#name`, `DM` or `Group DM`,
and `add-messages` derives `data/conversations.json` from every header in the
raw log. The feed is taken first and the header second.

A conversation is named the same way, by the feed where it draws the name and
otherwise by the header. A DM and a group DM are named after whoever is in
them. A conversation nothing names keeps its id, one nothing classifies is
emitted as a channel, and the run's warnings say so.

The shape belongs to the app, not here: `TRIAGE_CONTRACT` points at it, and the
run is checked with the app's own validator before it is written. Both ends
running the same check is what keeps them in step.

## Looking up who is left

Seeding repeats, because the two halves rarely line up on the first pass.
`build-users` holds no state: it reads both files fresh, rewrites `users.json`,
and reports where they stand. A field is absent until its half has run for that
person, and null once Slack has answered with nothing.

```
bun run build-users
  → 4 never looked up

search a surname     → an address on a domain not yet in data/domains.json,
                       so add it and query the domain, which sweeps up
                       everyone else sharing it
read a profile by id → for anyone the search index does not hold at all

bun run build-users
  → 0 never looked up          ← stop
```

What changes between runs is `attributes.json`: every answer piped through
`add-attributes` appends to the log and re-derives it. The join only reports.

**It always terminates.** A profile read needs only an id, which every avatars
entry has, and a person Slack gives no email for is still recorded, with
`email: null` — so they leave the list whatever Slack knows.

**Everything is safe to repeat.** Absorb an answer twice and the fold supersedes
it; join twice and the file is identical.

The other gap in that report behaves differently: *no avatar looked for* only
shrinks when an avatar source runs, and the only one is the People directory,
which does not list apps.

## Running it

The steps need a browser and an MCP tool, so a Claude Code session drives them.
`.claude/skills/seed-users/` holds the procedure; the session invokes it:

```sh
cd ~/Developer/src/slack_collector
claude -p "Use the seed-users skill to refresh the user index." \
  --model sonnet \
  --allowedTools Bash Skill \
    mcp__claude_ai_Slack__slack_search_users \
    mcp__claude_ai_Slack__slack_read_user_profile
```

A collection run follows `.claude/skills/collect-notifications/`, with the
browser on the workspace's **Activity feed**. A Claude session open in this
repository can follow the skill in place. A run can also be a session of its
own — from a terminal, a schedule, or a session that wants a run which cannot
write to Slack, or one it can measure apart from its own work:

```sh
cd ~/Developer/src/slack_collector
claude -p "Use the collect-notifications skill to collect the Activity feed." \
  --model sonnet \
  --permission-mode dontAsk --setting-sources project,local \
  --allowedTools Skill "Bash(bun run *)" \
    mcp__claude_ai_Slack__slack_read_channel \
    mcp__claude_ai_Slack__slack_read_thread \
    mcp__claude_ai_Slack__slack_get_reactions
```

That list is what keeps the session from writing to Slack, so all three flags
around it matter. `--allowedTools` alone only approves what it names in
advance. `dontAsk` refuses everything else instead of asking, and leaving the
user's settings out keeps whatever they approve from being approved here.
Read-only commands such as `echo` still run, since Claude Code never asks about
those; a command that changes anything, and every Slack call but the three
reads, is refused. Auto mode refuses a session that starts another without
asking, so `.claude/settings.json` allows a `claude -p` command whose prompt
begins `Use the collect-notifications skill`. The rule cannot pin down the
flags that follow, so what keeps the run from writing to Slack is starting it
with these, as the skill says to.

Before that, write `.env` — the workspace and the browser's debug address — and
have that browser open the workspace's **People directory**, sorted A to Z:

```sh
SLACK_TEAM=T0EXAMPLE
SLACK_CDP=http://127.0.0.1:9225
SLACK_HOST=example.slack.com
SLACK_ME=U0EXAMPLE
SLACK_MY_USER_GROUPS=S0EXAMPLE,S0OTHER
TRIAGE_CONTRACT=/path/to/action_item_triage/packages/contract
TRIAGE_CURRENT=/path/to/action_item_triage/slack/current.json
TRIAGE_RUNS=/path/to/action_item_triage/slack/runs
```

`TRIAGE_CURRENT` and `TRIAGE_RUNS` are where the triage app's input goes,
outside this repository, beside the input other collectors write for the app.
Every run is kept in `TRIAGE_RUNS`, named for the moment the feed was read, to
serve again or to test with. `TRIAGE_CURRENT` is the one file the app reads: the
newest run, replaced whole by each build of it. Building an older run again
leaves it alone.

`SLACK_ME` is whoever the feed is read as — the id alone, since the display name
and the picture come from the user index like anyone else's. What is mine is
worked out against it rather than decided here.

`SLACK_MY_USER_GROUPS` is the groups I belong to. Slack keeps membership on the
group and exposes it nowhere a collector can read, so it has to be written down:
without it nothing separates a group mention that reaches me from one naming a
group I am not in.

`SLACK_HOST` is the workspace's own Slack host, which its permalinks are
addressed under — a message's link is `archives/<conversation>/p<timestamp
without the dot>`, plus `thread_ts` and `cid` when it is a reply.

A conversation's page is `https://app.slack.com/client/<team>/<conversation id>`
— verified for a channel and a DM, and *not* a route for a user id. Every
Activity row's key carries that conversation id, so nothing has to look one
up.

`--model sonnet` is on the command line rather than left to the skill's
frontmatter: `effort` from the frontmatter does apply in a `-p` run, but `model`
does not. Sonnet is the measured choice — against Opus it produced byte-identical
output in half the time. Haiku does not do this job: it reads the procedure,
writes out the commands for somebody else to run, and exits successfully with
the index a third built.

## How it is built

- **Every stage is files in, files out.** Any stage can be re-run, replayed or
  rewritten without the ones around it, and a saved input makes a bug
  reproducible without Slack or a browser.
- **The model copies, scripts interpret.** An MCP response can only reach disk
  by passing through a session, so a session's job there is a verbatim copy;
  extracting, keying and merging belong to code, where they are deterministic
  and re-runnable. Restructuring in a context is how a message once lost two
  code blocks and got saved as evidence.
- **Every entity has a shape.** `src/domain/` holds one file per entity — a
  person, a notification — and each step checks what it reads against one.
  Prose from Slack, a page's DOM and a file on disk are all somebody else's
  output, which a TypeScript type checks not at all.
- **Nothing is guessed.** An unknown shape is reported, never inferred into
  something plausible.
- **Data is not versioned.** `data/` holds a workspace's people and the tool's
  captures; it goes stale rather than wrong, and it is nobody else's business.

## How Slack's People directory behaves

Four things about it, each of which produced a wrong count before it was
understood:

- **It paginates in fixed pages of fifty.** Scrolling reaches the end of one page
  and never asks for the next; only the pagination control does. A scroll-based
  sweep reported `A … J` and looked successful.
- **A card draws its picture only once it has been on screen.** The id lives in
  that picture's URL, so an undrawn card is a person with no identity — hence
  each page is walked to the bottom before it is read, and read before scrolling
  back.
- **A hash beginning `g` marks an avatar Slack generated** from the person's
  initials rather than one they uploaded. It is not hex, so a pattern demanding
  hex drops those people in silence.
- **The team id in the URL is whoever the person belongs to**, which for a guest
  from another workspace is not this one. Nothing needs to treat them
  differently; the pattern simply must not assume.

With an A to Z sort, the span of first initials is the coverage check: `A … Y`
means the whole workspace, and anything short of that means the sweep stopped
early.

A sweep that knows it missed people — a page that never drew, or the last page
never reached — leaves `data/avatars.json` as it was and writes what it read to
`data/avatars.json.incomplete` instead, so a partial sweep never drops people
out of the index. The initials are the check for what it cannot know.

A complete sweep updates the index rather than replacing it. Someone who is no
longer in the directory keeps the entry they had — somebody who has left, whose
old messages still show up, or a picture `update-avatar` found elsewhere — and
its date shows when the directory last listed them.

## How the Activity feed dates a row

Each row carries a key in `aria-owns` — `<type>-<conversation>[-<ts>[-<thread
ts>]]` — and the type is Slack's own reason for the row being there. What the ts
means, though, changes with the type, and none of them dates the row:

- a **mention**'s ts is the message that mentioned you
- a **thread** row's is the thread's *root*, so the reply that put the row in the
  feed is named nowhere: a row rendered at 17:05 today sat on a key from five
  days before
- a **reminder**'s is the message reminded about, which can be weeks old
- a **DM**, a **channel post** and an **app bundle** carry no ts at all, since
  their key names a conversation rather than a message

Everything still on the feed is read, whenever it arrived. Clearing a
notification is what takes it off, so what remains is what is still owed — an
untouched notification can sit there for weeks, and it belongs on the board as
much as one from this morning.

What bounds a run is a number of rows, `--limit`, 50 unless given, rather than
an age: the feed dates a row only by rendering it — a clock time, "54 mins",
"Yesterday", a weekday, "September 17th" — and a count needs nothing but each
row's key. A run that reaches the limit says so, in its report and in the run's
warnings, so the rest can be collected once the first of them are cleared.

The feed is a virtualized list: about ten rows are drawn at a time, and a row
scrolled past leaves the DOM. So a run scrolls it from the top, keeping each
row's markup the first time it is drawn, until it has one row more than the
limit or the feed stops drawing new ones. Slack loads the next part of the
feed only when its bottom is reached, and can take seconds to draw it, so the
bottom is given about six seconds before the feed counts as ended. And it loads
nothing at all in a tab behind another: Chrome holds a background tab back, so a
sweep there read 13 of a feed's 18 rows and warned of nothing. The sweep
therefore brings the feed's tab to the front when the page reports itself
hidden, and reads nothing at all if it still does. Bringing a tab to the front
also brings Chrome in front of whatever is being worked in, so a tab already
shown is left alone: `bun run browser` starts Chrome behind the other
applications, with the flags that keep a covered window drawing, and the blank
page the rows are read in is opened behind the feed's tab. It also records how
it ended: at the limit, at the feed's bottom with nothing more coming — or
neither, when it gave up before reaching the bottom, which the run's warnings
then say, so a feed read only in part never passes for a whole one. It then
reads the rows from that markup in a blank page — the same reading `--from`
makes, so a live run and a replay cannot differ. Slack draws an older stamp
twice, wide and narrow, and hides one with its stylesheet; read back without it,
the wide one is taken.

The feed has tabs — All, DMs, Mentions, Threads, Unreads — and every one but
All shows only part of it. A run read on another tab would pass for the whole
feed, and the triage app takes a card off the board when its item is missing
from the next run, so the sweep reads nothing unless All is the tab selected.

A feed with nothing on it is a run all the same, with no rows and no items, so
the board and the SOA widget show the latest collection rather than the last
one that found something. Slack draws such a feed as "All caught up", a list
item keyed `empty_state`, and that is what the sweep looks for: no rows without
it is a feed that never drew, and the run fails and writes nothing.

The sender's picture is the one in the row's avatar slot; every other image in a
row belongs to somebody else, an emoji or a mention inside the text. A reminder
has no sender — its slot draws a clock, and its label is the word "Reminder".

## Finding the message a row is about

A row says that something wants attention; the message itself is read afterwards
with Slack's own tools, since the feed renders only a truncated preview. What a
row needs read follows from what its key names:

| the row names | read |
|---|---|
| a thread | that thread — a reply lives nowhere else |
| a message and no thread | that message alone |
| only its conversation | the conversation's newest message |

A row that names only its conversation — a DM, an app's DM, a channel post — is
Slack saying the conversation has something new, so it leads with the newest
message there. A clock stamp picks that message out by its minute; otherwise
the newest message held is taken, or read with a channel read of one message.

What is held can predate the row. A thread or a conversation read on an earlier
run knows nothing of what put the row back on the feed, so the newest message
held counts only where it is at least as new as the row's stamp. A stamp says
that only as far as it goes: "25 mins" names a moment, a clock time a minute,
and "Yesterday", a weekday or a date only a day — so a message from that same
day cannot be told apart from an earlier one, and the row is read again. That
costs a read per such row per run, and is the price of a card that is never
silently out of date.

Reminders are not collected. A reminder is set by me rather than wanted of me,
and a reminded message that is a thread reply is out of a channel read's reach,
so a reminder row gets no read and is left out of the run — counted in its
warnings, so no row leaves the feed unaccounted for.

A thread read returns the root and every reply, so it is a superset of reading
any one of them: where a row wants a message that is another row's thread root,
the thread read serves both and the second read is dropped. That comparison is
on the message each read covers, never on the calls, which differ in tool and in
parameters.

`resolve-notifications` holds no state and calls nothing: it reads the day's
rows and the message table fresh, writes the join, and reports each gap with the
read that would close it. A session makes those reads, and runs it again until
it asks for none — the same loop as `build-users`.

The session never handles an answer. `.claude/settings.json` has Claude Code
run `src/forward-slack-answer.ts` after every Slack read, with the read's
parameters and Slack's answer exactly as it arrived; the script forwards the
answer to `add-messages` or `add-reactions`, which store it, and the session
sees a line saying what was stored in place of the answer. What a read was for is worked
out from its parameters, so resolve asks for each read in a shape that carries
it — a read of one message asks for a microsecond either side of it. A session
copying answers by hand altered them — a link shortened, an apostrophe
straightened, invisible characters dropped — and spent most of its time and
tokens doing it. `add-messages` still takes an answer piped in by hand.

What it takes to get there:

- **A read needs `response_format="detailed"`.** Concise prints neither
  timestamps nor user ids, so nothing can be keyed from it.
- **The conversation is always named when collecting**, though a conversation
  read prints its own in a header: a thread read prints none, and where both are
  known they are checked against each other, which catches one read's result
  being piped in under another's id.
- **A thread reply is not in channel history.** Bracketing its timestamp in a
  conversation read comes back empty, which is why reminders are not collected.
- **An answer with no messages is a result too.** Every read is stored with a
  `--for` naming what it is for, and `add-messages` records an empty answer
  against it in `data/unfound.json`. Resolve then stops asking and names the
  row, so a deleted message cannot keep the loop from ending.
- **A read made after the feed was read is final for the run.** `add-messages`
  records every read in `data/reads.json`, by the same `--for`. Once a row's read
  is newer than the run, resolve takes what it brought back and asks no more,
  so a conversation that moved on since the feed was read cannot keep the loop
  from ending either.
- **Two messages in one conversation in one minute** are reported rather than
  guessed between.
- **A message's reactions come in two halves.** A message read tallies them —
  emoji and count, a skin-tone variant counting as its own — and names nobody.
  Who reacted is a call per message, so it is asked for only where a card draws
  their faces, which is a reaction row: its own row names just the first of
  them.

## Parsing Slack's answers

An MCP answer is prose, not JSON, so every step that reads one parses text — and
two things have already bitten:

- **`\s` crosses newlines.** In a line-oriented pattern it is the wrong class:
  an empty field like `Title: ` will skip the newline and capture the *next*
  line's text, which is how a job title once became somebody's email address.
  Use `[ \t]` and require the value on the same line.
- **The answer shape is not stable.** `slack_search_users` returns numbered rows
  in `concise` and labelled blocks by default; both are parsed, and an answer
  yielding no rows is an error rather than a silent zero, so a third shape
  announces itself instead of quietly emptying the index.
- **An answer about messages prints more than the messages.** After a
  message's own text, the MCP prints its trailers — `Thread:`, `Reactions:`,
  `Files:` — and then any link preview or forward, as lines of text: a
  preview's title after `App notification from … (url):` or `Attachment:`, a
  picture as a bare link after `images` or after an icon's name, each button
  by name, and a forward with an instruction for reading the original. The
  trailers become the message's fields, its files among them; a preview keeps
  its title and details and loses the lines that only lay it out; a forward
  keeps who sent it, linked. In a person's message this starts only at a
  preview's first line, so a line they wrote ending in "button" stays. An
  app's message is all preview, so there it applies throughout.

## Requirements

Bun (pinned in `mise.toml`) and the collector's own Chrome on `127.0.0.1:9225` —
9225 because the daily browser squats 9222 and listens there without serving,
and 9223 belongs to the Chrome of topic_overview. `bun run browser` starts it,
on the Activity feed, or says it is already up. Its profile,
`~/.cache/chrome-devtools-mcp/chrome-profile`, holds the workspace's login and
must never be deleted.
