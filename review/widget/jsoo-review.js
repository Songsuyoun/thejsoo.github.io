/*!
 * 더제이수 자체 리뷰 화면 (JSOO 톤 · 시안 A)
 * 카페24 스킨에 넣는 방법:
 *   <div id="jsoo-review" data-mode="product" data-product="{$product_no}"></div>   ← 상품 상세
 *   <div id="jsoo-review" data-mode="total"></div>                                   ← 전체 리뷰 게시판
 *   <div id="jsoo-review" data-mode="write"></div>                                   ← 리뷰 작성 (로그인은 카페24 암호 토큰으로 확인)
 *   <script src="https://songsuyoun.github.io/thejsoo.github.io/review/widget/jsoo-review.js" data-api="https://jsoo-review.<계정>.workers.dev" defer></script>
 */
(function () {
  'use strict';
  var SCRIPT = document.currentScript;
  var API = ((SCRIPT && SCRIPT.getAttribute('data-api')) || window.JSOO_REVIEW_API || '').replace(/\/+$/, '');
  var AGES = ['~30세', '31~35세', '36~40세', '41~44세', '45~세'];
  var WEIGHTS = ['~45kg', '46~50kg', '51~55kg', '56~60kg', '61~65kg', '66~kg'];
  var HEIGHTS = ['~155cm', '156~160cm', '161~165cm', '166~170cm', '171~cm'];
  var SIZE_TXT = { small: '작아요', fit: '정사이즈', large: '커요' };
  var COLOR_TXT = { dark: '어두워요', same: '화면과 같아요', light: '밝아요' };
  var REWARD_TXT = ['착용 사진 + 50자 이상 3,000원', '착용 사진 + 50자 미만 1,000원', '글 후기 10자 이상 500원'];

  // ---------- 작은 도구들 ----------
  function h(tag, attrs, kids) {
    var el = document.createElement(tag);
    if (attrs) for (var k in attrs) {
      var v = attrs[k];
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    (kids || []).forEach(function (c) { if (c != null && c !== false) el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return el;
  }
  function get(path, params) {
    var q = new URLSearchParams();
    for (var k in params || {}) if (params[k] !== '' && params[k] != null) q.set(k, params[k]);
    return fetch(API + path + (q.toString() ? '?' + q : '')).then(function (r) {
      if (!r.ok) throw new Error('리뷰를 불러오지 못했어요');
      return r.json();
    });
  }
  // 로그인한 회원 아이디: 카페24 프론트 API로 확인 (비로그인이면 '')
  var CAFE24_CLIENT_ID = 'TxaGLjPoPZGrZsMeB9bzYD';
  // 로그인 확인: 카페24가 암호화해 주는 회원 토큰을 받아 서버로 보냄 (서버가 서명 확인). 비로그인이면 ''
  var tokenCache = null;
  function getMember(cb) {
    if (tokenCache && Date.now() - tokenCache.t < 30 * 60e3) return cb(tokenCache.v);
    var done = false, fin = function (v) { if (!done) { done = true; if (v) tokenCache = { v: v, t: Date.now() }; cb(v || ''); } };
    setTimeout(function () { fin(''); }, 5000);
    try {
      if (!window.CAFE24API) return fin('');
      window.CAFE24API.init({ client_id: CAFE24_CLIENT_ID, version: '2026-12-01' }).getEncryptedMemberId(CAFE24_CLIENT_ID, function (e, r) {
        fin(!e && r && r.member_id ? String(r.member_id) : '');
      });
    } catch (e) { fin(''); }
  }
  function img(u) { return /^https?:/.test(u) ? u : API + u; }
  function stars(n) {
    return h('span', { class: 'jr-stars', 'aria-label': '별점 ' + n + '점' }, [
      '★★★★★'.slice(0, n), h('span', { class: 'jr-stars-off', text: '★★★★★'.slice(0, 5 - n) })]);
  }
  // 평균 별점: 점수만큼만 칠함 (4.9 → 다섯째 별 90%)
  function starsExact(v) {
    var pct = Math.max(0, Math.min(100, (Number(v) || 0) / 5 * 100));
    return h('span', { class: 'jr-stars jr-stars-x', 'aria-label': '평균 별점 ' + (Number(v) || 0).toFixed(1) + '점' }, [
      h('span', { class: 'jr-stars-off', text: '★★★★★' }),
      h('span', { class: 'jr-stars-on', style: 'width:' + pct.toFixed(1) + '%', text: '★★★★★' })]);
  }
  // 리뷰퀸은 다음 달 1일에 시상하므로 '시상한 달'로 보여줌 (11월 리뷰 → 12월 리뷰퀸)
  function awardMonth(m) {
    var y = +m.slice(0, 4), mo = +m.slice(5, 7) + 1;
    if (mo > 12) { mo = 1; y++; }
    return y + '-' + (mo < 10 ? '0' : '') + mo;
  }
  function queenLabel(m) {
    var now = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 7);
    var prev = new Date(Date.now() + 9 * 3600e3); prev.setUTCDate(1); prev.setUTCMonth(prev.getUTCMonth() - 1);
    return (m === now || m === prev.toISOString().slice(0, 7)) ? '이달의 리뷰퀸' : '리뷰퀸 ' + awardMonth(m).replace('-', '.');
  }
  function fmt(n) { return Number(n || 0).toLocaleString('ko-KR'); }
  function moreBtn(onClick) {
    var b = h('button', { type: 'button', class: 'jr-more', 'aria-label': '리뷰 더보기', onclick: onClick }, ['더보기']);  // 카테고리 '더보기' 버튼과 같은 모양
    return h('div', { class: 'jr-more-wrap' }, [b]);
  }
  function select(label, opts, onChange) {
    var s = h('select', { class: 'jr-chip jr-select', 'aria-label': label, onchange: function () { onChange(s.value); } },
      [h('option', { value: '', text: label })].concat(opts.map(function (o) { return h('option', { value: o, text: o }); })));
    return s;
  }

  // ---------- 리뷰 한 줄 ----------
  function reviewRow(r, opt) {
    loadMine();
    var info = [];
    if (r.age) info.push(['연령대', r.age]);
    if (r.weight) info.push(['몸무게', r.weight]);
    if (r.height) info.push(['키', r.height]);
    if (r.option) info.push(['옵션', r.option]);
    var evals = [];
    if (r.size_eval) evals.push(h('span', { class: 'jr-eval' }, ['사이즈 ', h('b', { text: SIZE_TXT[r.size_eval] })]));
    if (r.color_eval) evals.push(h('span', { class: 'jr-eval' }, ['색상 ', h('b', { text: COLOR_TXT[r.color_eval] })]));
    var likeBtn = h('button', { type: 'button', class: 'jr-like', text: '도움돼요 ' + (r.likes || 0), onclick: function () {
      if (likeBtn.disabled) return; likeBtn.disabled = true;
      fetch(API + '/api/reviews/' + r.id + '/like', { method: 'POST' }).then(function (x) { return x.json(); })
        .then(function (d) { likeBtn.textContent = '도움돼요 ' + d.likes; }).catch(function () {});
    } });
    var photos = (r.photos || []).map(function (p, i) {
      return h('button', { type: 'button', class: 'jr-ph', 'aria-label': '리뷰 사진 ' + (i + 1) + ' 크게 보기', onclick: function () { lightbox(r, i); } },
        [p.kind === 'video' ? h('video', { src: img(p.url), muted: true, playsinline: true, preload: 'metadata' }) : h('img', { src: img(p.url), alt: '', loading: 'lazy' })]);
    });
    var right = [
      opt.showProduct && r.product_no ? h('a', { class: 'jr-prod', href: '/product/detail.html?product_no=' + r.product_no }, [h('span', { text: (r.product_name || '') + ' ›' })]) : null,
      h('div', { class: 'jr-line' }, [stars(r.rating)].concat(evals)),
      h('p', { class: 'jr-text', text: r.content }),
      photos.length ? h('div', { class: 'jr-photos' }, photos) : null,
      // '도움돼요'(추천) 버튼은 스냅리뷰 설정처럼 쓰지 않음
    ];
    var row = h('article', { class: 'jr-row', 'data-id': r.id }, [
      h('div', { class: 'jr-who' }, [
        h('span', { class: 'jr-name', text: r.name }),
        // 작성 날짜는 고객 화면에 보이지 않게 함 (스냅리뷰처럼)
        r.queen ? h('span', { class: 'jr-badge', text: queenLabel(r.queen) }) : null,
        info.length ? h('dl', { class: 'jr-info' }, info.reduce(function (a, x) { return a.concat([h('dt', { text: x[0] }), h('dd', { text: x[1] })]); }, [])) : null,
      ]),
      h('div', { class: 'jr-body' }, right),
    ]);
    row._review = r; row._opt = opt;
    markMine(row);
    return row;
  }

  // ---------- 내 리뷰 고치기·지우기 (적립금 지급 전까지, 스냅리뷰와 같음) ----------
  var mine = null, mineLoaded = false, mineWaiting = [];
  function loadMine() {
    if (mine) return;
    mine = {};
    getMember(function (tok) {
      if (!tok) return;
      get('/api/my-reviews', { token: tok }).then(function (d) {
        d.items.forEach(function (x) { mine[x.id] = x.editable; });
        mineLoaded = true; var w = mineWaiting; mineWaiting = []; w.forEach(markMine);
      }).catch(function () {});
    });
  }
  function markMine(row) {
    if (!mineLoaded) { mineWaiting.push(row); return; }
    if (!mine[row.getAttribute('data-id')] || row.querySelector('.jr-mine')) return;
    row.querySelector('.jr-body').appendChild(mineBar(row));
  }
  function mineBar(row) {
    var bar = h('div', { class: 'jr-mine' });
    bar.appendChild(h('button', { type: 'button', text: '수정', onclick: function () { editRow(row); } }));
    bar.appendChild(h('button', { type: 'button', text: '삭제', onclick: function () { askDelete(row, bar); } }));
    return bar;
  }
  function postMine(path, fields) {
    return new Promise(function (ok, no) {
      getMember(function (tok) {
        if (!tok) return no(new Error('로그인 후 이용할 수 있어요'));
        var fd = new FormData(); fd.append('token', tok);
        for (var k in fields) fd.append(k, fields[k]);
        fetch(API + path, { method: 'POST', body: fd }).then(function (r) {
          return r.json().then(function (d) { if (!r.ok) throw new Error(d.error || '처리하지 못했어요'); ok(d); });
        }).catch(no);
      });
    });
  }
  function askDelete(row, bar) {
    var msg = h('span', { class: 'jr-mine-msg', text: '이 리뷰를 삭제할까요? 삭제하면 되돌릴 수 없어요.' });
    bar.innerHTML = '';
    bar.appendChild(msg);
    bar.appendChild(h('button', { type: 'button', text: '삭제하기', onclick: function () {
      msg.textContent = '삭제하는 중이에요…';
      postMine('/api/reviews/' + row.getAttribute('data-id') + '/delete', {}).then(function () {
        row.innerHTML = ''; row.appendChild(h('p', { class: 'jr-empty', text: '리뷰를 삭제했어요.' }));
      }).catch(function (e) { msg.textContent = e.message; });
    } }));
    bar.appendChild(h('button', { type: 'button', text: '취소', onclick: function () { bar.parentNode.replaceChild(mineBar(row), bar); } }));
  }
  function editRow(row) {
    var r = row._review, body = row.querySelector('.jr-body');
    var keep = Array.prototype.slice.call(body.childNodes);
    var rating = r.rating;
    var starBtns = [1, 2, 3, 4, 5].map(function (n) {
      return h('button', { type: 'button', class: 'jr-star', 'aria-label': n + '점', text: '★', onclick: function () { rating = n; paint(); } });
    });
    function paint() { starBtns.forEach(function (b, i) { b.classList.toggle('on', i < rating); }); }
    var ta = h('textarea', { class: 'jr-ta', maxlength: '1000', rows: '6' }); ta.value = r.content;
    var msg = h('p', { class: 'jr-msg' });
    function restore() { body.innerHTML = ''; keep.forEach(function (n) { body.appendChild(n); }); }
    body.innerHTML = '';
    body.appendChild(h('div', { class: 'jr-medit' }, [h('div', { class: 'jr-stars-in' }, starBtns), ta, msg,
      h('div', { class: 'jr-mine' }, [
        h('button', { type: 'button', text: '저장', onclick: function () {
          var text = ta.value.trim();
          if (text.replace(/\s+/g, '').replace(/[\u3131-\u318E]/g, '').replace(/(.)\1+/g, '$1').length <= 10) { msg.textContent = '리뷰는 띄어쓰기를 빼고 11자 이상 써 주세요.'; return; }
          msg.textContent = '저장하는 중이에요…';
          postMine('/api/reviews/' + r.id + '/edit', { content: text, rating: rating }).then(function (d) {
            r.content = d.content; r.rating = d.rating;
            var fresh = reviewRow(r, row._opt || {}); row.parentNode.replaceChild(fresh, row);
          }).catch(function (e) { msg.textContent = e.message; });
        } }),
        h('button', { type: 'button', text: '취소', onclick: restore })])]));
    paint();
  }

  // ---------- 사진 크게 보기 ----------
  function lightbox(r, idx) {
    var ph = r.photos || [];
    var i = idx || 0;
    var media = h('div', { class: 'jr-lb-media' });
    var count = h('span', { class: 'jr-lb-count' });
    function show() {
      media.innerHTML = '';
      var p = ph[i];
      media.appendChild(p.kind === 'video' ? h('video', { src: img(p.url), controls: true, autoplay: true, playsinline: true }) : h('img', { src: img(p.url), alt: '리뷰 사진' }));
      count.textContent = (i + 1) + ' / ' + ph.length;
    }
    function close() { ov.remove(); document.removeEventListener('keydown', key); document.documentElement.style.overflow = ''; }
    function key(e) { if (e.key === 'Escape') close(); if (e.key === 'ArrowRight') nav(1); if (e.key === 'ArrowLeft') nav(-1); }
    function nav(d) { i = (i + d + ph.length) % ph.length; show(); }
    var ov = h('div', { class: 'jr-lb', role: 'dialog', 'aria-modal': 'true', 'aria-label': '리뷰 사진', onclick: function (e) { if (e.target === ov) close(); } }, [
      h('div', { class: 'jr-lb-box' }, [
        h('div', { class: 'jr-lb-left' }, [media,
          ph.length > 1 ? h('button', { type: 'button', class: 'jr-lb-nav jr-prev', 'aria-label': '이전 사진', text: '‹', onclick: function () { nav(-1); } }) : null,
          ph.length > 1 ? h('button', { type: 'button', class: 'jr-lb-nav jr-next', 'aria-label': '다음 사진', text: '›', onclick: function () { nav(1); } }) : null,
          count]),
        h('div', { class: 'jr-lb-right' }, [
          h('button', { type: 'button', class: 'jr-lb-close', 'aria-label': '닫기', text: '×', onclick: close }),
          r.product_name ? h('p', { class: 'jr-lb-prod', text: r.product_name }) : null,
          h('div', { class: 'jr-line' }, [stars(r.rating), h('span', { class: 'jr-name', text: r.name })]),
          r.queen ? h('span', { class: 'jr-badge', text: queenLabel(r.queen) }) : null,
          h('p', { class: 'jr-info-inline', text: [r.age, r.weight, r.height].filter(Boolean).join(' · ') }),
          r.option ? h('p', { class: 'jr-info-inline', text: '구매 ' + r.option }) : null,
          h('p', { class: 'jr-text', text: r.content }),
        ]),
      ]),
    ]);
    document.body.appendChild(ov);
    document.documentElement.style.overflow = 'hidden';
    document.addEventListener('keydown', key);
    show();
  }

  // ---------- 목록 (필터 + more) ----------
  function reviewList(root, base, opt) {
    var state = { sort: opt.sort || 'best', photo: '', age: '', height: '', weight: '', color: '', size: '', offset: 0 };
    var list = h('div', { class: 'jr-list' });
    var moreWrap = h('div');
    var empty = h('p', { class: 'jr-empty', text: '아직 리뷰가 없어요.' });
    var sortBtns = {};
    var chips = {};
    function chip(key, label, val) {
      var b = h('button', { type: 'button', class: 'jr-chip', text: label, onclick: function () {
        state.photo = val; for (var k in chips) chips[k].classList.toggle('on', k === key); load(true);
      } });
      chips[key] = b; return b;
    }
    var bar = h('div', { class: 'jr-bar' }, [
      h('div', { class: 'jr-chips' }, [chip('all', '전체', ''), chip('photo', '포토 리뷰', '1'),
        select('연령대', AGES, function (v) { state.age = v; load(true); }),
        select('키', HEIGHTS, function (v) { state.height = v; load(true); }),
        select('몸무게', WEIGHTS, function (v) { state.weight = v; load(true); })]),
      h('div', { class: 'jr-sort' }, [['best', '추천순'], ['recent', '최신순'], ['rating', '평점순']].map(function (s) {
        var b = h('button', { type: 'button', text: s[1], onclick: function () {
          state.sort = s[0]; for (var k in sortBtns) sortBtns[k].classList.toggle('on', k === s[0]); load(true);
        } });
        sortBtns[s[0]] = b; return b;
      })),
    ]);
    chips.all.classList.add('on'); sortBtns[state.sort].classList.add('on');
    // 상품 상세: 그 상품 리뷰에 있는 컬러·사이즈만 선택 상자로 붙임 (옵션이 하나뿐이면 숨김)
    if (opt.options) opt.options.then(function (o) {
      if (!o) return;
      var box = bar.querySelector('.jr-chips');
      [['컬러', 'color', o.colors], ['사이즈', 'size', o.sizes]].forEach(function (x) {
        if (!x[2] || x[2].length < 2) return;
        var s = h('select', { class: 'jr-chip jr-select', 'aria-label': x[0], onchange: function () {
          state[x[1]] = s.value; s.classList.toggle('on', !!s.value); load(true);
        } }, [h('option', { value: '', text: x[0] })].concat(x[2].map(function (v) { return h('option', { value: v.v, text: v.v + ' (' + fmt(v.n) + ')' }); })));
        box.appendChild(s);
      });
    }).catch(function () {});
    root.appendChild(bar); root.appendChild(list); root.appendChild(moreWrap);
    function load(reset) {
      if (reset) { state.offset = 0; list.innerHTML = ''; }
      moreWrap.innerHTML = '';
      var p = Object.assign({}, base, { sort: state.sort, photo: state.photo, age: state.age, height: state.height, weight: state.weight, color: state.color, size: state.size, offset: state.offset, limit: state.offset ? (opt.moreSize || 10) : (opt.firstSize || 10) });
      return get('/api/reviews', p).then(function (d) {
        if (!d.items.length && !state.offset) list.appendChild(empty);
        d.items.forEach(function (r) { list.appendChild(reviewRow(r, opt)); });
        state.offset += d.items.length;
        if (state.offset < d.total) moreWrap.appendChild(moreBtn(function () { load(false); }));
        if (opt.onTotal) opt.onTotal(d.total);
      }).catch(function (e) { list.appendChild(h('p', { class: 'jr-empty', text: e.message })); });
    }
    load(true);
  }

  // ---------- 상품 상세 ----------
  function productMode(root) {
    var pno = root.getAttribute('data-product') || (window.iProductNo) || new URLSearchParams(location.search).get('product_no');
    var writePanel = h('div', { class: 'jr-wpanel', id: 'review-write' });
    function openWrite() {
      if (writePanel.getAttribute('data-open')) { writePanel.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
      writePanel.setAttribute('data-open', '1');
      writeMode(writePanel, pno, function () { writePanel.innerHTML = ''; writePanel.removeAttribute('data-open'); });
      writePanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    var head = h('div', { class: 'jr-head' }, [h('h2', { class: 'jr-title' }, ['Review ', h('span', { class: 'jr-count' })]),
      h('a', { class: 'jr-link', href: '#review-write', text: '리뷰 작성하기', onclick: function (e) { e.preventDefault(); openWrite(); } })]);
    var sum = h('div', { class: 'jr-sum' });
    root.appendChild(head); root.appendChild(writePanel); root.appendChild(sum);
    if (location.hash === '#review-write') setTimeout(openWrite, 300);  // 마이페이지 '리뷰 쓰기'에서 들어온 경우
    var sumP = get('/api/summary', { product: pno });
    sumP.then(function (s) {
      head.querySelector('.jr-count').textContent = fmt(s.count);
      var tab = document.querySelector('[data-jsoo-review-count]');
      if (tab) tab.textContent = fmt(s.count);
      // 쇼핑몰 화면의 '리뷰 (n)' 숫자도 새 리뷰 개수로 맞춤
      window.JSOO_REVIEW_COUNT = s.count;
      document.querySelectorAll('.jsoo-review-count').forEach(function (e) { e.textContent = String(s.count); });
      if (!s.count) { sum.remove(); return; }
      var bars = s.size ? [['작아요', s.size.small], ['정사이즈', s.size.fit], ['커요', s.size.large]].map(function (x) {
        return h('div', { class: 'jr-barrow' + (x[1] === Math.max(s.size.small, s.size.fit, s.size.large) ? ' top' : '') }, [
          h('span', { text: x[0] }), h('span', { class: 'jr-track' }, [h('span', { class: 'jr-fill', style: 'width:' + x[1] + '%' })]), h('span', { text: x[1] + '%' })]);
      }) : null;
      var grid = s.recent_photos.slice(0, 6).map(function (p, i) {
        var last = i === 5 && s.photo_count > 6;
        return h('button', { type: 'button', class: 'jr-gcell' + (last ? ' last' : ''), 'aria-label': last ? '사진 전체보기' : '리뷰 사진 보기', onclick: function () { photoWall(pno); } },
          [last ? h('span', { text: '+' + fmt(s.photo_count - 5) }) : h('img', { src: img(p.url), alt: '', loading: 'lazy' })]);
      });
      sum.append(
        h('div', { class: 'jr-avg' }, [h('strong', { text: s.avg.toFixed(1) }), starsExact(s.avg),
          s.satisfied_pct != null ? h('p', { text: '구매 고객 ' + s.satisfied_pct + '%가 만족했어요' }) : null]),
        h('div', { class: 'jr-dist' }, bars ? [h('p', { class: 'jr-sub', text: '사이즈 어때요?' })].concat(bars,
          s.color_same_pct != null ? [h('p', { class: 'jr-sub', text: '색상은 화면과 같아요 ' + s.color_same_pct + '%' })] : []) :
          [h('p', { class: 'jr-sub', text: '별점 분포' })].concat([['5점', s.ratings[5]], ['4점', s.ratings[4]], ['3점', s.ratings[3]], ['1~2점', s.ratings['1-2']]].map(function (x, i) {
            return h('div', { class: 'jr-barrow' + (i === 0 ? ' top' : '') }, [h('span', { text: x[0] }), h('span', { class: 'jr-track' }, [h('span', { class: 'jr-fill', style: 'width:' + (x[1] || 0) + '%' })]), h('span', { text: (x[1] || 0) + '%' })]);
          }))),
        grid.length ? h('div', { class: 'jr-grid-wrap' }, [h('div', { class: 'jr-grid-head' }, [h('span', { text: '포토 리뷰 ' + fmt(s.photo_count) }),
          h('button', { type: 'button', class: 'jr-link', text: '사진 전체보기', onclick: function () { photoWall(pno); } })]), h('div', { class: 'jr-grid' }, grid)]) : h('div'));
    }).catch(function () { sum.remove(); });
    reviewList(root, { product: pno }, { firstSize: 6, moreSize: 6, options: sumP.then(function (s) { return s.options; }) });  // 상품 상세: 처음 6개, 더보기 누를 때마다 6개씩
  }

  // 사진 모아보기 (상품 또는 전체)
  function photoWall(pno) {
    var offset = 0;
    var grid = h('div', { class: 'jr-wall' });
    var more = h('div');
    function close() { ov.remove(); document.documentElement.style.overflow = ''; }
    var ov = h('div', { class: 'jr-lb', role: 'dialog', 'aria-modal': 'true', 'aria-label': '포토 리뷰 모아보기', onclick: function (e) { if (e.target === ov) close(); } }, [
      h('div', { class: 'jr-lb-box jr-wall-box' }, [
        h('div', { class: 'jr-wall-head' }, [h('h3', { text: 'Photo Review' }), h('button', { type: 'button', class: 'jr-lb-close', 'aria-label': '닫기', text: '×', onclick: close })]),
        grid, more]),
    ]);

    var busy = false, done = false, N = 60;
    function load() {
      if (busy || done) return;
      busy = true;
      more.innerHTML = '';
      get('/api/photos', { product: pno, offset: offset, limit: N }).then(function (d) {
        busy = false;
        d.items.forEach(function (p) {
          grid.appendChild(h('button', { type: 'button', class: 'jr-ph', 'aria-label': '이 사진의 리뷰 보기', onclick: function () { openReview(p.review_id, p.seq); } }, [p.kind === 'video' ? h('video', { src: img(p.url), muted: true, preload: 'metadata' }) : h('img', { src: img(p.url), alt: '', loading: 'lazy' })]));
        });
        offset += d.items.length;
        if (d.items.length < N) done = true;
        else more.appendChild(moreBtn(load));  // 카테고리와 같은 네모 '더보기' (하단 가운데)
      }).catch(function () { busy = false; });
    }
    function openReview(id, seq) {
      // 사진을 누르면 그 리뷰를 찾아 크게 보기
      get('/api/reviews/' + id).then(function (r) { lightbox(r, (seq || 1) - 1); });
    }
    document.body.appendChild(ov);
    document.documentElement.style.overflow = 'hidden';
    load();
  }

  // ---------- 전체 리뷰 게시판 ----------
  function totalMode(root) {
    var queenBox = h('section', { class: 'jr-queens' });
    root.append(
      h('section', { class: 'jr-hero' }, [
        h('div', { class: 'jr-hero-img', 'data-slot': 'queen-hero' }),
        h('div', { class: 'jr-hero-txt' }, [h('h1', { text: 'Review Queen' }),
          h('p', { text: '매달 1일, 베스트 리뷰 세 분을 리뷰퀸으로 선정해 바로 사용하실 수 있는 적립금을 드려요.' }),
          h('p', { class: 'jr-hero-amt' }, [h('strong', { text: '50,000' }), ' 원', h('span', { text: '매달 3분 선정' })])]),
      ]),
      queenBox,
      h('section', { class: 'jr-event' }, [
        h('div', {}, [h('h3', { text: 'Review Reward' }), h('p', { class: 'jr-sub', text: '후기를 남겨주시면 적립금을 드려요.' }),
          h('ul', { class: 'jr-amounts' }, REWARD_TXT.map(function (t) {
            var m = t.match(/^(.*) ([\d,]+)원$/), lab = m[1].split(' + ');  // '착용 사진 + 50자 이상' → 두 줄
            var w = lab[0], cut = w.search(/ \d/); if (cut < 0) cut = w.lastIndexOf(' ');
            return h('li', {}, [h('b', { text: m[2] }), h('span', {}, lab.length > 1 ? [lab[0], h('br'), lab[1]] : [w.slice(0, cut), h('br'), w.slice(cut + 1)])]);
          }))]),
        h('details', { class: 'jr-rules' }, [h('summary', { text: '적립금 지급이 제외되는 경우' }), h('ul', {}, [
          '상품 수령 후 20일 이상 지난 후기', '1만원 이하 상품의 후기', '착용 사진이 같은 포토 후기는 적립금 1회만 지급',
          '반품·시즌오프·품절된 상품의 후기', '비방글이나 게시판 성격과 관계없는 글은 이동 또는 삭제됩니다'].map(function (t) { return h('li', { text: t }); }))]),
      ]),
      h('div', { class: 'jr-head' }, [h('h2', { class: 'jr-title' }, ['Review'])]));
    var fixedHero = root.getAttribute('data-hero-img');  // 쇼핑몰에서 정한 대표 사진이 있으면 그걸 씀
    if (fixedHero) root.querySelector('.jr-hero-img').appendChild(h('img', { src: fixedHero, alt: '' }));
    get('/api/queens').then(function (d) {
      if (!d.items.length) { queenBox.remove(); return; }
      var heroImg = d.items[0].photos[0];
      if (heroImg && !fixedHero) root.querySelector('.jr-hero-img').appendChild(h('img', { src: img(heroImg.url), alt: '' }));
      queenBox.append(h('div', { class: 'jr-head' }, [h('h2', { class: 'jr-title', text: "This Month's Queen" }), h('span', { class: 'jr-sub', text: awardMonth(d.month).replace('-', '년 ').replace('년 0', '년 ') + '월 · 이달의 리뷰퀸' })]),
        h('div', { class: 'jr-qgrid' }, d.items.map(function (r) {
          return h('button', { type: 'button', class: 'jr-qcard', onclick: function () { lightbox(r, 0); } }, [
            r.photos[0] ? h('img', { src: img(r.photos[0].url), alt: '', loading: 'lazy' }) : h('div', { class: 'jr-noimg' }),
            stars(r.rating), h('p', { class: 'jr-text jr-clamp', text: r.content }),
            h('span', { class: 'jr-qmeta', text: (r.product_name || '') }),
            h('span', { class: 'jr-date', text: [r.name, r.height].filter(Boolean).join(' · ') })]);
        })));
    }).catch(function () { queenBox.remove(); });
    reviewList(root, {}, { showProduct: true, sort: 'recent' });  // 전체 리뷰 게시판은 최신순이 기본
  }

  // ---------- 리뷰 작성 ----------
  function writeMode(root, pnoIn, onClose) {
    var qs = new URLSearchParams(location.search);
    var pno = pnoIn || root.getAttribute('data-product') || qs.get('product_no') || '';
    var wait = h('div', { class: 'jr-empty', text: '확인하는 중이에요…' });
    root.appendChild(wait);
    function note(children) {
      root.innerHTML = '';
      root.appendChild(h('div', { class: 'jr-write jr-wnote' }, children.concat(onClose ? [h('p', {}, [h('a', { class: 'jr-link', href: '#', text: '닫기', onclick: function (e) { e.preventDefault(); onClose(); } })])] : [])));
    }
    getMember(function (member) {
      if (!member) {
        note([h('p', { text: '로그인 후 리뷰를 작성할 수 있어요.' }), h('p', {}, [h('a', { class: 'jr-link', href: '/member/login.html?returnUrl=' + encodeURIComponent(location.pathname + location.search + '#review-write'), text: '로그인하기' })])]);
        return;
      }
      get('/api/review-check', { token: member, product: pno }).then(function (c) {
        if (!c.can) {
          var RMSG = { already: '이 상품은 이미 리뷰를 써 주셨어요. 감사합니다.', blocked: '이 상품은 리뷰를 쓸 수 없는 상품이에요.',
            expired: '리뷰는 배송완료 후 30일까지 쓸 수 있어요.', not_shipped: '상품이 발송된 후부터 리뷰를 쓸 수 있어요.',
            not_bought: '이 상품을 구매하신 내역이 없어서 리뷰를 쓸 수 없어요.' };
          note([h('p', { text: RMSG[c.reason] || RMSG.not_bought }),
            h('p', { class: 'jr-sub', text: '구매하신 주문은 마이페이지 > 주문조회에서 확인할 수 있어요.' })]);
          return;
        }
        root.innerHTML = '';
        form(member, c.option || '');
      }).catch(function () { note([h('p', { text: '구매 내역을 확인하지 못했어요. 잠시 후 다시 시도해 주세요.' })]); });
    });
    function form(member, boughtOption) {
    var name = '';
    var st = { rating: 5, size: '', color: '', files: [] };
    function seg(label, opts, key) {
      var btns = opts.map(function (o) {
        var b = h('button', { type: 'button', class: 'jr-seg-btn', text: o[1], 'aria-pressed': 'false', onclick: function () {
          st[key] = st[key] === o[0] ? '' : o[0];
          btns.forEach(function (x) { x.setAttribute('aria-pressed', String(x === b && st[key] === o[0])); });
        } });
        return b;
      });
      return h('fieldset', { class: 'jr-field' }, [h('legend', { text: label }), h('div', { class: 'jr-seg' }, btns)]);
    }
    var starBtns = [1, 2, 3, 4, 5].map(function (n) {
      return h('button', { type: 'button', class: 'jr-star on', 'aria-label': n + '점', text: '★', onclick: function () {
        st.rating = n; starBtns.forEach(function (b, i) { b.classList.toggle('on', i < n); }); starLabel.textContent = ['', '별로예요', '그저 그래요', '괜찮아요', '좋아요', '최고예요'][n];
      } });
    });
    var starLabel = h('p', { class: 'jr-sub', text: '최고예요' });
    var ta = h('textarea', { class: 'jr-ta', maxlength: '1000', rows: '7', placeholder: '착용감, 소재, 핏을 자세히 남겨주시면 다른 고객님께 큰 도움이 돼요. (띄어쓰기 빼고 11자 이상)' });
    var cnt = h('span', { class: 'jr-sub', text: '0 / 1,000' });
    ta.addEventListener('input', function () { cnt.textContent = fmt(ta.value.length) + ' / 1,000'; });
    var sel = function (label, list) { return h('label', { class: 'jr-selbox' }, [h('span', { text: label }), h('select', { name: label }, [h('option', { value: '', text: '선택' })].concat(list.map(function (o) { return h('option', { value: o, text: o }); })))]); };
    var age = sel('연령대', AGES), wt = sel('몸무게', WEIGHTS), ht = sel('키', HEIGHTS);
    try { var saved = JSON.parse(localStorage.getItem('jsoo-review-body') || '{}'); age.querySelector('select').value = saved.age || ''; wt.querySelector('select').value = saved.weight || ''; ht.querySelector('select').value = saved.height || ''; } catch (e) {}
    var thumbs = h('div', { class: 'jr-thumbs' });
    var fileIn = h('input', { type: 'file', accept: 'image/*,video/mp4', multiple: true, class: 'jr-hidden', onchange: function () {
      Array.prototype.slice.call(fileIn.files).forEach(function (f) { if (st.files.length < 5) st.files.push(f); });
      fileIn.value = ''; drawThumbs();
    } });
    function drawThumbs() {
      thumbs.innerHTML = '';
      thumbs.appendChild(h('button', { type: 'button', class: 'jr-add', 'aria-label': '사진 추가', onclick: function () { fileIn.click(); } }, ['+', h('span', { text: st.files.length + ' / 5' })]));
      st.files.forEach(function (f, i) {
        var u = URL.createObjectURL(f);
        thumbs.appendChild(h('div', { class: 'jr-thumb' }, [f.type.indexOf('video') === 0 ? h('video', { src: u, muted: true }) : h('img', { src: u, alt: '' }),
          h('button', { type: 'button', 'aria-label': '사진 빼기', text: '×', onclick: function () { st.files.splice(i, 1); drawThumbs(); } })]));
      });
    }
    drawThumbs();
    var msg = h('p', { class: 'jr-msg', role: 'status' });
    var submit = h('button', { type: 'button', class: 'jr-submit', text: '리뷰 등록하기', onclick: send });
    root.append(h('div', { class: 'jr-write' }, [
      h('div', { class: 'jr-whead' }, [h('h2', { class: 'jr-wtitle', text: '리뷰 작성' }),
        onClose ? h('button', { type: 'button', class: 'jr-wclose', 'aria-label': '리뷰 작성 닫기', text: '×', onclick: onClose }) : null]),
      boughtOption ? h('p', { class: 'jr-sub jr-center', text: '구매 확인 · ' + boughtOption }) : null,
      h('div', { class: 'jr-field jr-center' }, [h('p', { text: '상품은 어떠셨나요?' }), h('div', { class: 'jr-starpick' }, starBtns), starLabel]),
      seg('사이즈는 어땠나요?', [['small', '작아요'], ['fit', '정사이즈'], ['large', '커요']], 'size'),
      seg('색상은 화면과 같았나요?', [['dark', '어두워요'], ['same', '같아요'], ['light', '밝아요']], 'color'),
      h('fieldset', { class: 'jr-field' }, [h('legend', {}, ['내 체형 정보 ', h('span', { class: 'jr-sub', text: '(선택)' })]), h('div', { class: 'jr-body3' }, [age, wt, ht])]),
      h('div', { class: 'jr-field' }, [h('p', { class: 'jr-label', text: '리뷰를 남겨주세요' }), ta, h('div', { class: 'jr-right' }, [cnt])]),
      h('div', { class: 'jr-field' }, [h('p', { class: 'jr-label' }, ['사진 첨부 ', h('span', { class: 'jr-sub', text: '최대 5장 · 착용 사진이면 더 좋아요' })]), thumbs, fileIn]),
      h('div', { class: 'jr-rewardbox' }, [h('b', { text: '리뷰 적립금 안내' }), h('p', { text: REWARD_TXT.slice(0, 2).join(' · ') }), h('p', { text: REWARD_TXT[2] }),
        h('p', {}, ['얼굴이 나온 착용 사진은 매달 1일 ', h('span', { class: 'jr-accent', text: '이달의 리뷰퀸' }), ' 후보가 돼요. (3분께 50,000원)'])]),
      msg, submit]));

    function shrink(file) {
      if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return Promise.resolve(file);
      return new Promise(function (ok) {
        var im = new Image();
        im.onload = function () {
          var s = Math.min(1, 1600 / Math.max(im.width, im.height));
          var c = document.createElement('canvas'); c.width = Math.round(im.width * s); c.height = Math.round(im.height * s);
          c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
          c.toBlob(function (b) { ok(b ? new File([b], 'photo.jpg', { type: 'image/jpeg' }) : file); }, 'image/jpeg', 0.85);
        };
        im.onerror = function () { ok(file); };
        im.src = URL.createObjectURL(file);
      });
    }
    function send() {
      var text = ta.value.trim();
      if (text.replace(/\s+/g, '').replace(/[\u3131-\u318E]/g, '').replace(/(.)\1+/g, '$1').length <= 10) { msg.textContent = '리뷰는 띄어쓰기를 빼고 11자 이상 써 주세요.'; ta.focus(); return; }
      submit.disabled = true; msg.textContent = '등록하는 중이에요…';
      var body = { age: age.querySelector('select').value, weight: wt.querySelector('select').value, height: ht.querySelector('select').value };
      try { localStorage.setItem('jsoo-review-body', JSON.stringify(body)); } catch (e) {}
      Promise.all(st.files.map(shrink)).then(function (files) {
        var fd = new FormData();
        fd.append('content', text); fd.append('rating', st.rating); fd.append('product_no', pno);
        fd.append('token', member); fd.append('name', name); fd.append('size_eval', st.size); fd.append('color_eval', st.color);
        fd.append('product_name', root.getAttribute('data-product-name') || ''); fd.append('option_text', root.getAttribute('data-option') || qs.get('option') || '');
        for (var k in body) fd.append(k, body[k]);
        files.forEach(function (f) { fd.append('photos', f); });
        return fetch(API + '/api/reviews', { method: 'POST', body: fd });
      }).then(function (r) { return r.json().then(function (d) { if (!r.ok) throw new Error(d.error || '등록하지 못했어요'); return d; }); })
        .then(function (d) {
          root.innerHTML = '';
          root.appendChild(h('div', { class: 'jr-done' }, [h('h2', { class: 'jr-wtitle', text: '리뷰가 등록됐어요' }),
            h('p', { text: d.status === 'pending' ? '확인 후 1~2일 안에 리뷰가 보여요. 적립금도 확인 후 지급돼요.' : '소중한 리뷰 감사합니다.' }),
            onClose ? h('button', { type: 'button', class: 'jr-submit', text: '닫기', onclick: onClose })
              : h('a', { class: 'jr-submit', href: pno ? '/product/detail.html?product_no=' + pno : '/', text: '상품으로 돌아가기' })]));
        }).catch(function (e) { msg.textContent = e.message; submit.disabled = false; });
    }
    }
  }

  // ---------- 스타일 (JSOO 톤) ----------
  var CSS = '\
#jsoo-review{font-family:Pretendard,"Apple SD Gothic Neo","Malgun Gothic",sans-serif;font-size:12px;letter-spacing:.5px;color:#111;max-width:1040px;margin:0 auto;padding:56px 20px 80px;box-sizing:border-box}\
#jsoo-review *{box-sizing:border-box}\
#jsoo-review button{font-family:inherit;cursor:pointer;letter-spacing:inherit}\
.jr-head{display:flex;justify-content:space-between;align-items:baseline;border-bottom:1px solid #111;padding-bottom:16px;margin-bottom:0}\
.jr-title{font-family:"Helvetica Neue",Helvetica,Arial,sans-serif;font-size:25px;font-weight:400;letter-spacing:-.3px;margin:0}\
.jr-count{font-size:13px;color:#555;font-family:inherit;margin-left:6px}\
.jr-link{font-size:13px;color:#111;text-decoration:none;border:0;border-bottom:1px solid #111;background:none;padding:0 0 2px}\
.jr-sub{color:#888;font-size:12px;margin:0}\
.jr-sum{display:grid;grid-template-columns:200px minmax(0,1fr) 300px;gap:48px;padding:32px 0;border-bottom:1px solid #e5e5e5}\
.jr-avg strong{display:block;font-family:"Helvetica Neue",Helvetica,Arial,sans-serif;font-size:40px;font-weight:300;letter-spacing:-1px;line-height:1}\
.jr-avg p{color:#555;margin:10px 0 0}\
.jr-stars{letter-spacing:2px;color:#111;font-size:12px}.jr-stars-off{color:#ccc}.jr-stars-x{position:relative;display:inline-block;white-space:nowrap;line-height:1}.jr-stars-x .jr-stars-on{position:absolute;left:0;top:0;overflow:hidden;color:#111}\
.jr-dist{display:flex;flex-direction:column;gap:10px}\
.jr-barrow{display:grid;grid-template-columns:56px 1fr 36px;align-items:center;gap:10px;color:#555}.jr-barrow.top{color:#111;font-weight:600}\
.jr-track{height:3px;background:#eee;display:block}.jr-fill{height:3px;background:#111;display:block}\
.jr-grid-head{display:flex;justify-content:space-between;margin-bottom:8px;color:#555}\
.jr-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:4px}\
.jr-gcell{aspect-ratio:3/4;border:0;padding:0;background:#efebe6;overflow:hidden}.jr-gcell img{width:100%;height:100%;object-fit:cover;display:block}\
#jsoo-review .jr-gcell.last{background:#111;color:#fff;font-size:13px}\
.jr-bar{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:20px 0;border-bottom:1px solid #e5e5e5;flex-wrap:wrap}\
.jr-chips{display:flex;gap:8px;flex-wrap:wrap}\
#jsoo-review .jr-chip{height:36px;padding:0 14px;border:1px solid #ddd;background:#fff;font-size:12px;border-radius:2px;color:#111}\
#jsoo-review .jr-chip.on{background:#111;border-color:#111;color:#fff}#jsoo-review select.jr-select{appearance:none;-webkit-appearance:none;padding-right:32px;background:#fff url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%2710%27 height=%276%27 viewBox=%270 0 10 6%27 fill=%27none%27 stroke=%27%23111%27 stroke-width=%271%27%3E%3Cpath d=%27M1 1l4 4 4-4%27/%3E%3C/svg%3E") no-repeat right 13px center;background-size:10px 6px}#jsoo-review select.jr-select.on{background-color:#111;background-image:url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%2710%27 height=%276%27 viewBox=%270 0 10 6%27 fill=%27none%27 stroke=%27%23fff%27 stroke-width=%271%27%3E%3Cpath d=%27M1 1l4 4 4-4%27/%3E%3C/svg%3E")}\
.jr-sort{display:flex;gap:16px}.jr-sort button{border:0;background:none;color:#888;font-size:12px;padding:4px 0}.jr-sort button.on{color:#111;font-weight:600}\
.jr-row{display:grid;grid-template-columns:180px minmax(0,1fr);gap:48px;padding:32px 0;border-bottom:1px solid #e5e5e5}\
.jr-who{display:flex;flex-direction:column;gap:6px}.jr-name{font-weight:600}.jr-date{color:#888}\
.jr-badge{align-self:flex-start;margin-top:6px;padding:3px 8px;border:1px solid #7d4a3c;color:#7d4a3c;font-size:11px}\
.jr-info{display:grid;grid-template-columns:44px auto;row-gap:4px;color:#555;margin:14px 0 0}#jsoo-review dl.jr-info{border:0!important;padding:0!important}.jr-info dt{color:#888}.jr-info dd{margin:0}\
.jr-body{display:flex;flex-direction:column;gap:14px;min-width:0}\
.jr-prod{align-self:flex-start;color:#111;text-decoration:none;border-bottom:1px solid #111;font-size:12px}\
.jr-line{display:flex;gap:14px;align-items:center;flex-wrap:wrap;color:#555}.jr-line b{color:#111;font-weight:600}\
.jr-text{margin:0;font-size:13px;line-height:1.75;white-space:pre-line;word-break:break-word;max-width:640px}\
.jr-photos{display:flex;gap:6px;flex-wrap:wrap}\
.jr-ph{width:120px;aspect-ratio:3/4;border:0;padding:0;background:#efebe6;overflow:hidden}.jr-ph img,.jr-ph video{width:100%;height:100%;object-fit:cover;display:block}\
.jr-like{background:none;border:1px solid #e5e5e5;height:32px;padding:0 12px;font-size:12px;color:#555;border-radius:2px}\
#jsoo-review .jr-more-wrap,.jr-lb .jr-more-wrap{margin:0;padding:64px 20px 110px;text-align:center}\
#jsoo-review button.jr-more,.jr-lb button.jr-more{display:block;box-sizing:border-box;width:100%;max-width:360px;height:48px;margin:0 auto;padding:0;border:1px solid #111;border-radius:0;background:#fff;font-family:inherit;font-size:13px;line-height:46px;font-weight:400;letter-spacing:normal;color:#111;cursor:pointer}\
#jsoo-review button.jr-more:hover,.jr-lb button.jr-more:hover{background:#111;color:#fff}\
#jsoo-review button.jr-more:disabled,.jr-lb button.jr-more:disabled{background:#fff;color:#8a8580;border-color:#d9d4cf;cursor:default}.jr-lb .jr-more-wrap{padding:40px 20px 16px}\
.jr-empty{padding:48px 0;text-align:center;color:#888}.jr-foot{text-align:center;color:#888;margin-top:24px}\
.jr-lb{position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:99999;display:flex;align-items:center;justify-content:center;padding:24px}\
.jr-lb-box{background:#fff;width:min(1100px,100%);max-height:90vh;display:grid;grid-template-columns:minmax(0,1.4fr) minmax(0,1fr);overflow:hidden;font-family:Pretendard,"Apple SD Gothic Neo","Malgun Gothic",sans-serif;font-size:12px;letter-spacing:.5px;color:#111}\
.jr-lb-left{position:relative;background:#f3f0ec;display:flex;align-items:center;justify-content:center;min-height:400px}\
.jr-lb-media img,.jr-lb-media video{max-width:100%;max-height:90vh;display:block}\
.jr-lb-nav{position:absolute;top:50%;transform:translateY(-50%);width:36px;height:36px;border:0;background:#fff;font-size:20px;cursor:pointer}.jr-prev{left:12px}.jr-next{right:12px}\
.jr-lb-count{position:absolute;bottom:12px;left:50%;transform:translateX(-50%);background:rgba(0,0,0,.6);color:#fff;padding:3px 8px;font-size:11px}\
.jr-lb-right{position:relative;padding:40px 32px;overflow:auto;display:flex;flex-direction:column;gap:12px}\
.jr-lb-close{position:absolute;top:12px;right:12px;width:36px;height:36px;border:0;background:none;font-size:24px;cursor:pointer;color:#111}\
.jr-lb-prod{color:#888;margin:0}.jr-info-inline{color:#555;margin:0}\
.jr-wall-box{display:block;padding:24px;overflow:auto}.jr-wall-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;position:relative}.jr-wall-head h3{font-family:"Helvetica Neue",Helvetica,Arial,sans-serif;font-weight:400;font-size:20px;margin:0}.jr-wall-box{padding:0 24px 24px}.jr-wall-head{position:sticky;top:0;z-index:2;background:#fff;margin:0 0 4px;padding:20px 0 14px}.jr-wall-head .jr-lb-close{position:static;flex:none;width:40px;height:40px;margin-right:-8px}\
.jr-wall{display:grid;grid-template-columns:repeat(6,1fr);gap:4px}.jr-wall .jr-ph{width:auto}\
.jr-hero{display:grid;grid-template-columns:400px minmax(0,1fr);gap:64px;align-items:center;padding-bottom:72px}\
.jr-hero-img{aspect-ratio:4/5;background:#e8e2db;overflow:hidden}.jr-hero-img img{width:100%;height:100%;object-fit:cover;display:block}\
.jr-hero-txt h1{font-family:"Helvetica Neue",Helvetica,Arial,sans-serif;font-size:34px;font-weight:400;letter-spacing:-.8px;margin:0 0 14px}\
.jr-hero-txt p{font-size:13px;line-height:1.75;color:#555;margin:0}.jr-hero-amt{margin-top:20px!important;color:#111!important}\
.jr-hero-amt strong{font-family:"Helvetica Neue",Helvetica,Arial,sans-serif;font-size:34px;font-weight:300;letter-spacing:-.8px}.jr-hero-amt span{color:#888;margin-left:12px;font-size:12px}\
.jr-queens{padding-bottom:72px}.jr-qgrid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:24px;padding-top:20px}\
.jr-qcard{display:flex;flex-direction:column;gap:10px;text-align:left;border:0;background:none;padding:0}.jr-qcard img,.jr-noimg{width:100%;aspect-ratio:3/4;object-fit:cover;background:#ece7e1;display:block}\
.jr-clamp{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}.jr-qmeta{color:#555;border-top:1px solid #e5e5e5;padding-top:10px}\
.jr-event{display:block;padding:48px 0 0;margin-bottom:72px}\
.jr-event h3{font-family:"Helvetica Neue",Helvetica,Arial,sans-serif;font-weight:400;font-size:18px;margin:0 0 6px}\
.jr-amounts{list-style:none;padding:0;margin:20px 0 0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));border-top:1px solid #111;border-bottom:1px solid #e5e5e5;text-align:center}.jr-amounts li{padding:22px 6px;border-right:1px solid #e5e5e5;display:flex;flex-direction:column;gap:6px}.jr-amounts li:last-child{border-right:0}.jr-amounts b{font-size:20px;font-weight:600;letter-spacing:.5px}.jr-amounts span{font-size:12px;color:#777;line-height:1.5}\
.jr-mine{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:14px}.jr-mine button{background:#fff;border:1px solid #ddd;height:30px;padding:0 12px;font-size:12px;color:#111;cursor:pointer}.jr-mine button:hover{border-color:#111}.jr-mine-msg{font-size:12px;color:#555;margin-right:4px}.jr-medit .jr-ta{width:100%;margin:10px 0 4px}.jr-stars-in .jr-star{background:none;border:0;font-size:20px;color:#ddd;padding:0 2px;cursor:pointer}.jr-stars-in .jr-star.on{color:#111}.jr-msg{font-size:12px;color:#b00;min-height:16px;margin:4px 0}.jr-rules summary{font-weight:400;font-size:12px;color:#777;cursor:pointer;list-style:none;display:flex;align-items:center;justify-content:space-between;padding:14px 0}.jr-rules summary::-webkit-details-marker{display:none}.jr-rules summary::after{content:"+";font-weight:300;font-size:16px;line-height:1;color:#777}.jr-rules[open] summary::after{content:"\\2212"}.jr-rules ul{padding-left:16px;color:#555;line-height:1.9;margin:12px 0 0}\
#jsoo-review .jr-field legend{visibility:visible!important;position:static!important;display:block!important;width:auto!important;height:auto!important;overflow:visible!important;clip:auto!important;font-size:13px!important;line-height:1.5!important;font-weight:600;margin:0 0 10px!important;padding:0!important;color:#111!important;text-indent:0!important}#jsoo-review fieldset.jr-field{border:0;margin:0;padding:0;min-width:0}.jr-wpanel[data-open]{padding:48px 0 56px;border-bottom:1px solid #e5e5e5;scroll-margin-top:90px}.jr-whead{position:relative}#jsoo-review .jr-wclose{position:absolute;right:0;top:-8px;width:36px;height:36px;border:0;background:none;font-size:22px;color:#111}.jr-wnote{text-align:center;gap:10px!important}.jr-wnote p{margin:0}.jr-write{max-width:560px;margin:0 auto;display:flex;flex-direction:column;gap:28px}.jr-wtitle{text-align:center;font-size:16px;font-weight:600;margin:0}\
.jr-field{border:0;padding:0;margin:0;display:flex;flex-direction:column;gap:10px}.jr-field legend,.jr-label{font-weight:600;margin:0 0 10px;padding:0}\
.jr-center{align-items:center;text-align:center}.jr-starpick{display:flex;gap:10px}.jr-star{border:0;background:none;font-size:30px;color:#ddd;padding:0}.jr-star.on{color:#111}\
.jr-seg{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}.jr-seg-btn{height:44px;border:1px solid #ddd;background:#fff;font-size:13px}#jsoo-review .jr-seg-btn[aria-pressed=true]{background:#111;color:#fff;border-color:#111}\
.jr-body3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}\
.jr-selbox{display:flex;align-items:center;height:44px;border:1px solid #ddd;padding:0 10px;gap:4px}.jr-selbox span{color:#888;flex:none}.jr-selbox select{flex:1;min-width:0;border:0;outline:0;background:none;font-size:12px;text-align:right}\
.jr-ta{width:100%;border:1px solid #ddd;padding:14px;font-size:13px;line-height:1.7;font-family:inherit;resize:vertical;border-radius:0}.jr-right{text-align:right}\
.jr-thumbs{display:flex;gap:6px;flex-wrap:wrap}.jr-add{width:72px;height:96px;border:.5px dashed #bbb;background:#fafafa;font-size:20px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px}.jr-add span{font-size:11px;color:#888}\
.jr-thumb{position:relative;width:72px;height:96px;background:#efebe6}.jr-thumb img,.jr-thumb video{width:100%;height:100%;object-fit:cover}.jr-thumb button{position:absolute;top:2px;right:2px;width:20px;height:20px;border:0;background:#111;color:#fff;font-size:12px;line-height:1}\
.jr-hidden{display:none}.jr-rewardbox{background:#f7f6f4;padding:18px;display:flex;flex-direction:column;gap:6px;color:#555;line-height:1.6}.jr-rewardbox b{color:#111}.jr-rewardbox p{margin:0}.jr-accent{color:#7d4a3c}\
.jr-submit{display:block;text-align:center;height:52px;line-height:52px;background:#111;color:#fff!important;border:0;font-size:14px;text-decoration:none;border-radius:2px;width:100%}.jr-submit:disabled{opacity:.5}\
.jr-msg{color:#7d4a3c;text-align:center;margin:0;min-height:1em}.jr-done{text-align:center;display:flex;flex-direction:column;gap:16px;max-width:400px;margin:0 auto}\
@media (max-width:768px){\
#jsoo-review{padding:28px 20px 56px}.jr-title{font-size:22px}\
.jr-sum{grid-template-columns:1fr;gap:20px;padding:20px 0}\
.jr-row{grid-template-columns:minmax(0,1fr);gap:12px;padding:24px 0}.jr-who,.jr-body{min-width:0}.jr-text{max-width:100%}#jsoo-review dl.jr-info{display:flex;flex-wrap:wrap;column-gap:6px;row-gap:2px;margin-top:6px}.jr-info dd{margin:0 10px 0 0}\
.jr-chips{flex-wrap:wrap;width:100%}.jr-chip{flex:none;border-radius:17px;height:34px}.jr-sort{width:100%;justify-content:flex-end}\
.jr-ph{width:108px}.jr-lb{padding:0}.jr-lb-box{grid-template-columns:1fr;max-height:100vh;height:100%;overflow:auto}.jr-lb-left{min-height:0;height:62vh;overflow:hidden}.jr-lb-media{width:100%;height:100%;display:flex;align-items:center;justify-content:center}.jr-lb-media img,.jr-lb-media video{max-width:100%;max-height:62vh;width:auto;height:auto;object-fit:contain}.jr-wall-box{height:100dvh;max-height:100dvh;padding:0 16px 16px}.jr-wall-head{padding:calc(env(safe-area-inset-top,0px) + 16px) 0 12px}\
.jr-wall{grid-template-columns:repeat(3,1fr)}\
.jr-hero{grid-template-columns:1fr;gap:24px;padding-bottom:44px}.jr-hero-img{margin:0 -20px}\
.jr-qgrid{display:flex;overflow-x:auto;gap:10px}.jr-qcard{flex:0 0 220px}\
.jr-event{padding:32px 0 0;margin-bottom:44px}.jr-amounts li{padding:16px 2px}.jr-amounts b{font-size:16px}.jr-amounts span{font-size:11px}}';

  function init() {
    if (!API) { console.warn('[jsoo-review] data-api 주소가 없어요'); return; }
    if (!document.getElementById('jsoo-review-css')) document.head.appendChild(h('style', { id: 'jsoo-review-css', text: CSS }));
    var root = document.getElementById('jsoo-review');
    if (!root || root.getAttribute('data-ready')) return;
    root.setAttribute('data-ready', '1');
    var mode = root.getAttribute('data-mode') || 'product';
    if (mode === 'total') totalMode(root);
    else if (mode === 'write') writeMode(root);
    else productMode(root);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
