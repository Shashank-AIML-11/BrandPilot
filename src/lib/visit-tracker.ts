/**
 * Cookie-free visit tracker (browser only). Counts a page view and the time the page is actually in view.
 * Visitor id lives in localStorage, session id in sessionStorage; both are random and carry no personal data.
 * Respects "Do Not Track". Copy of this file is used by the landing site.
 */
export type TrackSite = "landing" | "app";

const uuid = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}-${Math.random().toString(16).slice(2)}`;

function stored(store: Storage | null, key: string): string {
  try {
    let v = store?.getItem(key) ?? "";
    if (!v) {
      v = uuid();
      store?.setItem(key, v);
    }
    return v;
  } catch {
    return uuid();
  }
}

let current: { id: string; started: number; shown: number; visibleSince: number | null; timer: number | null } | null = null;
let boundEndpoint = "";
let boundSite: TrackSite = "app";

function visibleSeconds(): number {
  if (!current) return 0;
  const extra = current.visibleSince ? Date.now() - current.visibleSince : 0;
  return Math.round((current.shown + extra) / 1000);
}

function send(type: "view" | "ping", path: string, final = false) {
  if (!current) return;
  const body = JSON.stringify({
    type,
    site: boundSite,
    id: current.id,
    vid: stored(window.localStorage, "loviza_vid"),
    sid: stored(window.sessionStorage, "loviza_sid"),
    path,
    referrer: document.referrer,
    device: /Mobi|Android|iPhone/i.test(navigator.userAgent) ? (/iPad|Tablet/i.test(navigator.userAgent) ? "tablet" : "mobile") : "desktop",
    seconds: visibleSeconds(),
  });
  try {
    if (final && navigator.sendBeacon) {
      navigator.sendBeacon(boundEndpoint, new Blob([body], { type: "text/plain" }));
    } else {
      void fetch(boundEndpoint, { method: "POST", body, keepalive: true, headers: { "Content-Type": "text/plain" } }).catch(() => undefined);
    }
  } catch {
    /* tracking must never break the page */
  }
}

/** Call on first load and on every route change. */
export function trackPageView(site: TrackSite, endpoint: string, path: string) {
  if (typeof window === "undefined") return;
  if (navigator.doNotTrack === "1") return;
  if (current) {
    send("ping", path, true);
    if (current.timer) window.clearInterval(current.timer);
  }
  boundEndpoint = endpoint;
  boundSite = site;
  current = { id: uuid(), started: Date.now(), shown: 0, visibleSince: document.visibilityState === "visible" ? Date.now() : null, timer: null };
  send("view", path);
  current.timer = window.setInterval(() => send("ping", path), 15000);

  if (!(window as unknown as { __lovizaTrack?: boolean }).__lovizaTrack) {
    (window as unknown as { __lovizaTrack?: boolean }).__lovizaTrack = true;
    document.addEventListener("visibilitychange", () => {
      if (!current) return;
      if (document.visibilityState === "hidden") {
        if (current.visibleSince) current.shown += Date.now() - current.visibleSince;
        current.visibleSince = null;
        send("ping", window.location.pathname, true);
      } else {
        current.visibleSince = Date.now();
      }
    });
    window.addEventListener("pagehide", () => send("ping", window.location.pathname, true));
  }
}
