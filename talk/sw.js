/* 더제이수 톡 직원 앱 — 설치용 서비스워커.
   캐시하지 않고 항상 최신 파일을 그대로 받아요(수정 사항이 바로 반영되도록). */
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', function () { /* 네트워크 그대로 사용 */ });

/* 알림을 누르면 앱 창을 앞으로 */
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) { if (/index\.html|\/talk\/?$/.test(list[i].url)) return list[i].focus(); }
    return self.clients.openWindow('./index.html');
  }));
});
