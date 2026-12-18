// I-QMAX 시범운영판 푸시 알림: 화면이 꺼져 있어도 알림을 띄우는 작은 프로그램(서비스 워커).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch (e) {
    payload = {};
  }
  const note = payload.notification || {};
  const link = (payload.fcmOptions && payload.fcmOptions.link) || (payload.data && payload.data.link) || self.registration.scope;
  event.waitUntil(
    self.registration.showNotification(note.title || 'I-QMAX', {
      body: note.body || '',
      icon: self.registration.scope + 'icon.png',
      data: { link },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const link = (event.notification.data && event.notification.data.link) || self.registration.scope;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const client of list) if (client.url.startsWith(self.registration.scope)) return client.focus();
      return self.clients.openWindow(link);
    })
  );
});
