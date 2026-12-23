// Handle document navigation only. No responses, room links, hands, session
// identifiers or API data are stored in a service worker cache.
self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.mode !== "navigate" || new URL(request.url).pathname.startsWith("/api/")) return;
  event.respondWith(fetch(request).catch(() => new Response(`<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Callbreak · Offline</title>
<body style="background:#061f1d;color:#faebc6;font:18px system-ui;text-align:center;padding:10vh 8vw">
<h1>♠ Callbreak</h1><p>You’re offline. Reconnect to open your table.</p>
<a href="" style="display:inline-block;background:#faebc6;color:#061f1d;padding:14px 24px;border-radius:12px">Try again</a></body></html>`,
    { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } })));
});
