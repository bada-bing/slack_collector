# slack_collector

Turns a window of the Slack Activity feed into action items, and never writes to
Slack. Built incrementally; the prototype it grew out of lives in
`action_item_triage/collectors/slack/`.

## What is here now

Seeding the user index — the roster of who is who in the workspace.

```sh
bun run fetch-avatars     # the People directory in the browser -> data/avatars.json
… | bun run add-profiles  # one raw user-search answer -> data/profiles.{jsonl,json}
bun run build-users         # both -> data/users.json, and a report
```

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

Before that, write `.env` — the workspace and the browser's debug address — and
have that browser open the workspace's **People directory**, sorted A to Z:

```sh
SLACK_WORKSPACE=https://app.slack.com/client/<TEAM>
SLACK_CDP=http://127.0.0.1:9223
```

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

## Requirements

Bun (pinned in `mise.toml`) and the collector's own Chrome on
`127.0.0.1:9223` — 9223 because the daily browser squats 9222 and listens there
without serving.
