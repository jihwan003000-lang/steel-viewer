// I-QMAX 시범운영판의 서비스 워커(브라우저 뒤에서 도는 작은 프로그램). 두 가지 일을 한다.
//  1) 오프라인: 화면 파일을 기기에 받아 두어 통신이 안 되는 곳(지하층)에서도 앱이 열리게 한다.
//  2) 푸시 알림: 화면이 꺼져 있어도 알림을 띄운다.
// BUILD 값은 빌드할 때마다 바뀌어, 새로 올리면 받아 둔 파일도 새것으로 바뀐다.
const BUILD = '6e1da58b-2807ad1f';
const CACHE = 'iq-off-' + BUILD;
const SCOPE = self.registration.scope;

/** 화면 문서를 받아 두는 이름 */
const PAGE = SCOPE + '__page__';

// 다른 주소로 넘겨받은(redirect) 응답은 화면 문서로 바로 쓸 수 없어, 내용만 옮긴 새 응답으로 바꾼다.
async function plain(res) {
  if (!res.redirected) return res;
  return new Response(await res.blob(), { status: res.status, statusText: res.statusText, headers: res.headers });
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      const list = await fetch(SCOPE + 'precache.json', { cache: 'no-store' }).then((r) => r.json()).catch(() => []);
      await fetch(SCOPE, { cache: 'no-store' })
        .then(async (res) => (res.ok ? cache.put(PAGE, await plain(res)) : null))
        .catch(() => null);
      // 한꺼번에 받다가 하나가 실패해도 나머지는 받아 둔다.
      for (let i = 0; i < list.length; i += 6) {
        await Promise.all(
          list.slice(i, i + 6).map((file) =>
            fetch(SCOPE + file, { cache: 'no-store' })
              .then(async (res) => (res.ok ? cache.put(SCOPE + file, await plain(res)) : null))
              .catch(() => null)
          )
        );
      }
    })()
  );
});

/** 예전 판의 저장본을 지운다. */
function dropOld() {
  return caches
    .keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('iq-off-') && k !== CACHE).map((k) => caches.delete(k))));
}

// 새 판이 올라와도 예전 판의 저장본은 바로 지우지 않는다. 열려 있는 화면은 아직 예전 판이라,
// 지워 버리면 통신이 안 되는 곳에서 아직 열어 보지 않은 화면의 파일을 못 찾는다.
// 화면을 새로 열 때(새 판의 화면 문서가 나갈 때) 지운다.
self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || !request.url.startsWith(SCOPE)) return;
  const path = new URL(request.url).pathname;
  if (path.endsWith('/push-sw.js') || path.endsWith('/precache.json')) return;
  const page = request.mode === 'navigate';
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      if (page) {
        // 화면을 새로 여는 것이므로 예전 판의 저장본은 더 필요 없다.
        dropOld();
        // 화면 문서는 통신이 되면 항상 새것을 받고, 4초 안에 안 오면 받아 둔 것을 쓴다.
        const saved = await cache.match(PAGE);
        const fresh = fetch(SCOPE, { cache: 'no-store' }).then(async (res) => {
          if (!res.ok) return res;
          const clean = await plain(res);
          cache.put(PAGE, clean.clone());
          return clean;
        });
        if (!saved) return fresh;
        const wait = new Promise((done) => setTimeout(() => done(null), 4000));
        try {
          const res = await Promise.race([fresh, wait]);
          if (res && res.ok) return res;
        } catch (e) {
          // 통신이 안 됨
        }
        fresh.catch(() => {});
        return saved;
      }
      // 나머지 파일은 이름에 내용 번호가 붙어 있어 받아 둔 것을 그대로 써도 된다.
      // (열려 있는 화면이 예전 판이면 예전 판의 저장본에서도 찾는다.)
      const hit = (await cache.match(request.url)) || (await caches.match(request.url));
      if (hit) return hit;
      const res = await fetch(request);
      if (res.ok && !res.redirected) cache.put(request.url, res.clone());
      return res;
    })()
  );
});

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch (e) {
    payload = {};
  }
  const note = payload.notification || {};
  const link = (payload.fcmOptions && payload.fcmOptions.link) || (payload.data && payload.data.link) || SCOPE;
  event.waitUntil(
    self.registration.showNotification(note.title || 'I-QMAX', {
      body: note.body || '',
      icon: SCOPE + 'icon.png',
      data: { link },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const link = (event.notification.data && event.notification.data.link) || SCOPE;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const client of list) if (client.url.startsWith(SCOPE)) return client.focus();
      return self.clients.openWindow(link);
    })
  );
});
