/* 더제이수 톡 직원 앱 — 설치용 서비스워커.
   캐시하지 않고 항상 최신 파일을 그대로 받아요(수정 사항이 바로 반영되도록). */
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', function () { /* 네트워크 그대로 사용 */ });

/* 알림을 누르면 앱 창을 앞으로 + 그 상담 열기 */
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var cid = (e.notification.data && e.notification.data.cid) || '';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    var staff = list.filter(function (c) { return /\/talk\/(index\.html)?(\?|#|$)/.test(c.url); });
    if (staff.length) {
      var w = staff[0];
      w.postMessage({ type: 'jt-open', cid: cid });
      return w.focus().catch(function () {});
    }
    return self.clients.openWindow('./index.html' + (cid ? '?c=' + encodeURIComponent(cid) : ''));
  }));
});
