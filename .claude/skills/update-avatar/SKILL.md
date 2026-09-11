---
name: update-avatar
description: Replace one person's picture in the user index, without touching anyone else. Their name, email and title are not touched — this is the avatar only.
model: sonnet
effort: medium
---

# Update one person's picture

For when somebody's picture has changed and the index still shows the old one.
It updates **the avatar and nothing else**: name, email and title are left as
they are.

You are given a person — an id, or a name to look up in `data/users.json`.

## 1. Find the conversation that draws them

A picture can only be read off a page where the person is drawn, and their DM
with Miki is such a page. Its id is not the user id; get it from the header of a
read of that DM:

```
slack_read_channel(channel_id="<user id>", limit=1)
  → "Channel: DM (DV9T3E8NQ)"      ← the conversation id
```

Two things to know before you make that call:

- **it marks that DM read.** For a conversation Miki has not read yet, ask
  first rather than consuming it.
- **a person he has never messaged may have no DM at all.** If the call returns
  nothing, say so and stop — do not go looking for another page.

## 2. Read the picture

```sh
bun run update-avatar <user id> <conversation id>
```

It opens that conversation, waits for it to settle, and takes the image whose
URL carries the user id. It answers one of three ways:

- `unchanged` — the same picture. The size in the URL is not part of the
  identity; the hash before it is, and one size is stored whatever size it was
  read at
- `changed` — a different picture, printing the old URL and the new one
- an error naming what it saw, if no image on that page carries that id

**Slackbot is the exception.** Its URL carries no id at all, so add
`--sender Slackbot` — the picture is then taken from messages whose sender is
Slackbot, and any image carrying somebody else's id is refused. Nobody else
needs that flag.

## 3. Rebuild the table, if the picture changed

```sh
bun run build-users      # only after a `changed`
```

`update-avatar` writes only the half the person lives in — `data/avatars.json`
for a member of the People directory, `data/unlisted.json` for an app or
Slackbot. `data/users.json` is derived from those, so it is stale until this
runs — and after an `unchanged` there is nothing to rebuild, so skip it.

## What to report back

Whether the picture changed, and both URLs if it did. Then the line
`build-users` prints, so Miki can see the table was rebuilt and nothing else
moved.
