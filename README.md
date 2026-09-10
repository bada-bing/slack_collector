# slack_collector

Turns a window of the Slack Activity feed into action items, and never writes to
Slack. Built incrementally; the prototype it grew out of lives in
`action_item_triage/collectors/slack/`.

## What is here now

Seeding the user index — the roster of who is who in the workspace.

```sh
bun run faces     # the People directory in Chrome -> data/faces.json
… | bun run absorb  # a raw slack_search_users page -> data/profiles.jsonl
bun run merge      # both -> data/users.json, and a report
```

`.claude/skills/seed-users/` holds the procedure a session follows.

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

## Requirements

Bun (pinned in `mise.toml`) and the collector's own Chrome on
`127.0.0.1:9223` — 9223 because the daily browser squats 9222 and listens there
without serving.
