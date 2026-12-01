// Runs inside the browser, not in Bun. The debug protocol evaluates an
// expression in the page's own context, so this file is injected as text once
// and its functions are called afterwards:
//
//   JSON.stringify(__activity.read())  -> { rows: [{…}] }
//   JSON.stringify(__activity.html())  -> { at, tab, empty, rows: [{ key, html }] }
//   JSON.stringify(__activity.scroll()) -> { end }
//
// It reads why a row is in the feed and whom it names, never the message text —
// that is what the MCP answers. `capture()` hands back each row's markup so the
// same reading can be repeated with no Slack in front of it.
(() => {
  const ROW = '[data-qa="activity-item-container"]';

  /** Slack's own code for why a row is in the feed, in our names. */
  const REASON = {
    at_user: "mention.direct",
    at_user_group: "mention.group",
    at_channel: "mention.broadcast",
    thread_v2: "reply.thread",
    message_reaction: "reaction",
    internal_channel_invite: "channel.invitation",
    saved_reminder: "reminder",
    dm: "dm.user",
    channel: "channel.post",
    bot_dm_bundle: "dm.app",
  };

  /** A sender's id exists nowhere but inside their picture's URL. Neither the
   *  team nor the hash is constrained: a guest's picture carries their own
   *  workspace's team id, and a Slack-drawn avatar's hash begins with a letter. */
  const AVATAR = /\/(T[A-Z0-9]+)-([UBW][A-Z0-9]+)-([a-z0-9]+)-(\d+)/;

  /** The row's key: `<type>-<conversation>[-<ts>[-<thread ts>]]`, or a
   *  reminder's own shape. Types differ in what their ts means, so this reports
   *  the key as it reads and read() interprets it. */
  function key(raw) {
    let m;
    if ((m = raw.match(/^saved_reminder\.(\d+)\.\d+\.(\d{10})(\d{6})$/)))
      return { type: "saved_reminder", reminder: m[1], ts: m[2] + "." + m[3] };
    if ((m = raw.match(/^(.+?)-([CDG][A-Z0-9]+)-(\d{10}\.\d{6})(?:-(\d{10}\.\d{6}))?$/)))
      return { type: m[1], conversation: m[2], ts: m[3], threadTs: m[4] || null };
    // A key with no ts names a conversation rather than a message: a DM, a
    // channel post, an app's bundle. Parsing them keeps "unparsed" meaning
    // "this does not look like a key" rather than "this type has no ts".
    if ((m = raw.match(/^(.+?)-([CDG][A-Z0-9]+)$/))) return { type: m[1], conversation: m[2] };
    return null;
  }

  const text = (el) => (el ? (el.innerText || "").replace(/\s+/g, " ").trim() || null : null);

  window.__activity = {
    read() {
      const rows = [...document.querySelectorAll(ROW)].map((r, index) => {
        const owner = r.querySelector("[aria-owns]");
        const raw = owner ? owner.getAttribute("aria-owns").replace(/^select-item-action-/, "") : null;
        // Slack draws an older stamp twice, wide and narrow, and its stylesheet
        // hides one. Markup read back without that stylesheet shows both, so
        // the wide one is taken where there is one.
        const at = r.querySelector('[class*="activity_row_content__timestamp"]');
        const stamp = text((at && at.querySelector('[class*="timestamp_variant_wide"]')) || at);
        if (!raw) return { index, raw: null, stamp, error: "no key on the row" };
        const k = key(raw);
        if (!k) return { index, raw, stamp, error: "the key does not parse" };

        // The picture in the sender's slot is the actor's. Every other image in
        // the row belongs to somebody else: an emoji, or a mention in the text.
        const slot = r.querySelector('[class*="avatar_and_icon"]');
        const img = slot ? slot.querySelector("img") : null;
        const icon = slot ? slot.querySelector("[data-qa]") : null;
        const src = img ? img.getAttribute("src") : null;
        const m = src ? src.match(AVATAR) : null;

        // The destination tag names the conversation for the rows whose key
        // does not — a reminder's key carries no conversation at all. It also
        // says what the conversation is: a channel is drawn as an entity with
        // its id and an icon, `lock-filled` where it is private; a group DM as
        // its members' names in plain text; a DM, and an invitation, with no
        // tag at all.
        const tag = r.querySelector('[class*="destination_tag"]');
        const dest = tag ? tag.querySelector("[data-channel-id]") : null;
        const typeIcon = dest ? dest.querySelector("[data-inline-channel-type-icon]") : null;
        const typeOf = typeIcon ? typeIcon.getAttribute("data-inline-channel-type-icon") : null;

        // A thread row's only ts is the thread's root, so it names no message
        // of its own; the reply that put the row here has to be fetched.
        const threadRow = k.type === "thread_v2";
        return {
          index,
          raw,
          stamp,
          type: k.type,
          reason: REASON[k.type] || null,
          conversation: {
            id: k.conversation || (dest ? dest.getAttribute("data-channel-id") : null),
            name: dest ? text(dest) : text(tag),
            kind: dest ? "channel" : tag ? "group_dm" : null,
            private: typeOf === "lock-filled" ? true : typeOf === "channel" ? false : null,
          },
          ts: threadRow ? null : k.ts || null,
          thread_ts: threadRow ? k.ts || null : k.threadTs || null,
          reminder: k.reminder || null,
          sender: {
            label: text(r.querySelector('[class*="sender_name"]')),
            id: m ? m[2] : null,
            avatar: src,
          },
          // The row's own rendering of the message, truncated by Slack. Two of
          // them on a thread row: the parent, then the reply that put the row
          // here. It is not the message — a mention renders as a display name
          // and a huddle notice as a sentence Slack composes — so it serves
          // only to point a later lookup at the right message.
          preview: [...r.querySelectorAll('[data-qa="activity-item-message"]')].map((e) =>
            (e.innerText || "").replace(/\s+/g, " ").trim(),
          ),
          // Slack's own icon for the row, which classifies rows the key cannot:
          // a huddle notice draws `slack_kit_icon` and no picture at all.
          icon: icon ? icon.getAttribute("data-qa") : null,
          // A group mention is drawn with its handle, under one of two
          // attributes and sometimes only one, so both are read. The message
          // read gives the id alone, which makes the feed the only source.
          groups: Object.fromEntries([
            ...[...r.querySelectorAll('[data-stringify-id^="S"][data-stringify-label]')].map((e) => [
              e.getAttribute("data-stringify-id"),
              e.getAttribute("data-stringify-label"),
            ]),
            ...[...r.querySelectorAll("[data-user-group-id]")].map((e) => [
              e.getAttribute("data-user-group-id"),
              text(e),
            ]),
          ].filter(([id, handle]) => id && handle && handle.startsWith("@"))),
          // Slack draws every emoji as an image whose alt carries its name, so
          // a row hands over name -> URL for free. It is the only source there
          // is: the search confirms a name exists and returns no URL, and the
          // hash in the URL cannot be guessed.
          emoji: Object.fromEntries(
            [...r.querySelectorAll('img[alt^=":"]')]
              .map((i) => [i.getAttribute("alt").replace(/^:|:$/g, ""), i.getAttribute("src")])
              .filter(([name, url]) => name && url),
          ),
        };
      });
      return { rows };
    },

    /** Every row's markup, which is what a reading is made from. The feed is a
     *  virtualized list, so this is only the rows drawn right now, each with
     *  its key; a sweep gathers them across scrolls.
     *
     *  `tab` is the feed's tab that is selected: every tab but All shows only
     *  part of the feed. `empty` says Slack draws the feed as "All caught up",
     *  a list item of its own keyed `empty_state`, which is what tells a feed
     *  with nothing on it from one that has not drawn yet. */
    html() {
      const tab = document.querySelector('[data-qa^="activity-saved-view-tab"][aria-selected="true"]');
      return {
        at: new Date().toISOString(),
        tab: tab ? tab.getAttribute("data-qa") : null,
        empty: !!document.querySelector('[data-item-key="empty_state"]'),
        rows: [...document.querySelectorAll(ROW)].map((r) => {
          const owner = r.querySelector("[aria-owns]");
          return { key: owner ? owner.getAttribute("aria-owns") : null, html: r.outerHTML };
        }),
      };
    },

    /** Move the feed down by most of a screen, so the rows below are drawn.
     *  `end` says the feed was already at its bottom before this scroll. */
    scroll() {
      const row = document.querySelector(ROW);
      const feed = row ? row.closest('[data-qa="slack_kit_scrollbar"]') : null;
      if (!feed) return { end: true };
      const end = feed.scrollTop + feed.clientHeight >= feed.scrollHeight - 4;
      feed.scrollTop += Math.floor(feed.clientHeight * 0.8);
      return { end };
    },

    /** Whether the browser shows this tab. Slack loads no more of the feed in
     *  a tab it does not, so a sweep there would read only part of it. */
    visible() {
      return { visible: document.visibilityState === "visible" };
    },

    /** Back to the newest row, where Slack keeps the feed. */
    top() {
      const row = document.querySelector(ROW);
      const feed = row ? row.closest('[data-qa="slack_kit_scrollbar"]') : null;
      if (feed) feed.scrollTop = 0;
      return { top: true };
    },

    /** Put that markup back into a blank page, so read() has rows to read. */
    restore(html) {
      document.body.innerHTML = html;
      return { rows: document.querySelectorAll(ROW).length };
    },
  };
  return JSON.stringify("installed");
})()
