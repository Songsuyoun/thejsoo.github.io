/* 더제이수 톡 — 쇼핑몰에 붙이는 상담 버튼
 * 사용법: <script src="https://songsuyoun.github.io/thejsoo.github.io/talk/widget.js" defer></script>
 * 옵션(선택): data-bottom="84" (모바일 하단 메뉴 높이만큼 버튼 올리기), data-member="1"
 */
(function () {
  'use strict';
  if (window.__jsooTalkLoaded) return;
  window.__jsooTalkLoaded = true;

  var me = document.currentScript;
  var base = me ? me.src.replace(/widget\.js.*$/, '') : './';
  // 상담창 새 버전이 바로 반영되도록: 버튼 코드의 버전(?v=) 또는 1시간 단위 값을 상담창 주소에 붙여요
  var ver = (me && (me.src.match(/[?&]v=([^&#]+)/) || [])[1]) || String(Math.floor(Date.now() / 36e5));
  var bottom = (me && me.getAttribute('data-bottom')) || '84';
  var member = (me && me.getAttribute('data-member')) || 'auto';

  var css = '' +
    '#jsoo-talk-btn{position:fixed;right:16px;bottom:' + bottom + 'px;width:56px;height:56px;border-radius:24px;border:0;background:#EDE5D6;color:#3A2F28;' +
    'display:flex;flex-direction:column;align-items:center;justify-content:center;gap:0;cursor:pointer;z-index:2147483000;box-shadow:0 4px 14px rgba(35,31,32,.18);font-family:"Noto Sans KR","Apple SD Gothic Neo",sans-serif;padding:0;line-height:1.15}' +
    '#jsoo-talk-btn b{font-size:15px;font-weight:700;letter-spacing:.2px}' +
    '#jsoo-talk-btn span{font-size:13px;font-weight:700}' +
    '#jsoo-talk-btn:hover{background:#E6DCC9}' +
    '#jsoo-talk-btn i{position:absolute;top:-4px;right:-4px;min-width:20px;height:20px;padding:0 5px;box-sizing:border-box;border-radius:10px;background:#E5484D;color:#fff;font-style:normal;font-size:11px;font-weight:700;line-height:1;font-family:Arial,"Noto Sans KR",sans-serif;display:none;align-items:center;justify-content:center;text-align:center;border:0;animation:jsooPop .25s ease-out}' +
    '#jsoo-talk-btn i.on{display:flex}' +
    '@keyframes jsooPop{0%{transform:scale(.4)}80%{transform:scale(1.15)}100%{transform:scale(1)}}' +
    '#jsoo-talk-frame{position:fixed;z-index:2147483001;border:0;background:#F6F4EF;display:none;box-shadow:0 12px 40px rgba(35,31,32,.25)}' +
    '#jsoo-talk-frame.open{display:block}' +
    '@media (max-width:600px){#jsoo-talk-frame{inset:0;width:100%;height:100%}}' +
    '@media (min-width:601px){#jsoo-talk-frame{right:20px;bottom:20px;width:390px;height:min(700px,calc(100vh - 40px));border-radius:20px}}';
  var st = document.createElement('style');
  st.textContent = css;
  document.head.appendChild(st);

  var btn = document.createElement('button');
  btn.id = 'jsoo-talk-btn';
  btn.type = 'button';
  btn.setAttribute('aria-label', '1:1 문의 열기');
  btn.innerHTML = '<b>1:1</b><span>문의</span><i aria-hidden="true"></i>';

  // 고객이 보고 있던 페이지(상품) 정보 — 상담창에 넘겨서 직원 화면에 '보던 상품'으로 표시
  function meta(n) { var el = document.querySelector('meta[property="' + n + '"],meta[name="' + n + '"]'); return el ? el.getAttribute('content') || '' : ''; }
  function pageInfo() {
    var href = location.href.split('#')[0];
    var no = (href.match(/[?&]product_no=(\d+)/) || href.match(/\/product\/[^\/]+\/(\d+)/) || [])[1] || '';
    var title = (meta('og:title') || document.title || '').replace(/\s+/g, ' ').replace(/\s*[-|–]\s*더제이수\s*$/, '').trim();
    var img = meta('og:image');
    if (img && img.indexOf('//') === 0) img = 'https:' + img;
    return { url: href.slice(0, 500), title: title.slice(0, 120), img: /^https:\/\//.test(img) ? img.slice(0, 500) : '', productNo: no };
  }
  // 로그인 회원이면 '본인' 주문내역·회원정보 페이지를 읽어 최근 주문을 상담창에 넘겨요.
  // 카페24가 로그인한 본인에게만 보여주는 화면이라 다른 사람 주문은 구조상 볼 수 없어요.
  var memberInfo = null, memberLoading = null;
  function txt(el) { return el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : ''; }
  function parseOrders(html) {
    var d = new DOMParser().parseFromString(html, 'text/html'), seen = {}, out = [];
    var STAT = /(입금전|입금 전|결제완료|상품준비중|배송준비중|배송대기|배송중|배송완료|구매확정|취소[가-힣]*|교환[가-힣]*|반품[가-힣]*|환불[가-힣]*)/;
    Array.prototype.forEach.call(d.querySelectorAll('a, span, strong, p, td, div'), function (el) {
      if (el.children.length > 2) return;
      var m = txt(el).match(/^\[?(\d{8}-\d{7})\]?$/) || (el.tagName === 'A' && (el.getAttribute('href') || '').match(/order_id=(\d{8}-\d{7})/));
      if (!m || seen[m[1]]) return;
      var no = m[1], box = el;
      for (var k = 0; k < 8 && box.parentElement; k++) { box = box.parentElement; if (box.querySelector('img') && txt(box).length > 20) break; }
      seen[no] = 1;
      var all = txt(box), date = (all.match(/(20\d{2})[-.](\d{2})[-.](\d{2})/) || []);
      var names = [];
      Array.prototype.forEach.call(box.querySelectorAll('strong, .name, .prdName, a[href*="product_no="]'), function (n) {
        var t = txt(n).replace(/^상품명\s*:?\s*/, '');
        if (t && t.length > 2 && !/^\d/.test(t) && !/^\[?\d{8}-/.test(t) && names.indexOf(t) < 0 && t.length < 80) names.push(t);
      });
      var opt = txt(box.querySelector('.option, .optionStr, .product_option')).replace(/^\[?옵션\]?\s*:?\s*/, '');
      var img = box.querySelector('img'); img = img ? img.src : '';
      // 주문 상태: '취소·교환·반품 신청' 버튼 글자를 상태로 잘못 읽지 않게, 버튼이 아닌 칸에서 상태 글자만 있는 곳을 찾아요
      var stat = '';
      Array.prototype.some.call(box.querySelectorAll('*'), function (x) {
        if (x.children.length > 1 || x.closest('a, button, .btnNormal, .btnBasic, [class*="btn"]')) return false;
        var t = txt(x); if (t.length > 12) return false;
        var mm = t.match(/^\[?(입금전|입금 전|결제완료|상품준비중|배송준비중|배송대기|배송중|배송완료|구매확정|(?:주문)?취소(?:완료|신청|처리중|요청)?|교환(?:완료|신청|처리중|요청)?|반품(?:완료|신청|처리중|요청)?|환불(?:완료|신청)?)\]?$/);
        if (mm) { stat = mm[1]; return true; }
        return false;
      });
      if (!stat) stat = (all.match(/(입금전|입금 전|결제완료|상품준비중|배송준비중|배송대기|배송중|배송완료|구매확정|취소완료|교환완료|반품완료|환불완료)/) || [''])[0];
      out.push({ no: no, date: date[0] ? date[1] + '-' + date[2] + '-' + date[3] : '', name: names[0] || ('주문번호 ' + no), more: Math.max(0, names.length - 1), option: opt.slice(0, 80), status: stat, img: /^https?:/.test(img) ? img : '', items: [] });
    });
    // 주문 안의 상품 전부: 화면 순서대로 읽으며 상품 링크를 바로 앞 주문번호에 붙여요 (PC 표·모바일 묶음 둘 다)
    var byNo = {}; out.forEach(function (o) { byNo[o.no] = o; });
    var cur = null, seenP = {};
    Array.prototype.forEach.call(d.body ? d.body.querySelectorAll('*') : [], function (el) {
      if (el.children.length <= 2) {
        var m = txt(el).match(/^\[?(\d{8}-\d{7})\]?$/) || (el.tagName === 'A' && (el.getAttribute('href') || '').match(/order_id=(\d{8}-\d{7})/));
        if (m && byNo[m[1]]) { cur = byNo[m[1]]; return; }
      }
      if (!cur || el.tagName !== 'A' || !/product_no=\d+/.test(el.getAttribute('href') || '')) return;
      var nm = txt(el).replace(/^상품명\s*:?\s*/, '');
      if (!nm || nm.length < 2 || nm.length > 80 || /^\d/.test(nm)) return;
      var row = el.closest('tr, li, .xans-record-') || el.parentElement;
      var key = cur.no + '|' + nm + '|' + txt(row).slice(0, 60);
      if (seenP[key] || cur.items.length >= 8) return; seenP[key] = 1;
      var im = row.querySelector('img'), op = txt(row.querySelector('.option, .optionStr, .product_option, .displaynone ~ p')).replace(/^\[?옵션\]?\s*:?\s*/, '');
      cur.items.push({ name: nm, option: op.slice(0, 80), img: im && /^https?:/.test(im.src) ? im.src : '' });
    });
    return out.slice(0, 6);
  }
  // 로그인 회원 본인 정보: 카페24 공식 고객용 기능(CAFE24API)으로 받아요 (로그인한 본인 것만 돌려줌)
  function customerInfo() {
    return new Promise(function (resolve) {
      var api = window.CAFE24API;
      if (!api || typeof api.getCustomerInfo !== 'function') return resolve(null);
      var done = false; setTimeout(function () { if (!done) { done = true; resolve(null); } }, 5000);
      try {
        api.getCustomerInfo(function (err, res) {
          if (done) return; done = true;
          var c = !err && res && res.customer;
          resolve(c && c.member_id ? { id: String(c.member_id).slice(0, 40), name: String(c.name || c.nick_name || '').slice(0, 30), phone: String(c.cellphone || c.phone || '').replace(/[^\d-]/g, '').slice(0, 15), grade: String(c.group_name || '').slice(0, 20) } : null);
        });
      } catch (e) { done = true; resolve(null); }
    });
  }
  function loadMember() {
    if (member === '0' || !window.fetch || !window.DOMParser) return Promise.resolve(null);
    if (memberLoading) return memberLoading;
    var end = new Date(), start = new Date(Date.now() - 180 * 864e5);
    function ymd(x) { return x.getFullYear() + '-' + ('0' + (x.getMonth() + 1)).slice(-2) + '-' + ('0' + x.getDate()).slice(-2); }
    memberLoading = customerInfo().then(function (info) {
      if (!info) return null;
      return fetch('/myshop/order/list.html?order_status=all&history_start_date=' + ymd(start) + '&history_end_date=' + ymd(end), { credentials: 'include' })
        .then(function (r2) { return r2.ok ? r2.text() : ''; })
        .then(function (h2) { info.orders = h2 ? parseOrders(h2) : []; return info; }, function () { info.orders = []; return info; });
    }).catch(function () { return null; }).then(function (info) {
      memberInfo = info;
      // 비회원으로 나왔으면 기억하지 않아요 → 쇼핑몰 로그인 기능이 늦게 준비돼도 다음에 다시 확인 (미리 열어 둔 상담창 대비)
      if (!info) memberLoading = null;
      return info;
    });
    return memberLoading;
  }
  function sendMember() {
    loadMember().then(function (info) { if (frame && frame.contentWindow) frame.contentWindow.postMessage({ jsooTalkMember: info || { guest: true } }, '*'); });
  }

  function sendPage() { if (frame && frame.contentWindow) frame.contentWindow.postMessage({ jsooTalkPage: pageInfo() }, '*'); sendMember(); }

  // 알림톡 '답변 확인하기' 링크(?talk=…)로 들어오면 상담창을 바로 열어요
  var talkKey = (function () { try { var t = new URLSearchParams(location.search).get('talk') || ''; return /^[A-Za-z0-9]{10,40}\.[A-Za-z0-9]{32,64}$/.test(t) ? t : ''; } catch (e) { return ''; } })();

  var frame = null;
  function setUnread(n) {
    var i = btn.querySelector('i');
    if (!i) return;
    n = Math.max(0, n | 0);
    i.textContent = n > 9 ? '9+' : String(n);
    i.classList.toggle('on', n > 0);
    btn.setAttribute('aria-label', n ? '1:1 문의 열기 · 안 읽은 답변 ' + n + '개' : '1:1 문의 열기');
  }
  var HAS_KEY = 'jsooTalkHas';
  function hasConv() { try { return localStorage.getItem(HAS_KEY) === '1'; } catch (e) { return false; } }
  function makeFrame() {
    if (frame) return;
      frame = document.createElement('iframe');
      frame.id = 'jsoo-talk-frame';
      frame.title = '더제이수 고객센터';
      frame.src = base + 'customer.html?v=' + encodeURIComponent(ver) + '&member=' + encodeURIComponent(member === '0' ? '0' : member === 'demo' ? 'demo' : 'auto') + (talkKey ? '&talk=' + encodeURIComponent(talkKey) : '');
      frame.addEventListener('load', sendPage);
      document.body.appendChild(frame);
  }
  // 상담창이 화면에 보이는지 안쪽에 알려요 → 닫혀 있을 때 온 답변은 '안 읽음'으로 남아 숫자·알림톡이 가요
  function sendVis() { if (frame && frame.contentWindow) frame.contentWindow.postMessage({ jsooTalkVis: frame.classList.contains('open') }, '*'); }
  function open() {
    if (!frame) makeFrame(); else sendPage();
    frame.classList.add('open');
    btn.style.display = 'none';
    sendVis();
  }
  function close() {
    if (frame) frame.classList.remove('open');
    btn.style.display = 'flex';
    sendVis();
  }
  btn.addEventListener('click', open);
  // 쇼핑몰 화면의 다른 버튼(예: '1:1 문의')에서도 상담창을 열 수 있게: window.JsooTalk.open()
  window.JsooTalk = { open: open, close: close };
  window.addEventListener('message', function (e) {
    if (e.data && e.data.jsooTalk === 'ready' && frame && e.source === frame.contentWindow) { sendPage(); sendVis(); }
    if (e.data && e.data.jsooTalk === 'close' && frame && e.source === frame.contentWindow) close();
    if (e.data && e.data.jsooTalk === 'unread' && frame && e.source === frame.contentWindow) setUnread(e.data.n);
    if (e.data && e.data.jsooTalk === 'has' && frame && e.source === frame.contentWindow) { try { localStorage.setItem(HAS_KEY, '1'); } catch (er) {} }
  });

  // 예전에 상담한 적 있는 고객만 상담창을 숨겨서 미리 열어 둬요 → 새 답변이 오면 버튼에 빨간 숫자 (처음 온 손님은 부담 없게 안 열어요)
  function mount() { document.body.appendChild(btn); if (talkKey) open(); else if (hasConv()) setTimeout(makeFrame, 1200); }
  if (document.body) mount(); else document.addEventListener('DOMContentLoaded', mount);
})();
