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
  var bottom = (me && me.getAttribute('data-bottom')) || '84';
  var member = (me && me.getAttribute('data-member')) || '1';

  var css = '' +
    '#jsoo-talk-btn{position:fixed;right:16px;bottom:' + bottom + 'px;width:56px;height:56px;border-radius:24px;border:0;background:#EDE5D6;color:#3A2F28;' +
    'display:flex;flex-direction:column;align-items:center;justify-content:center;gap:0;cursor:pointer;z-index:2147483000;box-shadow:0 4px 14px rgba(35,31,32,.18);font-family:"Noto Sans KR","Apple SD Gothic Neo",sans-serif;padding:0;line-height:1.15}' +
    '#jsoo-talk-btn b{font-size:15px;font-weight:700;letter-spacing:.2px}' +
    '#jsoo-talk-btn span{font-size:13px;font-weight:700}' +
    '#jsoo-talk-btn:hover{background:#E6DCC9}' +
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
  btn.innerHTML = '<b>1:1</b><span>문의</span>';

  // 고객이 보고 있던 페이지(상품) 정보 — 상담창에 넘겨서 직원 화면에 '보던 상품'으로 표시
  function meta(n) { var el = document.querySelector('meta[property="' + n + '"],meta[name="' + n + '"]'); return el ? el.getAttribute('content') || '' : ''; }
  function pageInfo() {
    var href = location.href.split('#')[0];
    var no = (href.match(/[?&]product_no=(\d+)/) || href.match(/\/product\/[^\/]+\/(\d+)/) || [])[1] || '';
    var title = (meta('og:title') || document.title || '').replace(/\s+/g, ' ').trim();
    var img = meta('og:image');
    if (img && img.indexOf('//') === 0) img = 'https:' + img;
    return { url: href.slice(0, 500), title: title.slice(0, 120), img: /^https:\/\//.test(img) ? img.slice(0, 500) : '', productNo: no };
  }
  function sendPage() { if (frame && frame.contentWindow) frame.contentWindow.postMessage({ jsooTalkPage: pageInfo() }, '*'); }

  var frame = null;
  function open() {
    if (!frame) {
      frame = document.createElement('iframe');
      frame.id = 'jsoo-talk-frame';
      frame.title = '더제이수 고객센터';
      frame.src = base + 'customer.html?v=20261217h&member=' + encodeURIComponent(member);
      frame.addEventListener('load', sendPage);
      document.body.appendChild(frame);
    } else sendPage();
    frame.classList.add('open');
    btn.style.display = 'none';
  }
  function close() {
    if (frame) frame.classList.remove('open');
    btn.style.display = 'flex';
  }
  btn.addEventListener('click', open);
  window.addEventListener('message', function (e) {
    if (e.data && e.data.jsooTalk === 'ready' && frame && e.source === frame.contentWindow) sendPage();
    if (e.data && e.data.jsooTalk === 'close' && frame && e.source === frame.contentWindow) close();
  });

  function mount() { document.body.appendChild(btn); }
  if (document.body) mount(); else document.addEventListener('DOMContentLoaded', mount);
})();
