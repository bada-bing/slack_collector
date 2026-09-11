---
name: seed-users
description: Refresh the Slack user index — avatars from the People directory, profile attributes from user search, joined into one table. On demand, monthly or so, never as part of a collection run.
model: sonnet
effort: medium
---

# Seed the user index

The index answers "who is `U0EXAMPLE`" for every tool that meets a Slack id.
Seeding is rare and deliberate, so take the checkable route every time: nothing
waits on this.

## Before anything

`.env` names the workspace (`SLACK_WORKSPACE`) and the browser's debug address (`SLACK_CDP`). That
browser must be up with the workspace's **People directory** open, sorted **A to
Z**. Check it with `curl -s $SLACK_CDP/json/version`, never with `pgrep`.
The sort is not decoration — it is what makes coverage checkable at the end.

## 1. Avatars — a script, not you

```sh
bun run fetch-avatars
```

It reads id, display name and avatar URL off the rendered cards, clicks through
the directory's pagination, and returns the page it started on. Read its three
lines:

- **the count** — compare it against the last run's
- **the initials span** — `A … Y` means the sweep was complete; `A … J` means it
  stopped after one page, so say so rather than carrying on
- **a page whose images never loaded** — the cards lazy-load, so a page read too
  early reports people as having no picture. It waits for them; if it reports one
  unsettled, the count is a floor and the run should be repeated

Never retype an avatar URL. They carry unguessable hashes, a mistyped character
is a broken avatar forever, and there are a hundred of them.

## 2. Attributes — your calls, the script's parsing

Slack's user search only reaches us through an MCP tool, which no program can
call — so **you** call it, yourself, in this session, now. Nobody else is going
to: printing the commands for a human to run leaves the index a third built,
and the run will still exit successfully.

Call the tool, then pipe its answer in **unread**:

```sh
<the raw slack_search_users result> | bun run add-attributes
```

Your whole job is a copy. Do not restructure, summarise or tidy it — `add-attributes`
appends the answer to `data/search-raw.txt` and re-derives `data/attributes.json`
from the whole file, so absorbing the same page twice changes nothing and a
parser fixed later can be re-run without spending a call. It prints the count
and the next cursor; feed that cursor back until it says there are no further
pages.

**Search by mail domain, one domain at a time**, working through
`data/domains.json`. `keywords` are AND'd, so a query naming several people means
"matches all of them", which is nobody:

```
slack_search_users query="<domain>" keywords=["<domain>"] limit=20 response_format="concise"
```

Every domain in that file is needed: a workspace spans several, and some are
aliases that reach only part of it. `concise` is worth passing — both answer
shapes parse, but the concise one costs a fraction of the context.

**When a lookup turns up a domain that is not in `data/domains.json`, add it**,
with a line saying how many people it found. That file is the memory of this
step; without it every run rediscovers the same domains by hand.

## 3. Join — a script

```sh
bun run build-users
```

It joins on user id, writes `data/users.json`, and reports the thing that matters
more than the file: **who has an avatar but no attributes.**

**Then run `bun run build-users` again.** Each lookup closes part of the list,
so the loop is: join, look up who is left, join again — until nobody is left.
Nothing else tells you when to stop.

That list is self-guiding. Take one name from it, search that name directly,
read the address that comes back, and you have found a domain nobody has
queried. Add it to `data/domains.json`, query it, and repeat.

## 4. Whoever is left — one profile read each

`build-users` names the people in the directory with no profile. Two kinds are left
there, and they need different things:

- **findable by name.** Search the name itself (`query="<surname>"`); the row
  that comes back carries an address, and its domain then sweeps up everyone
  else sharing it. Add that domain to `data/domains.json` and search it.
- **absent from the search index entirely.** No name query reaches them. Read
  the profile by id instead, which works from an id alone:

  ```
  slack_read_user_profile user_id="<id from the report>"
  ```

  Pipe that answer through `bun run add-attributes` as well — it takes a single
  profile the same way it takes a page. **Do not** add a domain learned this way
  to `data/domains.json`: these people are missing from the search index, so
  querying their domain returns nothing.

## What to report back

How many people, and the initials span as the coverage check. Then both gaps the
join reports: who is still to look up, and who has no avatar looked for. Then
any name the two halves spell differently, and any page whose images never
drew. Not the table.

## Two things that are not gaps

- **A guest appears in the directory, with an avatar, but may be missing from the
  search index.** No name or domain query reaches them; only a profile read on
  their id does, which is step 4. Two such people is a normal end state.
- **Somebody on Slack's default image has no per-user avatar URL.** "No picture"
  is the true answer for them, not a miss — the sweep still records them, taking
  their id from elsewhere on the card.

## The rule that keeps the index honest

Nothing renders from it. A card always draws the name that came with the
message; the index answers lookups. A wrong name you never look at is the one
failure a timestamp cannot catch — which is why every record carries `seen`, and
why an avatar or a name that looks wrong is worth a re-run rather than a shrug.
