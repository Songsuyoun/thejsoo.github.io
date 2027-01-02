/* 더제이수 지연 안내 — 직원 화면. 판단 규칙은 core.js, 저장소는 '더제이수 톡'과 같은 Firebase(jsoo-talk) */
(function () {
  'use strict';
  var C = window.DelayCore, $ = function (i) { return document.getElementById(i); };
  var ROUNDS = 'https://script.google.com/macros/s/AKfycbz1kR_wFxI3Hd3o9KwLvvti9IQcstZjaLzNgSkIJ9l3BA4S7VFGqfaKdr1Z1natPj0wZA/exec?action=rounds';
  var WAIT = 5 * 60000;
  firebase.initializeApp(window.JSOO_FIREBASE_CONFIG);
  var auth = firebase.auth(), db = firebase.firestore();
  if (window.DELAY_EMULATOR) window.DELAY_EMULATOR(auth, db);
  var me = null, owner = false, skew = 0, unsubs = [], loaded = {};
  var S = { orders: null, plan: {}, sent: [], jobs: [], cfg: { mode: 'off' }, staff: [], off: {}, seen: {}, sched: null, schedErr: false, pull: '' };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function now() { return Date.now() + skew; }
  function today() { return new Date(now() + 9 * 36e5).toISOString().slice(0, 10); }
  function hm(ms) { return new Date(ms + 9 * 36e5).toISOString().slice(11, 16); }
  function toast(t) { $('toast').textContent = t; $('toast').hidden = false; clearTimeout(toast.t); toast.t = setTimeout(function () { $('toast').hidden = true; }, 5000); }
  function fail(e) { console.error(e); toast('저장하지 못했습니다. 인터넷을 확인하고 다시 눌러주세요. (' + (e.code || e.message || '') + ')'); }

  // PC 시계가 틀려도 서버 시간으로 계산
  fetch('core.js?t=' + Date.now(), { method: 'HEAD', cache: 'no-store' }).then(function (r) { var d = Date.parse(r.headers.get('Date') || ''); if (!isNaN(d) && Math.abs(d - Date.now()) > 3000) skew = d - Date.now(); }).catch(function () {});

  /* ── 로그인 ── */
  $('in').onclick = $('out').onclick = function () {
    var p = new firebase.auth.GoogleAuthProvider(); p.setCustomParameters({ prompt: 'select_account' });
    auth.signInWithPopup(p).catch(function (e) { if (e.code !== 'auth/popup-closed-by-user') $('lmsg').textContent = '로그인하지 못했습니다. (' + e.code + ')'; });
  };
  $('acct').onclick = function () { auth.signOut(); };
  auth.onAuthStateChanged(function (u) {
    unsubs.forEach(function (f) { f(); }); unsubs = []; loaded = {}; me = null;
    $('app').hidden = true; $('login').hidden = false; $('in').hidden = !!(u && !u.isAnonymous); $('out').hidden = true;
    if (!u || u.isAnonymous) { $('lmsg').textContent = '등록된 직원만 쓸 수 있습니다.'; return; }
    $('lmsg').textContent = '불러오는 중입니다.';
    owner = u.email === window.JSOO_OWNER_EMAIL;
    db.collection('delayStaff').doc(u.email).get().then(function (d) {
      if (!d.exists && !owner) throw { code: 'permission-denied' };
      me = { email: u.email, name: (d.exists && d.data().name) || (owner ? '대표님' : u.email) };
      listen();
    }).catch(function (e) {
      $('out').hidden = false;
      $('lmsg').textContent = e.code === 'permission-denied' ? u.email + ' 계정은 아직 등록되지 않았습니다. 대표님께 등록을 요청해 주세요.' : '불러오지 못했습니다. 새로고침해 주세요. (' + (e.code || '') + ')';
    });
  });
  function on(name, ref, f) { unsubs.push(ref.onSnapshot(function (s) { f(s); loaded[name] = 1; draw(); }, function (e) { console.error(name, e); toast('불러오지 못했습니다. 새로고침해 주세요.'); })); }
  function rows(s) { return s.docs.map(function (d) { return Object.assign({ _id: d.id }, d.data()); }); }
  function listen() {
    var t = today();
    on('orders', db.doc('delay/orders'), function (d) { S.orders = d.exists ? d.data() : { orders: [], day: '' }; });
    on('plan', db.doc('delay/plan'), function (d) { S.plan = (d.exists && d.data().dates) || {}; });
    on('cfg', db.doc('delay/config'), function (d) { S.cfg = Object.assign({ mode: 'off' }, d.exists ? d.data() : {}); if (owner) { $('aMode').value = S.cfg.mode; $('aTel').value = S.cfg.testPhone || ''; } });
    on('sent', db.collection('delaySent').where('day', '>=', C.addDays(t, -100)), function (s) { S.sent = rows(s); });
    on('jobs', db.collection('delayJobs').where('day', '>=', C.addDays(t, -30)), function (s) { S.jobs = rows(s).sort(function (a, b) { return b.at - a.at; }); });
    if (owner) on('staff', db.collection('delayStaff'), function (s) { S.staff = rows(s); });
    getSched();
  }
  function getSched() {
    return fetch(ROUNDS).then(function (r) { return r.json(); }).then(function (j) { if (!j.rounds) throw new Error('rounds'); S.rounds = j.rounds; S.schedErr = false; draw(); }).catch(function (e) { console.error(e); S.schedErr = true; draw(); });
  }

  /* ── 계산 ── */
  function data() { return { orders: S.orders.orders || [], sched: S.rounds && !S.schedErr ? C.schedule(S.rounds, S.orders.orders) : null, hist: S.orders.hist || {}, base: S.orders.base || {}, sent: S.sent, plan: S.plan, today: today(), holidays: S.orders.holidays || [], cfg: S.cfg }; }
  // 오늘 승인해서 기다리는 중이거나 보내는 중인 고객은 목록에서 뺌
  function busy() { var b = {}; S.jobs.forEach(function (j) { if (/^(queued|sending|check)$/.test(j.status) || (j.status === 'practice' && j.day === today())) j.list.forEach(function (x) { b[x.phone] = 1; }); }); return b; }
  function targets() { var b = busy(); return C.targets(data()).filter(function (c) { return !b[c.phone]; }); }
  function isOn(c) { return c.ready && (S.off[c.phone] === undefined ? !c.hold : !S.off[c.phone]); }
  function stale() { return S.orders.day !== today(); }
  function dateCell(i) { return i.v === '미정' ? '<span class="s">' + (i.auto ? '날짜 없음, "입고 일정 확인 중"으로 발송' : '입고 일정 확인 중') + '</span>' : i.v ? '<span class="s">' + C.mdw(i.v) + ' 입고</span>' : '<span class="r" style="color:var(--warn)">입고일 필요</span>'; }
  function products(L) {
    var m = {};
    L.forEach(function (c) { c.items.forEach(function (i) { var p = m[i.k] = m[i.k] || { k: i.k, name: i.name, opt: i.opt, n: {}, v: i.auto ? '' : i.v }; p.n[c.phone] = 1; }); });
    return Object.keys(m).map(function (k) { m[k].cnt = Object.keys(m[k].n).length; return m[k]; }).sort(function (a, b) { return !!a.v - !!b.v || b.cnt - a.cnt || (a.name < b.name ? -1 : 1); });
  }
  // 대기 주문 전체에서 입고 예정 현황의 날짜가 저장된 날짜와 다른 상품
  function changed(sc) { var t = today(), m = {}; (S.orders.orders || []).forEach(function (o) { o.items.forEach(function (i) { var k = C.pkey(i.name, i.opt), d = sc[k]; if (!i.sold && d && d >= t && d !== C.valueOf(S.plan, k, t)) m[k] = d; }); }); return m; }
  // 순서가 입력 중에 바뀌지 않도록 처음 순서를 유지
  var order = [], filled = {}, openDone = false;   // filled: 처음 봤을 때 날짜가 있던 상품 → 아래에 접어 둠. 방금 넣은 상품은 자리를 옮기지 않음
  function stable(P) { P.forEach(function (p) { if (order.indexOf(p.k) < 0) order.push(p.k); }); return P.sort(function (a, b) { return order.indexOf(a.k) - order.indexOf(b.k); }); }

  /* ── 화면 ── */
  function draw() {
    if (!me || !loaded.orders || !loaded.plan || !loaded.cfg || !loaded.sent || !loaded.jobs) return;
    $('login').hidden = true; $('app').hidden = false; $('adm').hidden = !owner;
    var all = C.targets(data()), L = targets(), t = today(), sc = S.rounds ? C.schedule(S.rounds, S.orders.orders) : {}, P = stable(products(all)), K = L.filter(isOn), R = L.filter(function (c) { return c.ready; });
    $('asof').textContent = S.orders.day ? C.mdw(S.orders.day) + ' ' + S.orders.at + ' 기준, 주문 후 영업일 2일이 지난 미출고 주문' : '아직 주문을 불러온 적이 없습니다.';
    $('acct').textContent = me.name + ' 로그아웃';
    $('ex').textContent = (S.cfg.lateOnlyShops || C.DEFAULT.lateOnlyShops).join(', ');
    $('nAll').textContent = L.length + '명'; $('nReady').textContent = R.length + '명';
    $('nWait').textContent = P.filter(function (p) { return !p.v; }).length + '개';
    $('mode').className = 'mode ' + (stale() ? '' : S.cfg.mode);
    $('modet').innerHTML = (stale() ? '<b class="r" style="color:var(--warn)">오늘 명단이 아직 없어 승인할 수 없습니다.</b> 오전 11시 이후에도 이 안내가 보이면 CCTV PC가 켜져 있는지 확인해 주세요. ' : '') +
      (S.cfg.mode === 'off' ? '<b>연습 중입니다.</b> 승인해도 문자는 나가지 않습니다. 지금은 셀메이트에서 하던 대로 보내주세요.' : S.cfg.mode === 'test' ? '<b>시험 중입니다.</b> 승인하면 대표님 시험 번호로만 최대 3통 나갑니다.' : '');
    // 진행 중인 발송
    var act = S.jobs.filter(function (j) { return /^(queued|sending|check)$/.test(j.status); });
    $('jobs').hidden = !act.length;
    $('jobw').innerHTML = act.map(function (j) {
      var left = Math.ceil((j.sendAfter - now()) / 60000);
      return '<div class="jb"><p><b>' + j.n + '명 ' + (j.status === 'sending' ? '보내는 중입니다.' : j.status === 'check' ? '결과 확인이 필요합니다.' : '발송 대기 중입니다.') + '</b> ' +
        (j.status === 'check' ? '셀메이트 메시지 전송 리스트에서 실제로 나갔는지 확인해 주세요.' : j.status === 'queued' ? (left > 0 ? left + '분 뒤 발송을 시작하고, 그 전에는 취소할 수 있습니다.' : '곧 발송합니다.') : '') + ' <span class="by">' + esc(j.byName) + ', ' + hm(j.at) + ' 승인</span></p>' + (j.status === 'queued' ? '<button data-x="' + j._id + '">발송 취소</button>' : '') + '</div>';
    }).join('');
    // 상품
    var focus = document.activeElement && document.activeElement.id;
    P.forEach(function (p) { if (!(p.k in filled)) filled[p.k] = !!p.v; });
    var row = function (p) {
      var raw = S.plan[p.k] || {}, id = order.indexOf(p.k), past = raw.d && raw.d < t && !raw.un, s = sc[p.k], v = p.v;
      var msg = p.cnt + '명 대기' + (v === '미정' ? ', "입고 일정 확인 중"으로 발송' : v ? ', ' + C.mdw(v) + (C.isWork(v, S.orders.holidays) ? '' : ' 쉬는 날이에요. 날짜를 확인해 주세요') : past ? ', 넣은 날짜(' + C.md(raw.d) + ')가 지났어요. 새 날짜를 넣어주세요' : (s && s >= t ? ', [일정 가져오기]를 누르면 채워져요' : ''));
      var diff = s && s >= t && s !== v ? '<div class="s">입고 예정 현황에는 <b>' + C.mdw(s) + '</b></div>' : '';
      return '<div class="pr"><div><b>' + esc(C.showName(p.name)) + '</b> <span class="s">' + esc(p.opt) + '</span><div class="s" ' + (v ? '' : 'style="color:var(--warn);font-weight:600"') + '>' + msg + '</div>' + diff + (raw.by && (v || past) ? '<div class="by">' + (raw.src === 'got' ? '일정에서 가져옴, ' : '') + esc(raw.by) + '</div>' : '') + '</div>' +
        '<div class="in"><input type="date" id="d-' + id + '" data-k="' + esc(p.k) + '" class="' + (v ? '' : 'need') + '" min="' + t + '" max="' + C.addDays(t, 365) + '" value="' + (raw.d || '') + '"' + (raw.un ? ' disabled' : '') + ' aria-label="' + esc(C.showName(p.name) + ' ' + p.opt) + ' 입고일"><label class="un"><input type="checkbox" id="u-' + id + '" data-k="' + esc(p.k) + '"' + (raw.un ? ' checked' : '') + '> 날짜 미정</label></div></div>';
    };
    var todo = P.filter(function (p) { return !filled[p.k]; }), done = P.filter(function (p) { return filled[p.k]; });
    $('prods').innerHTML = (todo.length ? '<h3 class="gh">날짜를 넣을 상품 ' + todo.filter(function (p) { return !p.v; }).length + '개</h3>' + todo.map(row).join('') : '<p class="empty">' + (done.length ? '모든 상품에 날짜가 있습니다.' : '입고일이 필요한 상품이 없습니다.') + '</p>') +
      (done.length ? '<details id="doneBox"' + (openDone ? ' open' : '') + '><summary>날짜가 있는 상품 ' + done.length + '개</summary>' + done.map(row).join('') + '</details>' : '');
    if ($('doneBox')) $('doneBox').ontoggle = function () { openDone = this.open; };
    if (focus && $(focus) && focus !== 'toast') $(focus).focus();
    var ch = Object.keys(changed(sc)).length;
    $('pull').disabled = !S.rounds && !S.schedErr;
    $('pulled').hidden = !S.pull && !S.schedErr && !ch; $('pulled').innerHTML = S.schedErr ? '입고 예정 현황을 읽지 못했습니다. [일정 가져오기]를 다시 눌러주세요.' : ch ? '<b>입고 예정 현황과 날짜가 다른 상품이 ' + ch + '개 있습니다.</b> [일정 가져오기]를 누르면 그 날짜로 맞춥니다.' : S.pull;
    // 고객
    $('list').innerHTML = L.length ? L.map(function (c) {
      var on = isOn(c);
      return '<div class="cu ' + (on ? '' : 'off') + '"><input type="checkbox" data-c="' + c.phone + '"' + (on ? ' checked' : '') + (c.ready ? '' : ' disabled') + ' aria-label="' + esc(c.name) + ' 고객에게 보내기"><div><b>' + esc(c.name) + '</b><span class="tag ' + (/지남$|늦어짐/.test(c.why) && !/^미정/.test(c.why) ? 'w2' : '') + '">' + c.why + '</span>' + (c.ex ? '<span class="tag">교환</span>' : '') + (c.hold ? '<span class="tag w2">취소·반품 처리 중</span>' : '') + (c.early ? '<span class="tag">영업일 4일부터 발송</span>' : '') + (c.noTel ? '<span class="tag w2">휴대폰 번호 아님, 따로 연락</span>' : '') +
        ' <span class="s">' + esc(c.shop) + ', 주문 후 ' + c.days + '일, ' + c.phone.slice(-4) + '</span><ul>' + c.items.map(function (i) { return '<li>' + esc(C.showName(i.name)) + ' <span class="s">' + esc(i.opt) + '</span> ' + dateCell(i) + (i.told ? ' <span class="by">' + (i.page ? '주문 때 입고일: ' : '지난 안내: ') + (i.told === '미정' ? '날짜 미정' : C.md(i.told)) + '</span>' : '') + '</li>'; }).join('') + '</ul></div><button data-m="' + c.phone + '"' + (c.ready ? '' : ' disabled') + '>문구 보기</button></div>';
    }).join('') : '<p class="empty">' + (stale() ? '오늘 명단을 기다리고 있습니다.' : '지금 안내할 고객이 없습니다.') + '</p>';
    $('all').checked = R.length > 0 && K.length === R.length; $('all').indeterminate = K.length > 0 && K.length < R.length; $('all').disabled = !R.length;
    var w = L.length - R.length; $('held').textContent = w ? '보낼 수 없어 보류 ' + w + '명' : '';
    $('sum').innerHTML = K.length ? '<b>' + K.length + '명, ' + '약 ' + (K.length * 13).toLocaleString() + '원</b> <span class="s">카톡 1통 13원, 문자로 나가면 45원 (부가세 별도)</span>' : '보낼 고객이 없습니다.';
    $('go').textContent = K.length + '명에게 ' + (S.cfg.mode === 'off' ? '연습 승인' : '발송 승인'); $('go').disabled = !K.length || stale() || sendingNow;
    $('tpl').innerHTML = Object.keys(C.NAMES).map(function (k) { return '<div><b>' + C.NAMES[k] + '</b><p class="tp">' + esc(C.TEMPLATES[k].replace('{상품}', k === 'none' ? '상품 이름 (옵션)\n▶ 입고 일정 확인 중' : k === 'change' ? '상품 이름 (옵션)\n▶ 1월 20일(수) 입고로 변경' : '상품 이름 (옵션)\n▶ 1월 13일(수) 입고 예정')) + '</p></div>'; }).join('');
    var ST = { done: '발송 완료', practice: '연습', cancelled: '취소함', failed: '보내지 못함', queued: '대기 중', sending: '보내는 중', check: '확인 필요' };
    $('lc').textContent = S.jobs.length ? '최근 30일 ' + S.jobs.length + '건' : '';
    $('log').innerHTML = S.jobs.length ? S.jobs.map(function (j) { var c = j.count; return '<p><b>' + C.mdw(j.day) + ' ' + hm(j.at) + ', ' + j.n + '명 ' + (j.sendMode === 'test' ? '시험 ' : '') + ST[j.status] + '</b> ' + (c ? '성공 ' + c.ok + (c.kakao !== undefined && c.ok ? ' (카톡 ' + c.kakao + ', 문자 ' + c.sms + ')' : '') + (c.fail ? ', 실패 ' + c.fail : '') + (c.skip ? ', 출고되어 뺌 ' + c.skip : '') + (c.unknown ? ', 확인 필요 ' + c.unknown : '') : '') + (j.note ? ' <span style="color:var(--warn)">' + esc(j.note) + '</span>' : '') + '<br><span class="s">' + esc(j.byName) + ' 승인: ' + esc(j.list.map(function (x) { return x.name; }).join(', ')) + '</span></p>'; }).join('') : '<p class="s">아직 승인한 문자가 없습니다.</p>';
    if (owner) $('aList').innerHTML = S.staff.map(function (s) { return '<li><span>' + esc(s.name) + ' <span class="s">' + esc(s._id) + '</span></span><button data-del="' + esc(s._id) + '">빼기</button></li>'; }).join('') || '<li class="s">아직 없습니다.</li>';
  }
  setInterval(function () { if (S.jobs.some(function (j) { return j.status === 'queued'; })) draw(); }, 20000);

  /* ── 동작 ── */
  var yes = null, sendingNow = false;
  function ask(h, b, y, f) { $('dh').textContent = h; $('db').innerHTML = b; $('dy').hidden = !y; $('dy').textContent = y || ''; $('dx').textContent = y ? '돌아가기' : '닫기'; yes = f; $('dlg').showModal(); }
  $('dx').onclick = function () { $('dlg').close(); }; $('dy').onclick = function () { $('dlg').close(); if (yes) yes(); };
  function savePlan(m) { return db.doc('delay/plan').set({ dates: m }, { merge: true }).catch(fail); }
  $('prods').addEventListener('change', function (e) {
    var k = e.target.dataset.k; if (!k) return; var m = {};
    if (e.target.type === 'checkbox') m[k] = { un: e.target.checked, by: me.name, src: 'hand', at: now() };
    else { var v = e.target.value; if (v && (v < today() || v > C.addDays(today(), 365))) { toast('오늘부터 1년 안의 날짜를 넣어주세요.'); draw(); return; } m[k] = { d: v, un: false, by: me.name, src: 'hand', at: now() }; }
    savePlan(m);
  });
  $('pull').onclick = function () {
    $('pull').disabled = true;
    getSched().then(function () {
      if (S.schedErr) return;
      var sc = C.schedule(S.rounds, S.orders.orders), P = products(C.targets(data())), ch = changed(sc), m = {}, none = [], buy = [], got = 0;
      Object.keys(ch).forEach(function (k) { got++; m[k] = { d: ch[k], un: false, by: me.name, src: 'got', at: now() }; });
      P.forEach(function (p) {
        var d = sc[p.k];
        if (!(d && d >= today()) && !p.v) (p.k in sc ? none : buy).push(C.showName(p.name) + ' ' + p.opt);
      });
      var left = none.length + buy.length;
      S.pull = '<b>' + (got ? got + '개 상품의 입고일을 가져왔습니다.' : '새로 가져올 입고일이 없습니다.') + '</b>' + (left ? ' 아래 <b>' + left + '개</b> 상품만 직접 넣어주세요.' : ' 직접 넣을 상품이 없습니다.');
      order = []; filled = {};   // 가져온 뒤에는 넣어야 할 상품이 위로 오게 다시 정렬
      P.forEach(function (p) { var d = sc[p.k]; filled[p.k] = !!(p.v || (d && d >= today())); });
      if (got) savePlan(m); draw();
    });
  };
  $('list').addEventListener('change', function (e) { var p = e.target.dataset.c; if (p) { S.off[p] = !e.target.checked; draw(); var n = document.querySelector('[data-c="' + p + '"]'); if (n) n.focus(); } });
  $('list').addEventListener('click', function (e) { var p = e.target.dataset.m; if (!p) return; var c = targets().filter(function (x) { return x.phone === p; })[0]; if (c) ask(c.name + ' 고객이 받을 메시지', (c.ex ? '' : '<p class="s">카톡 제목</p><p class="kt">' + esc(C.title(c)) + '</p>') + '<p class="msg">' + esc(C.message(c)) + '</p><p class="s">' + C.NAMES[c.kind] + ' 문구. ' + (c.ex ? '교환 상품이라 문자로 나갑니다.' : '카톡을 못 받으면 제목 없이 문자로 나갑니다.') + '</p>'); });
  $('all').onchange = function (e) { targets().forEach(function (c) { if (c.ready) S.off[c.phone] = !e.target.checked; }); draw(); };
  $('go').onclick = function () {
    var L = targets(), K = L.filter(isOn), mode = S.cfg.mode;
    var long = K.filter(function (c) { return C.bytes(C.message(c)) > C.DEFAULT.maxBytes; });
    if (long.length) { ask('문구가 너무 긴 고객이 있습니다', '<p>' + esc(long.map(function (c) { return c.name; }).join(', ')) + ' 고객은 상품이 많아 한 통에 담기지 않습니다. 체크를 풀고 따로 안내해 주세요.</p>'); return; }
    var wait = L.filter(function (c) { return !c.ready; }).length, off = L.length - wait - K.length;
    ask(K.length + '명에게 보낼까요?', '<ul>' + Object.keys(C.NAMES).map(function (k) { var n = K.filter(function (c) { return c.kind === k; }).length; return n ? '<li>' + C.NAMES[k] + ' 문구 ' + n + '명</li>' : ''; }).join('') + '</ul>' +
      (mode === 'off' ? '<p><b>연습 중이라 문자는 나가지 않습니다.</b> 기록만 남습니다.</p>' : mode === 'test' ? '<p><b>시험 중이라 시험 번호로만 최대 3통 나갑니다.</b></p>' : '<p>승인하고 5분 뒤에 발송을 시작합니다. 그 전에는 취소할 수 있습니다.</p>') +
      (wait || off ? '<p class="s">이번에 빠지는 고객: ' + [wait && '입고일 없음 등 ' + wait + '명', off && '체크 풀림 ' + off + '명'].filter(Boolean).join(', ') + '. 다음 영업일 명단에 다시 올라옵니다.</p>' : ''),
      mode === 'off' ? '연습 승인' : '발송 승인', function () {
        var at = now(), list = K.map(function (c) { return C.jobItem(c); });
        sendingNow = true; draw();
        db.collection('delayJobs').add({ status: mode === 'off' ? 'practice' : 'queued', day: today(), at: at, sendAfter: at + WAIT, by: me.email, byName: me.name, n: list.length, list: list })
          .then(function () { scrollTo({ top: 0 }); toast(mode === 'off' ? '연습으로 기록했습니다. 문자는 나가지 않았습니다.' : '승인했습니다. 5분 뒤 발송을 시작합니다.'); }).catch(fail).then(function () { sendingNow = false; draw(); });
      });
  };
  $('jobw').addEventListener('click', function (e) { var id = e.target.dataset.x; if (id) db.collection('delayJobs').doc(id).update({ status: 'cancelled', cancelBy: me.name }).then(function () { toast('발송을 취소했습니다.'); }).catch(function (x) { toast(x.code === 'permission-denied' ? '이미 발송이 시작되어 취소할 수 없습니다.' : '취소하지 못했습니다. 다시 눌러주세요.'); }); });
  /* 관리 */
  $('aSave').onclick = function () {
    var m = $('aMode').value, tel = $('aTel').value.replace(/\D/g, '');
    if (m === 'test' && !/^01\d{8,9}$/.test(tel)) { toast('시험 번호를 넣어주세요.'); return; }
    var go = function () { db.doc('delay/config').set({ mode: m, testPhone: tel }, { merge: true }).then(function () { toast('저장했습니다.'); }).catch(fail); };
    if (m === 'live' && S.cfg.mode !== 'live') ask('실제 발송으로 바꿀까요?', '<p>지금부터 직원이 승인하면 고객에게 문자가 나갑니다.</p>', '실제 발송 시작', go); else go();
  };
  $('aAdd').onclick = function () { var m = $('aMail').value.trim().toLowerCase(), n = $('aName').value.trim(); if (!/^\S+@\S+\.\S+$/.test(m) || !n) { toast('이메일과 이름을 넣어주세요.'); return; } db.collection('delayStaff').doc(m).set({ name: n }).then(function () { $('aMail').value = $('aName').value = ''; }).catch(fail); };
  $('aList').addEventListener('click', function (e) { var m = e.target.dataset.del; if (m) ask('승인 직원에서 뺄까요?', '<p>' + esc(m) + '</p>', '빼기', function () { db.collection('delayStaff').doc(m).delete().catch(fail); }); });
})();
