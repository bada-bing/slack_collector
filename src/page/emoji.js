// Read the workspace's own emoji off Slack's Customize page, where each row
// draws the image beside its name. Injected by fetch-emoji.ts; nothing here
// leaves the page but names and URLs.
//
// The list is virtualised inside one scroller, so a read only ever sees the
// rows drawn at that moment: the caller reads, scrolls, and reads again.

window.__emoji = {
  /** Every emoji drawn right now. An alias to a standard emoji is hosted
   *  elsewhere than the workspace's own uploads, so both hosts count. */
  read() {
    const images = [...document.querySelectorAll("img")].filter((i) =>
      /emoji\.slack-edge\.com|production-standard-emoji-assets/.test(i.src),
    );
    return { emoji: images.map((i) => [i.alt, i.src]).filter(([name]) => name) };
  },

  /** Advance by most of a screen, and say where that left us. Scrolling by less
   *  than a screen is what keeps a row from passing undrawn. */
  scroll() {
    const list = document.querySelector(".c-scrollbar__hider");
    if (!list) return { top: 0, end: true };
    const before = list.scrollTop;
    list.scrollTop += list.clientHeight * 0.7;
    return { top: list.scrollTop, end: list.scrollTop === before };
  },
};
