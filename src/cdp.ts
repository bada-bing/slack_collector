// The only file that knows about WebSockets and ports. Everything else asks it
// to evaluate something in a page.

/** Where the collector's browser listens. In .env, since it is per machine. */
const cdp = Bun.env.SLACK_CDP;
if (!cdp) throw new Error("SLACK_CDP is not set — see .env in the README");

export type Page = {
  evaluate: (expression: string) => Promise<unknown>;
  /** Make the tab the one shown in its window. Chrome holds back a tab in the
   *  background, and Slack then draws no more of a list as it is scrolled. */
  front: () => Promise<void>;
  close: () => void;
};

/** Open a page of our own and attach to it, closing it on `close()`. For
 *  looking at something without disturbing the tab in front of you — though
 *  Slack's client reuses one tab, so a Slack URL will move it.
 *
 *  `background` opens the tab behind the one shown, which leaves the browser
 *  where it is: a tab opened the plain way is shown, and showing it brings
 *  Chrome in front of whatever is being worked in. A page behind another is
 *  held back, so it is for a page that is only evaluated in, never scrolled. */
attach.open = async function (url: string, { background = false } = {}): Promise<Page> {
  const opened = background
    ? await createBehind(url)
    : await (await fetch(`${cdp}/json/new?${encodeURIComponent(url)}`, { method: "PUT" })).json();
  const page = await attach((u, id) => (background ? id === opened.id : u === opened.url || u.startsWith(url)));
  const close = page.close;
  return { ...page, close: () => { close(); void fetch(`${cdp}/json/close/${opened.id}`); } };
};

/** A new tab behind the one shown. The HTTP endpoint cannot ask for that. */
async function createBehind(url: string): Promise<{ id: string }> {
  const browser = await (await fetch(`${cdp}/json/version`)).json();
  const bus = new WebSocket(browser.webSocketDebuggerUrl);
  await new Promise((ok) => (bus.onopen = ok));
  const answer = new Promise<any>((ok) => (bus.onmessage = (m) => ok(JSON.parse(m.data as string))));
  bus.send(JSON.stringify({ id: 1, method: "Target.createTarget", params: { url, background: true } }));
  const { result, error } = await answer;
  bus.close();
  if (!result?.targetId) throw new Error(`no tab opened for ${url}: ${JSON.stringify(error)}`);
  return { id: result.targetId };
}

/** Attach to a tab whose URL matches, and evaluate in it. `match` is checked
 *  against the URL, so the caller says which page it means rather than trusting
 *  tab order — two clients disagree about order, and it has bitten before. */
export async function attach(match: (url: string, id: string) => boolean): Promise<Page> {
  const browser = await (await fetch(`${cdp}/json/version`)).json();
  const tabs = await (await fetch(`${cdp}/json`)).json();
  const tab = tabs.find((t: any) => t.type === "page" && match(t.url, t.id));
  if (!tab) throw new Error(`no matching tab on ${cdp} — is the page open?`);

  const bus = new WebSocket(browser.webSocketDebuggerUrl);
  await new Promise((ok) => (bus.onopen = ok));
  let next = 0;
  const pending = new Map<number, (v: any) => void>();
  bus.onmessage = (m) => {
    const msg = JSON.parse(m.data as string);
    if (msg.id && pending.has(msg.id)) pending.get(msg.id)!(msg);
  };
  const send = (method: string, params: unknown = {}, sessionId?: string) =>
    new Promise<any>((ok) => {
      const id = ++next;
      pending.set(id, ok);
      bus.send(JSON.stringify({ id, method, params, sessionId }));
    });

  const { result } = await send("Target.attachToTarget", { targetId: tab.id, flatten: true });
  const sessionId = result.sessionId;

  return {
    async evaluate(expression: string) {
      const res = await send("Runtime.evaluate", { expression, returnByValue: true }, sessionId);
      if (res.result?.exceptionDetails) {
        throw new Error("in the page: " + JSON.stringify(res.result.exceptionDetails).slice(0, 300));
      }
      const value = res.result?.result?.value;
      if (value === undefined) throw new Error("the page returned nothing");
      return typeof value === "string" ? JSON.parse(value) : value;
    },
    async front() {
      await send("Page.bringToFront", {}, sessionId);
    },
    close: () => bus.close(),
  };
}
