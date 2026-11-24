// Web push for hydro-core (plan 4). Pulled into the generated service worker with importScripts.
// Payload: { title, body, url, tag, actions?: [{ action, title, post, body }] }.

self.addEventListener("push", (event) => {
  const m = event.data ? event.data.json() : {};
  const actions = m.actions || [];
  event.waitUntil(
    self.registration.showNotification(m.title || "hydro-core", {
      body: m.body || "",
      tag: m.tag,
      icon: "/icons/icon-192.png",
      data: { url: m.url || "/", actions },
      actions: actions.map((a) => ({ action: a.action, title: a.title })),
    }),
  );
});

async function openApp(url) {
  const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const win = open.find((c) => new URL(c.url).origin === self.location.origin);
  if (win) {
    await win.focus();
    // navigate() refuses windows this worker doesn't control; open a new one then.
    try {
      return await win.navigate(url);
    } catch {
      // fall through
    }
  }
  return self.clients.openWindow(url);
}

async function runAction(action, url) {
  try {
    const res = await fetch(action.post, {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(action.body),
    });
    // Logged out, already done, …: the app shows what happened.
    if (!res.ok) await openApp(url);
  } catch {
    await openApp(url);
  }
}

self.addEventListener("notificationclick", (event) => {
  const data = event.notification.data || {};
  event.notification.close();
  const action = (data.actions || []).find((a) => a.action === event.action);
  event.waitUntil(action ? runAction(action, data.url) : openApp(data.url || "/"));
});

// The browser replaced this device's subscription (expiry, key rotation): move the device to the new one so it
// keeps its name and topics. Needs a signed-in session; if that fails, turning push on again in Settings fixes it.
async function resubscribe(event) {
  const old = event.oldSubscription;
  if (!old) return;
  const sub = event.newSubscription || (await self.registration.pushManager.subscribe(old.options));
  const json = sub.toJSON();
  await fetch("/api/notify/push/resubscribe", {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      old_endpoint: old.endpoint,
      endpoint: json.endpoint,
      keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
    }),
  });
}

self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(resubscribe(event).catch(() => {}));
});
