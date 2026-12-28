/*
 * 더제이수 리뷰 작성 유도 팝업 (스냅리뷰 설정과 같게)
 * - 배송중 ~ 배송완료 후 30일 안에 아직 리뷰를 안 쓴 상품이 있으면 작은 안내창을 띄움
 * - 24시간에 한 번만 확인·표시
 * - 로그인은 카페24 암호 토큰(getEncryptedMemberId)으로 서버가 확인
 * 사용: 레이아웃에 <script src=".../jsoo-review-nudge.js" data-api="https://jsoo-review.so0474.workers.dev" defer></script>
 */
(function () {
  var me = document.currentScript || document.querySelector('script[src*="jsoo-review-nudge"]');
  var API = (me && me.getAttribute('data-api')) || 'https://jsoo-review.so0474.workers.dev';
  var CLIENT_ID = 'TxaGLjPoPZGrZsMeB9bzYD';
  var KEY = 'jsoo-review-nudge-next';
  var GAP = 24 * 3600e3;

  function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } }
  if (/#review-write/.test(location.hash) || /\/myshop\/order\//.test(location.pathname)) return;
  if (+(store(KEY) || 0) > Date.now()) return;

  function el(tag, attrs, kids) {
    var e = document.createElement(tag);
    for (var k in attrs || {}) {
      if (k === 'text') e.textContent = attrs[k];
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), attrs[k]);
      else e.setAttribute(k, attrs[k]);
    }
    (kids || []).forEach(function (c) { if (c) e.appendChild(c); });
    return e;
  }

  function show(items) {
    var css = '#jr-nudge{position:fixed;right:24px;bottom:104px;z-index:9990;width:320px;background:#fff;border:1px solid #111;font-family:Pretendard,"Apple SD Gothic Neo","Malgun Gothic",sans-serif;color:#111;letter-spacing:.3px;box-sizing:border-box;padding:22px 20px 20px}' +
      '#jr-nudge *{box-sizing:border-box}#jr-nudge h3{font-size:14px;font-weight:600;margin:0 0 4px}#jr-nudge p{font-size:12px;color:#555;margin:0 0 14px;line-height:1.6}' +
      '#jr-nudge .x{position:absolute;top:10px;right:12px;background:none;border:0;font-size:18px;line-height:1;cursor:pointer;color:#111;padding:4px}' +
      '#jr-nudge .it{display:flex;gap:12px;align-items:center;padding:10px 0;border-top:1px solid #e5e5e5}#jr-nudge .it img{width:52px;height:65px;object-fit:cover;flex:0 0 52px;background:#f3f3f3}' +
      '#jr-nudge .nm{flex:1;font-size:12px;line-height:1.5;min-width:0}#jr-nudge .nm span{display:block;color:#888;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
      '#jr-nudge a.go{flex:0 0 auto;display:inline-block;height:30px;line-height:28px;padding:0 12px;border:1px solid #111;font-size:12px;color:#111;text-decoration:none}#jr-nudge a.go:hover{background:#111;color:#fff}' +
      '@media (max-width:640px){#jr-nudge{left:12px;right:12px;bottom:84px;width:auto}}';
    document.head.appendChild(el('style', { text: css }));
    var box = el('div', { id: 'jr-nudge', role: 'dialog', 'aria-label': '리뷰 작성 안내' }, [
      el('button', { type: 'button', class: 'x', 'aria-label': '닫기', text: '×', onclick: function () { box.remove(); } }),
      el('h3', { text: '구매하신 상품, 어떠셨나요?' }),
      el('p', { text: '리뷰를 남겨주시면 적립금을 드려요.' })
    ].concat(items.map(function (it) {
      return el('div', { class: 'it' }, [
        it.image ? el('img', { src: it.image, alt: '' }) : null,
        el('div', { class: 'nm' }, [document.createTextNode(it.name || '구매하신 상품'), it.option ? el('span', { text: it.option }) : null]),
        el('a', { class: 'go', href: '/product/detail.html?product_no=' + it.product_no + '#review-write', text: '리뷰 쓰기' })
      ]);
    })));
    document.body.appendChild(box);
  }

  function run() {
    if (!window.CAFE24API) return;
    var done = false;
    setTimeout(function () { done = true; }, 6000);
    try {
      window.CAFE24API.init({ client_id: CLIENT_ID, version: '2026-12-01' }).getEncryptedMemberId(CLIENT_ID, function (e, r) {
        if (done || e || !r || !r.member_id) return;  // 비로그인: 아무것도 안 함
        store(KEY, String(Date.now() + GAP));
        fetch(API + '/api/review-pending?token=' + encodeURIComponent(r.member_id)).then(function (x) { return x.json(); })
          .then(function (d) { if (d.items && d.items.length) show(d.items.slice(0, 3)); }).catch(function () {});
      });
    } catch (e) {}
  }
  if (document.readyState === 'complete') setTimeout(run, 800); else window.addEventListener('load', function () { setTimeout(run, 800); });
})();
