// Runs inside the browser, not in Bun. The debug protocol evaluates an
// expression in the page's own context, so this file is injected as text once
// and its functions are called afterwards:
//
//   JSON.stringify(__directory.read())   -> { people: [{id, avatar, display}], page }
//   JSON.stringify(__directory.draw())   -> { done, drawn, cards }   scrolls one step
//   JSON.stringify(__directory.top())    -> back to the top of the list
//   JSON.stringify(__directory.next())   -> { turned }               next page
//   JSON.stringify(__directory.goTo(1))  -> { clicked }              a numbered page
//
// It lives in its own file so it stays readable JavaScript: one level of
// escaping, and a regex that a tool can see.
(() => {
  const CARD = '[data-qa="browse_page_member"]';
  const NAME = '[data-qa="browse_page_member_card_entity__name_text"]';
  const NAME_FALLBACK = '[data-qa="browse_page_member_card_entity_name"]';

  /** The user id and the picture come out of one URL: `T0TEAM-U0USER-<hash>-192`. */
  const AVATAR = /\/(T[A-Z0-9]+)-([UBW][A-Z0-9]+)-([a-z0-9]+)-(\d+)/;

  const list = () =>
    [...document.querySelectorAll("div")]
      .filter((e) => e.scrollHeight > e.clientHeight + 50 && e.clientHeight > 200)
      .at(-1);

  window.__directory = {
    read() {
      const people = [...document.querySelectorAll(CARD)].map((card) => {
        const img = card.querySelector('img[src*="ca.slack-edge"]');
        const m = img && img.getAttribute("src").match(AVATAR);
        const name = card.querySelector(NAME) || card.querySelector(NAME_FALLBACK);
        return {
          id: m ? m[2] : null,
          avatar: img ? img.getAttribute("src") : null,
          display: name ? (name.innerText || "").trim() : null,
        };
      });
      const here = document.querySelector('[data-qa^="c-pagination_page_btn_"][aria-current]');
      return { people, page: here ? here.textContent.trim() : null };
    },

    /** One step down, reporting how much of the page has drawn. A card draws its
     *  picture only once it has been on screen, and the id lives in that
     *  picture's URL — so an undrawn card is a person with no identity. */
    draw() {
      const l = list();
      if (!l) return { done: true, drawn: 0, cards: 0 };
      const cards = [...document.querySelectorAll(CARD)];
      const drawn = cards.filter((c) => c.querySelector('img[src*="ca.slack-edge"]')).length;
      const atBottom = l.scrollTop + l.clientHeight >= l.scrollHeight - 4;
      if (!atBottom) l.scrollTop += l.clientHeight * 0.5;
      return { done: atBottom && drawn === cards.length, drawn, cards: cards.length };
    },

    top() {
      const l = list();
      if (l) l.scrollTop = 0;
      return { top: true };
    },

    /** The directory paginates in fixed pages of fifty: scrolling reaches the
     *  end of one and never asks for the next. A disabled button is the end. */
    next() {
      const b = document.querySelector('[data-qa="c-pagination_forward_btn"]');
      if (!b) return { turned: false, why: "no next-page button" };
      if (b.disabled || b.getAttribute("aria-disabled") === "true")
        return { turned: false, why: "last page" };
      b.click();
      return { turned: true };
    },

    goTo(n) {
      const b = document.querySelector(`[data-qa="c-pagination_page_btn_${n}"]`);
      if (b) b.click();
      return { clicked: !!b };
    },
  };
  return JSON.stringify("installed");
})()
