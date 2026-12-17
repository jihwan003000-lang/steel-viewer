/* 3D 현황 오프라인용: 화면 파일을 기기에 저장해 신호가 없어도 열리게 한다.
   신호가 있으면 항상 새 파일을 먼저 받고, 5초 안에 응답이 없을 때만 저장본을 쓴다. */
const C = "sv-off-1";
const BASE = new URL("./", self.location).pathname;
const FILES = ["index.html", "exceljs.min.js", "weld.html", "weld/weld.json", "insp-form.xlsx"];
const rel = u => { let p = new URL(u).pathname; if (!p.startsWith(BASE)) return null; p = p.slice(BASE.length); return p === "" ? "index.html" : p; };
const key = r => new Request(BASE + r);
async function put(r, res) { if (res && res.status === 200) { const c = await caches.open(C); await c.put(key(r), res); } }
self.addEventListener("install", e => {
  self.skipWaiting();
  e.waitUntil(Promise.all(FILES.map(f => fetch(BASE + f).then(res => put(f, res)).catch(() => {}))));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("sv-off-") && k !== C).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const q = e.request;
  if (q.method !== "GET" || new URL(q.url).origin !== self.location.origin) return;
  const r = rel(q.url);
  if (!r || !FILES.includes(r)) return;
  e.respondWith((async () => {
    const hit = await caches.match(key(r));
    const net = fetch(q).then(res => { if (res.status === 200) e.waitUntil(put(r, res.clone())); return res; });
    if (!hit) return net;
    const wait = new Promise(ok => setTimeout(() => ok(null), 5000));
    try { const res = await Promise.race([net, wait]); if (res && res.status === 200) return res; } catch (x) {}
    net.catch(() => {});
    return hit;
  })());
});
