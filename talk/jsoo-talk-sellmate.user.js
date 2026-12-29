// ==UserScript==
// @name         더제이수 톡 · 셀메이트 연결
// @namespace    thejsoo
// @version      1.2.1
// @description  더제이수 톡 직원 상담 화면에 셀메이트 주문·CS메모를 띄우고, 상담 내용을 셀메이트 CS메모로 저장합니다 (저장은 직원이 버튼을 눌러야만 해요)
// @match        https://songsuyoun.github.io/thejsoo.github.io/talk/*
// @match        https://*.sellmate.co.kr/*
// @run-at       document-idle
// @noframes
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_addValueChangeListener
// @grant        unsafeWindow
// @downloadURL  https://songsuyoun.github.io/thejsoo.github.io/talk/jsoo-talk-sellmate.user.js
// @updateURL    https://songsuyoun.github.io/thejsoo.github.io/talk/jsoo-talk-sellmate.user.js
// ==/UserScript==

(function () {
  'use strict';
  const VER = '1.2.1';
  const CS_URL = 'https://thejsoo.sellmate.co.kr/cs/new_cs_frame.asp';
  const ALIVE_MS = 45000;
  if (/\.sellmate\.co\.kr$/.test(location.hostname)) { sellmateSide(); return; }
  talkSide();

  /* =========================== 톡 직원 화면 =========================== */
  function talkSide() {
    document.documentElement.dataset.jtSm = VER;
    const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const won = n => n ? Number(n).toLocaleString('ko-KR') + '원' : '';
    const alive = () => Date.now() - GM_getValue('jt_alive', 0) < ALIVE_MS;
    let conv = null;          // 지금 보고 있는 상담 정보
    const st = {};            // 상담별 상태 {q, pick, loading, res, err, saving, saveMsg, draft, kind, done}
    let pending = null;       // {rid, convId, type}

    function readConv() { try { return JSON.parse(document.documentElement.dataset.jtConv || 'null'); } catch (e) { return null; } }
    function defaultQuery(c) {
      if (c.orderNo) return c.orderNo;
      const p = String(c.phone || '').replace(/\D/g, '');
      if (/^01\d{8,9}$/.test(p)) return p;
      return c.name || '';
    }
    function s() { if (!conv) return null; return st[conv.convId] || (st[conv.convId] = { q: defaultQuery(conv), pick: 0, kind: '선택안함', done: true, draft: '' }); }

    function send(type, extra) {
      const x = s(); if (!x) return;
      if (!x.q) { x.err = '고객 이름·전화번호·주문번호가 없어요. 아래 검색칸에 넣고 [찾기]를 눌러 주세요'; draw(); return; }
      const rid = Math.random().toString(36).slice(2) + Date.now();
      pending = { rid, convId: conv.convId, type };
      if (type === 'save') { x.saving = true; x.saveMsg = ''; } else { x.loading = true; x.err = ''; }
      GM_setValue('jt_req', Object.assign({ rid, type, text: x.q, pick: x.pick || 0, at: Date.now() }, extra || {}));
      const myRid = rid;
      setTimeout(() => {
        if (!pending || pending.rid !== myRid) return;
        const y = st[pending.convId]; pending = null;
        const msg = alive() ? '셀메이트가 응답하지 않아요. 셀메이트 CS관리 탭을 새로고침(F5) 해 주세요' : '셀메이트 CS관리 탭이 열려 있지 않아요. 아래 [셀메이트 CS관리 열기]를 눌러 주세요';
        if (y) { if (type === 'save') { y.saving = false; y.saveMsg = '⚠ ' + msg + ' (저장 여부는 셀메이트에서 직접 확인해 주세요)'; popup('셀메이트 저장이 확인되지 않았어요', msg + '\n저장됐는지 셀메이트에서 직접 확인해 주세요.'); } else { y.loading = false; y.err = msg; } }
        draw();
      }, type === 'save' ? 60000 : 25000);
      draw();
    }

    GM_addValueChangeListener('jt_res', (k, o, res) => {
      if (!res || !pending || res.rid !== pending.rid) return;
      const x = st[pending.convId]; const type = pending.type; pending = null;
      if (!x) return;
      if (type === 'save') {
        x.saving = false;
        x.saveMsg = res.ok && res.saved ? '✔ 셀메이트 CS메모에 저장했어요' : '⚠ ' + (res.msg || '저장됐는지 확인이 안 돼요. 셀메이트에서 직접 확인해 주세요');
        if (!(res.ok && res.saved)) popup('셀메이트에 저장되지 않았어요', res.msg || '저장됐는지 확인이 안 돼요. 셀메이트에서 직접 확인해 주세요.');
        if (res.ok && res.saved) { x.draft = ''; x.imp = false; }
        if (res.memos) x.res = Object.assign({}, x.res || {}, { memos: res.memos });
      } else {
        x.loading = false;
        if (res.ok) { x.res = res; x.err = ''; x.pick = res.pick || 0; } else { x.res = null; x.err = res.msg || '셀메이트에서 찾지 못했어요'; }
      }
      draw();
    });
    GM_addValueChangeListener('jt_alive', () => { const b = document.getElementById('smBox'); if (b && b.querySelector('.jt-dot')) b.querySelector('.jt-dot').outerHTML = dot(); topBar(); });

    function dot() {
      return alive() ? '<span class="jt-dot" style="font-size:11px;color:#2E7D4F">● 셀메이트 연결</span>' : '<span class="jt-dot" style="font-size:11px;color:#B0533C">● 셀메이트 끊김</span>';
    }

    // 팝업 (저장 실패 등)
    function popup(title, msg) {
      const old = document.getElementById('jtPop'); if (old) old.remove();
      const d = document.createElement('div'); d.id = 'jtPop';
      d.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(20,18,16,.45);display:flex;align-items:center;justify-content:center';
      d.innerHTML = '<div style="background:#fff;border-radius:14px;width:min(360px,90vw);padding:20px 20px 16px;box-shadow:0 12px 40px rgba(0,0,0,.25);font-family:inherit">' +
        '<div style="font-size:15px;font-weight:700;color:#B3261E;margin-bottom:8px">⚠ ' + esc(title) + '</div>' +
        '<div style="font-size:13px;line-height:1.6;color:#3D3935;white-space:pre-line">' + esc(msg) + '</div>' +
        '<div style="display:flex;gap:8px;justify-content:flex-end;margin-top:16px">' +
        '<button id="jtPopOpen" style="border:1px solid #E2DFDB;background:#fff;border-radius:8px;padding:7px 12px;font-size:13px;cursor:pointer">셀메이트 열기</button>' +
        '<button id="jtPopOk" style="border:0;background:#1D1D1D;color:#fff;border-radius:8px;padding:7px 16px;font-size:13px;cursor:pointer">확인</button></div></div>';
      document.body.appendChild(d);
      d.querySelector('#jtPopOk').onclick = () => d.remove();
      d.querySelector('#jtPopOpen').onclick = () => { const w = window.open(CS_URL, 'jt_sellmate'); try { w && w.focus(); } catch (e) {} d.remove(); };
      d.onclick = e => { if (e.target === d) d.remove(); };
    }
    // 위쪽 메뉴의 셀메이트 연결 표시 + [갱신]
    let refreshing = 0;
    function topBar() {
      let t = document.getElementById('jtTop');
      const anchor = document.getElementById('notiBtn');
      if (!t) {
        if (!anchor || !anchor.parentNode) return;
        t = document.createElement('span'); t.id = 'jtTop';
        t.style.cssText = 'display:inline-flex;align-items:center;gap:6px;border:1px solid #5A5651;border-radius:14px;padding:3px 4px 3px 11px;font-size:12px;color:#D6D3CF;margin-right:6px;white-space:nowrap';
        t.innerHTML = '<span id="jtTopS"></span><button id="jtTopR" type="button" style="border:0;background:#3A3632;color:#fff;border-radius:10px;font-size:11.5px;padding:3px 9px;cursor:pointer">셀메이트 갱신</button>';
        anchor.parentNode.insertBefore(t, anchor);
        t.querySelector('#jtTopR').onclick = refreshLink;
        t.querySelector('#jtTopS').style.cursor = 'pointer'; t.querySelector('#jtTopS').title = '셀메이트 창 열기';
        t.querySelector('#jtTopS').onclick = () => { const w = window.open(CS_URL, 'jt_sellmate'); try { w && w.focus(); } catch (e) {} };
      }
      const sEl = t.querySelector('#jtTopS');
      if (Date.now() < refreshing) sEl.innerHTML = '<span style="color:#E8C77A">● 셀메이트 갱신 중…</span>';
      else sEl.innerHTML = alive() ? '<span style="color:#7FD39A">● 셀메이트 연결</span>' : '<span style="color:#F08C7A">● 셀메이트 끊김</span>';
    }
    function refreshLink() {
      // 셀메이트 CS관리 창을 앞으로 띄워요 (새로 열면서 새로고침도 돼요). 다른 셀메이트 탭도 함께 새로고침
      GM_setValue('jt_cmd', { type: 'reload', at: Date.now() });
      const w = window.open(CS_URL, 'jt_sellmate'); try { w && w.focus(); } catch (e) {}
      GM_setValue('jt_alive', 0);
      refreshing = Date.now() + 15000; topBar();
      const t0 = Date.now();
      const iv = setInterval(() => {
        if (alive() || Date.now() - t0 > 15000) {
          clearInterval(iv); refreshing = 0; topBar();
          if (alive() && conv) { const x = st[conv.convId]; if (x) { x.res = null; x.err = ''; x.loading = false; } pending = null; send('search'); }
          else if (!alive()) popup('셀메이트에 연결되지 않았어요', '셀메이트 CS관리 탭에서 로그인돼 있는지 확인해 주세요.\n로그인 후 다시 [셀메이트 갱신]을 눌러 주세요.');
          draw();
        }
      }, 1000);
    }

    function injectCss() {
      if (document.getElementById('jtCss')) return;
      const st = document.createElement('style'); st.id = 'jtCss';
      st.textContent = [
        '#smBox .jt-hd{display:flex;justify-content:space-between;align-items:center;margin-bottom:2px}',
        '#smBox .jt-sec{font-size:12px;font-weight:700;color:#1D1D1D;margin:14px 0 6px}',
        '#smBox .jt-sub{font-weight:400;color:#8A8178;font-size:11px}',
        '#smBox .jt-note{font-size:12px;color:#6B645D;margin-top:6px;line-height:1.5}',
        '#smBox .jt-order{cursor:pointer;padding:8px 10px;margin-top:6px;border-radius:10px;border:1px solid #EEEBE7;background:#fff}',
        '#smBox .jt-order.on{border-color:#1D1D1D;background:#F8F7F5}',
        '#smBox .jt-r1{display:flex;align-items:center;gap:6px;font-size:13px}',
        '#smBox .jt-shop{font-size:11px;color:#8A8178}',
        '#smBox .jt-go{margin-left:auto;font-size:11px;color:#8A6D3B;text-decoration:underline}',
        '#smBox .jt-r2{font-size:12px;color:#6B645D;margin-top:2px;line-height:1.5}',
        '#smBox .jt-item{padding:6px 0;border-bottom:1px solid #F2F0ED}',
        '#smBox .jt-item:last-child{border-bottom:0}',
        '#smBox .jt-name{font-size:12.5px;line-height:1.45;color:#1D1D1D}',
        '#smBox .jt-chip{display:inline-block;font-size:10.5px;padding:1px 7px;border-radius:9px;background:#ECEAE7;color:#3D3935;line-height:16px;vertical-align:1px}',
        '#smBox .jt-chip.ok{background:#E3F1E7;color:#2E6B43}',
        '#smBox .jt-chip.warn{background:#FDEBD8;color:#9A4F12}',
        '#smBox .jt-memo{padding:8px 10px;margin-top:6px;border-radius:10px;background:#F8F7F5;border-left:3px solid transparent;cursor:pointer}',
        '#smBox .jt-memo.imp{background:#FDF3EF;border-left-color:#C8553D}',
        '#smBox .jt-memo.dead{opacity:.55;cursor:default}',
        '#smBox .jt-memo.dead .jt-body{text-decoration:line-through}',
        '#smBox .jt-mh{display:flex;align-items:center;gap:6px;flex-wrap:wrap}',
        '#smBox .jt-imp{font-size:11px;font-weight:700;color:#C8553D}',
        '#smBox .jt-meta{font-size:11px;color:#8A8178}',
        '#smBox .jt-edit{margin-left:auto;font-size:11px;color:#8A6D3B;text-decoration:underline}',
        '#smBox .jt-body{font-size:12.5px;line-height:1.55;color:#2A2622;margin-top:4px;word-break:keep-all}',
        '#smBox .jt-dead{margin-top:6px;font-size:12px;color:#8A8178}',
        '#smBox .jt-dead summary{cursor:pointer}',
        '#smBox .jt-write{margin-top:14px;border-top:1px solid #F0EEEB;padding-top:12px}',
        '#smBox .jt-write textarea{width:100%;box-sizing:border-box;border:1px solid #E2DFDB;border-radius:8px;padding:8px;font:inherit;font-size:12.5px;resize:vertical}',
        '#smBox .jt-opts{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:6px;font-size:12px}',
        '#smBox .jt-opts select{height:30px;border:1px solid #E2DFDB;border-radius:8px;padding:0 6px;font-size:12px;background:#fff}',
        '#smBox .jt-seg{display:inline-flex;border:1px solid #E2DFDB;border-radius:8px;overflow:hidden}',
        '#smBox .jt-seg label{cursor:pointer}',
        '#smBox .jt-seg input{display:none}',
        '#smBox .jt-seg span{display:inline-block;padding:5px 10px;font-size:12px;color:#6B645D}',
        '#smBox .jt-seg input:checked+span{background:#1D1D1D;color:#fff}',
        '#smBox .jt-impc{color:#C8553D;font-weight:700;cursor:pointer;white-space:nowrap}',
        '#smBox .btn.primary{background:#1D1D1D;color:#fff;border-color:#1D1D1D}',
        '#smBox .jt-find{display:flex;gap:6px;margin-top:14px}',
        '#smBox .jt-find input{flex:1;min-width:0;height:32px;border:1px solid #E2DFDB;border-radius:8px;padding:0 10px;font-size:12px;background:#F8F7F5}',
        '#smBox .jt-ver{font-size:10px;margin-top:4px;text-align:right;color:#B5AEA6}'
      ].join('\n');
      document.head.appendChild(st);
    }

    function draw() {
      const box = document.getElementById('smBox'); if (!box || !conv) return;
      const x = s();
      const keepDraft = box.querySelector('#jtDraft'); if (keepDraft && x) x.draft = keepDraft.value;
      const keepQ = box.querySelector('#jtQ'); const qFocus = keepQ && document.activeElement === keepQ;
      injectCss();
      let h = '<div class="jt-hd"><b>셀메이트</b>' + dot() + '</div>';
      if (!alive()) h += '<div class="jt-note">같은 크롬에 셀메이트 CS관리 탭이 열려 있어야 해요.</div><button class="btn" id="jtOpen" style="min-height:30px;margin-bottom:4px">셀메이트 CS관리 열기</button>';
      if (x.loading) h += '<div class="jt-note">셀메이트에서 찾는 중… (' + esc(x.q) + ')</div>';
      else if (x.err) h += '<div class="jt-note">' + esc(x.err) + '</div>';
      else if (x.res && x.res.orders) {
        const r = x.res;
        // 주문
        h += '<div class="jt-sec">주문 ' + r.orders.length + '건' + (r.orders.length > 1 ? ' <span class="jt-sub">눌러서 다른 주문 보기</span>' : '') + '</div>';
        h += r.orders.map((o, i) => '<div class="jt-order' + (i === r.pick ? ' on' : '') + '" data-jtpick="' + i + '">' +
          '<div class="jt-r1"><b>' + esc(o.date) + '</b>' + (o.cs ? '<span class="jt-chip">CS</span>' : '') + '<span class="jt-shop">' + esc(o.shop) + '</span><span class="jt-go">셀메이트 ↗</span></div>' +
          '<div class="jt-r2">' + esc(o.buyer) + ' · ' + esc(won(o.total)) + (o.qty ? ' · ' + o.qty + '개' : '') + (o.state ? ' · ' + esc(o.state) : '') + '</div></div>').join('');
        // 상품
        if (r.items && r.items.length) {
          h += '<div class="jt-sec">상품</div>' + r.items.map(it => {
            return '<div class="jt-item"><div class="jt-name">' + esc(it.name) + (it.qty > 1 ? ' ×' + it.qty : '') + '</div>' +
              '<div class="jt-r2">' + esc(won(it.amount)) + ' <span class="jt-chip ' + (it.shipped ? 'ok' : '') + '">' + (it.shipped ? '발송' : '미발송') + '</span></div></div>';
          }).join('');
        }
        // CS메모
        const memos = (r.memos || []);
        const live = memos.filter(m => !m.cancelled), dead = memos.filter(m => m.cancelled);
        h += '<div class="jt-sec">CS메모 ' + live.length + '개' + (dead.length ? ' <span class="jt-sub">· 취소 ' + dead.length + '개</span>' : '') + '</div>';
        const card = m => {
          const dm = String(m.date).match(/\d{4}-(\d\d)-(\d\d)\s*(오전|오후)?\s*(\d{1,2}:\d\d)/);
          const when = dm ? (+dm[1]) + '/' + (+dm[2]) + ' ' + (dm[3] || '') + ' ' + dm[4] : m.date;
          const who = String(m.worker || '').split(' ').slice(-1)[0];
          return '<div class="jt-memo' + (m.imp && !m.cancelled ? ' imp' : '') + (m.cancelled ? ' dead' : '') + '"' + (m.editUrl && !m.cancelled ? ' data-jtedit="' + esc(m.editUrl) + '" title="눌러서 셀메이트에서 수정"' : '') + '>' +
            '<div class="jt-mh">' + (m.imp && !m.cancelled ? '<span class="jt-imp">★ 중요</span>' : '') +
            (m.cancelled ? '<span class="jt-chip">취소됨</span>' : m.done ? '<span class="jt-chip ok">완료</span>' : '<span class="jt-chip warn">미처리</span>') +
            '<span class="jt-meta">' + esc(when) + ' · ' + esc(who) + '</span>' + (m.editUrl && !m.cancelled ? '<span class="jt-edit">수정</span>' : '') + '</div>' +
            '<div class="jt-body">' + esc(m.body || m.memo).replace(/\n{2,}/g, '\n').replace(/\n/g, '<br>') + '</div></div>';
        };
        h += live.length ? live.slice(0, 8).map(card).join('') : '<div class="jt-note">남긴 메모가 없어요</div>';
        if (dead.length) h += '<details class="jt-dead"><summary>취소된 메모 ' + dead.length + '개 보기</summary>' + dead.slice(0, 8).map(card).join('') + '</details>';
        // 메모 남기기
        const kinds = (r.kinds && r.kinds.length ? r.kinds : ['선택안함', '미처리', '반품', '교환']);
        if (!x.draft) x.draft = '[톡상담·' + (conv.staffNick || '') + '] ' + [conv.category, conv.detail].filter(Boolean).join(' / ') + '\n';
        const po = r.orders[r.pick] || {};
        h += '<div class="jt-write"><div class="jt-sec" style="margin-top:0">CS메모 남기기 <span class="jt-sub">' + esc(po.date || '') + ' · ' + esc(po.buyer || '') + ' 주문에 저장</span></div>' +
          '<textarea id="jtDraft" rows="3">' + esc(x.draft) + '</textarea>' +
          '<div class="jt-opts"><select id="jtKind">' + kinds.map(k => '<option' + (k === x.kind ? ' selected' : '') + '>' + esc(k) + '</option>').join('') + '</select>' +
          '<span class="jt-seg"><label><input type="radio" name="jtDone" value="1"' + (x.done ? ' checked' : '') + '><span>완료</span></label><label><input type="radio" name="jtDone" value="0"' + (!x.done ? ' checked' : '') + '><span>미처리</span></label></span>' +
          '<label class="jt-impc"><input type="checkbox" id="jtImp"' + (x.imp ? ' checked' : '') + '> ★ 중요</label></div>' +
          '<button class="btn primary" id="jtSave" style="min-height:34px;margin-top:8px;width:100%"' + (x.saving ? ' disabled' : '') + '>' + (x.saving ? '셀메이트에 저장 중…' : '셀메이트에 저장') + '</button>' +
          (x.saveMsg ? '<div class="jt-note">' + esc(x.saveMsg) + '</div>' : '') + '</div>';
      }
      h += '<form id="jtF" class="jt-find"><input id="jtQ" placeholder="이름·전화번호·주문번호로 다시 찾기" value="' + esc(x.q) + '"><button class="btn">찾기</button></form>';
      h += '<div class="jt-ver">셀메이트 연결 v' + VER + '</div>';
      box.innerHTML = h;
      const q = box.querySelector('#jtQ'); if (qFocus) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
      box.querySelector('#jtF').onsubmit = e => { e.preventDefault(); x.q = q.value.trim(); x.pick = 0; x.res = null; x.draft = ''; send('search'); };
      const op = box.querySelector('#jtOpen'); if (op) op.onclick = () => { const w = window.open(CS_URL, 'jt_sellmate'); try { w && w.focus(); } catch (e) {} };
      box.querySelectorAll('[data-jtpick]').forEach(el => el.onclick = () => {
        const i = +el.getAttribute('data-jtpick');
        // 셀메이트 탭을 앞으로 띄우고 그 주문을 열어 둬요
        const w = window.open(CS_URL + '#jt=' + encodeURIComponent(x.q) + '&p=' + i + '&t=' + Date.now(), 'jt_sellmate'); try { w && w.focus(); } catch (e) {}
        if (i === x.pick || x.loading) return; x.pick = i; send('search');
      });
      // 메모 수정: 셀메이트 수정 창을 그대로 열고, 창을 닫으면 메모 목록을 새로 불러와요
      box.querySelectorAll('[data-jtedit]').forEach(el => el.onclick = () => {
        const pw = window.open(el.getAttribute('data-jtedit'), 'jt_csedit', 'width=770,height=700,left=200,top=200,scrollbars=yes,resizable=yes');
        if (!pw) { x.saveMsg = '⚠ 팝업이 막혔어요. 주소창 오른쪽의 팝업 차단 표시를 눌러 허용해 주세요'; draw(); return; }
        try { pw.focus(); } catch (e) {}
        const cid = conv && conv.convId;
        const t = setInterval(() => { let closed = true; try { closed = pw.closed; } catch (e) {} if (!closed) return; clearInterval(t); if (conv && conv.convId === cid && !x.loading) send('search'); }, 1000);
      });
      const dr = box.querySelector('#jtDraft'); if (dr) dr.oninput = () => { x.draft = dr.value; };
      const kd = box.querySelector('#jtKind'); if (kd) kd.onchange = () => { x.kind = kd.value; };
      box.querySelectorAll('input[name=jtDone]').forEach(r => r.onchange = () => { x.done = r.value === '1'; });
      const im = box.querySelector('#jtImp'); if (im) im.onchange = () => { x.imp = im.checked; };
      const sv = box.querySelector('#jtSave');
      if (sv) sv.onclick = () => {
        if (x.saving) return;
        const memo = (dr.value || '').trim();
        if (memo.replace(/^\[톡상담[^\]]*\][^\n]*/, '').trim().length < 2) { x.saveMsg = '⚠ 남길 내용을 적어 주세요'; draw(); return; }
        const o = x.res.orders[x.pick] || {};
        x.draft = dr.value;
        if (!alive()) { popup('셀메이트 연결이 끊겨서 저장하지 않았어요', '위쪽 [셀메이트 갱신]을 누르거나 셀메이트 CS관리 탭을 열어 연결한 뒤 다시 저장해 주세요.\n적어 둔 메모는 그대로 남아 있어요.'); draw(); return; }
        send('save', { memo, kind: x.kind, done: x.done, important: !!x.imp, orderKey: [o.date, o.buyer, o.total].join('|') });
      };
    }

    function onConv(c) {
      if (!c || !c.convId) return;
      const same = conv && conv.convId === c.convId;
      conv = c;
      const x = s();
      if (!same && !x.res && !x.loading && !x.err && x.q && alive()) send('search');
      draw();
    }
    document.addEventListener('jt:conv', e => { try { onConv(JSON.parse(e.detail)); } catch (err) {} });
    document.addEventListener('jt:redraw', () => draw());   // 직원 화면이 오른쪽 칸을 다시 그렸을 때
    onConv(readConv());
    setInterval(() => { const b = document.getElementById('smBox'); if (b && !b.querySelector('#jtF')) draw(); topBar(); }, 1000);
    console.log('[더제이수 톡] 셀메이트 연결 v' + VER);
  }

  /* =========================== 셀메이트 CS관리 탭 =========================== */
  function sellmateSide() {
    const W2 = (typeof unsafeWindow !== 'undefined') ? unsafeWindow : window;
    if (!/\/cs\/new_cs_frame\.asp/i.test(location.pathname)) return;   // CS관리 화면에서만
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const main = () => { const f = W2.document.querySelector('frame[name=mainFrame],iframe[name=mainFrame]'); return f && f.contentWindow; };
    async function getMain() { for (let i = 0; i < 40; i++) { const w = main(); if (w && w.document && w.document.searchForm && w.submit_one) return w; await sleep(250); } return main(); }
    const num = t => +(String(t).replace(/[^\d]/g, '')) || 0;
    const orderRows = d => [...d.querySelectorAll('tr')].filter(t => t.children.length >= 10 && /^\s*\d{4}-\d\d-\d\d/.test((t.children[1] || {}).innerText || '') && !t.querySelector('label.order_status'));
    const itemRows = d => [...d.querySelectorAll('tr')].filter(t => t.querySelector('label.order_status') && t.children.length >= 8);
    const memoRows = d => [...d.querySelectorAll('#toptable table.layer-table tr')].slice(1).filter(r => r.cells.length >= 4);
    function parseOrder(tr, i) {
      const c = [...tr.children].map(x => x.innerText.trim().replace(/\s+/g, ' '));
      const dm = c[1].match(/(\d{4}-\d\d-\d\d)\s*(?:\(([^)]*)\))?/) || [];
      const phone = (c[5].match(/01\d[-\s]?\d{3,4}[-\s]?\d{4}/) || [''])[0].replace(/\D/g, '');
      return { i, cs: /CS/.test(c[0]), date: dm[1] || '', state: dm[2] || '', shop: c[3], buyer: c[4].split('/')[0].trim(), last4: phone.slice(-4), total: num(c[9]), qty: num(c[8]) };
    }
    function parseItem(tr) {
      const txt = [...tr.children].map(x => x.innerText.trim().replace(/\s+/g, ' '));
      const L = txt.length;
      const name = (txt[L - 5] || '').split(/\s\[(?:입력|\+|판매처)|\s나누기/)[0].replace(/\s*\((출고가능|출고불가|출고완료|품절)[^)]*\)/, '').trim();
      const sent = [...tr.querySelectorAll('label.order_status')].find(l => /상품발송/.test(l.textContent));
      return { orderNo: (txt[L - 6] || '').split(' ')[0], name, qty: num(txt[L - 3]) || 1, amount: num(txt[L - 2]), shipped: !!(sent && sent.querySelector('input:checked')) };
    }
    function parseMemo(r) {
      const c = [...r.cells].map(x => (x.innerText || '').trim());
      const cell = r.cells[3];
      const a = cell && cell.querySelector('a[data-vidx]');
      const all = c[3] || '';
      const w = c[2].replace(/\s+/g, ' ').trim();
      const m = {
        date: c[0].replace(/\s+/g, ' '), kind: c[1].replace(/\s+/g, ' '), worker: w, memo: all,
        body: (a ? a.innerText : all).trim(),
        product: [...(cell ? cell.querySelectorAll('.left_order_value') : [])].map(x => x.innerText.trim()).filter(Boolean).join(', '),
        imp: !!r.querySelector('img[src*="ico_important"]'),
        cancelled: /CS취소일자/.test(all), done: /처리완료/.test(all)
      };
      // 셀메이트 '메모 글자 누르면 수정' 창 주소 (셀메이트 modCsContent 와 같은 주소)
      try {
        const ae = [...r.querySelectorAll('[onclick]')].find(e => /modCsContent\(/.test(e.getAttribute('onclick')));
        const g = ae && ae.getAttribute('onclick').match(/modCsContent\(\s*(\d+)\s*,\s*["']([^"']*)["']\s*,\s*["']([^"']*)["']\s*,\s*["']([^"']*)["']\s*(?:,\s*(\d+))?/);
        if (g) {
          const d = r.ownerDocument, wn = d.defaultView;
          const ids = [...d.querySelectorAll('.mid_chkbox')].map(x => x.value).join(',');
          m.editUrl = location.origin + '/Imp/Views/newcs_cs_edit.html?cs_idx=' + g[1] + '&order_idx=' + ids + '&cs_kind_idx=' + g[3] + '&cs_channel_name=' + g[4] +
            (g[5] === '1' ? '&pin_tab=1&pin_cnt=' + ((wn.wrappedJSObject || wn).cs_pin_cnt || 0) : '');
        }
      } catch (e) {}
      return m;
    }
    function kindsOf(d) { const sel = d.querySelector('select[name=cs_kind]'); return sel ? [...sel.options].map(o => o.text.trim()) : []; }
    function hookNet(w) {
      if (w.__jtNet) return w.__jtNet;
      const net = w.__jtNet = { done: {} };
      const P = w.XMLHttpRequest.prototype, oo = P.open, os = P.send;
      P.open = function (m, u) { this.__jn = String(u).split('?')[0].split('/').pop(); return oo.apply(this, arguments); };
      P.send = function () { const name = this.__jn; this.addEventListener('loadend', () => { net.done[name] = Date.now(); }); return os.apply(this, arguments); };
      return net;
    }
    async function waitNet(net, name, t0, maxMs) {
      while (Date.now() - t0 < maxMs) { await sleep(40); if ((net.done[name] || 0) > t0) { for (let k = 0; k < 5; k++) { const v = net.done[name]; await sleep(200); if (net.done[name] === v) break; } return true; } }
      return false;
    }
    const waitFor = async (fn, ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = fn(); if (v) return v; await sleep(150); } return null; };

    // 검색 → 주문 고르기 → 상품·메모 읽기
    async function open(req) {
      const w = await getMain(); if (!w || !w.document.searchForm) return { ok: false, msg: '셀메이트 CS관리 화면이 아직 준비 안 됐어요. 잠시 후 다시 [찾기]를 눌러 주세요' };
      const d = w.document, f = d.searchForm;
      const net = hookNet(w);
      for (const period of ['month', 'all']) {
        try {
          if (f.date_option) f.date_option.value = 'order';
          const radio = [...f.querySelectorAll('input[name=date_type]')].find(r => r.value === period);
          if (radio) { radio.click(); radio.checked = true; radio.dispatchEvent(new Event('change', { bubbles: true })); }
          f.search_how.value = 'all'; f.search_text.value = req.text;
          const oa = w.alert; let alertMsg = ''; w.alert = m => { alertMsg = String(m); };
          const tS = Date.now(); let ok = false;
          for (let k = 0; k < 4 && !ok; k++) { try { (w.wrappedJSObject || w).submit_one('direct'); ok = true; } catch (e) { await sleep(500); } }
          setTimeout(() => { w.alert = oa; }, 3000);
          if (!ok) return { ok: false, msg: '셀메이트 화면이 아직 준비 중이에요. 잠시 후 다시 해 주세요' };
          if (alertMsg) return { ok: false, msg: '셀메이트 안내: ' + alertMsg };
          if (!(await waitNet(net, 'new_cs_search.asp', tS, 8000))) await sleep(2500);
        } catch (e) { return { ok: false, msg: '셀메이트 검색을 못 했어요: ' + e.message }; }
        if (orderRows(d).length) break;
      }
      const rows = orderRows(d);
      if (!rows.length) return { ok: false, msg: '셀메이트에서 "' + req.text + '" 주문을 못 찾았어요' };
      const orders = rows.slice(0, 10).map(parseOrder);
      const pick = Math.min(req.pick || 0, rows.length - 1);
      const old = d.getElementById('cs_memo'); if (old) old.setAttribute('data-jt-old', '1');
      const tI = Date.now();
      rows[pick].click();
      if (!(await waitNet(net, 'new_cs_ok.asp', tI, 6000))) await sleep(2000);
      await waitFor(() => { const t = d.getElementById('cs_memo'); return t && !t.hasAttribute('data-jt-old'); }, 4000);
      const items = itemRows(d).slice(0, 20).map(parseItem);
      const memos = memoRows(d).map(parseMemo);
      return { ok: true, orders, pick, items, memos, kinds: kindsOf(d), w, d };
    }

    // 메모 저장 (같은 요청은 한 번만)
    async function save(req) {
      const r = await open(req);
      if (!r.ok) return r;
      const o = r.orders[r.pick] || {};
      if ([o.date, o.buyer, o.total].join('|') !== req.orderKey) return { ok: false, msg: '셀메이트 주문 목록이 바뀌어서 저장하지 않았어요. [찾기]로 다시 불러온 뒤 저장해 주세요' };
      const { w, d } = r;
      const ta = d.getElementById('cs_memo');
      if (!ta) return { ok: false, msg: '셀메이트 CS메모 칸을 찾지 못했어요' };
      const before = memoRows(d).length;
      // 셀메이트는 옛 한글 코드(EUC-KR)라서 — ✔ 이모지 같은 글자가 ?로 깨짐 → 비슷한 글자로 바꿔 저장
      const clean = String(req.memo).replace(/[\u2014\u2013\u2012\u2015]/g, '-').replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/\u2026/g, '...')
        .replace(/[\u2713\u2714\u2705]/g, 'v').replace(/[\u2600-\u27BF\uFE0F]/g, '').replace(/[\uD800-\uDFFF]/g, '');
      ta.value = clean;
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      const sel = d.querySelector('select[name=cs_kind]');
      if (sel) { const opt = [...sel.options].find(x => x.text.trim() === req.kind); if (opt && sel.value !== opt.value) { sel.value = opt.value; sel.dispatchEvent(new Event('change', { bubbles: true })); } }
      const radio = d.querySelector('input[name=status][value="' + (req.done ? '100' : '1') + '"]'); if (radio) { radio.checked = true; radio.dispatchEvent(new Event('change', { bubbles: true })); }
      // 중요 표시: 셀메이트 CS메모 '중요' 체크칸
      const imp = d.getElementById('cs_important');
      if (req.important && !imp) return { ok: false, msg: '셀메이트 중요 체크칸을 찾지 못해서 저장하지 않았어요. 셀메이트에서 직접 남겨 주세요' };
      if (imp && imp.checked !== !!req.important) imp.click();
      if (imp && imp.checked !== !!req.important) { imp.checked = !!req.important; imp.dispatchEvent(new Event('change', { bubbles: true })); }
      // 저장 직전에 한 번 더: 다른 프로그램(채널톡 CS 도우미 등)이 그 사이에 셀메이트 화면을 바꿨으면 저장하지 않음
      const nowRows = orderRows(d), nowSel = nowRows[r.pick] ? parseOrder(nowRows[r.pick], r.pick) : {};
      if (d.searchForm.search_text.value !== req.text || [nowSel.date, nowSel.buyer, nowSel.total].join('|') !== req.orderKey || ta.value !== clean || !ta.isConnected) {
        ta.value = '';
        return { ok: false, msg: '저장하는 순간 셀메이트 화면이 다른 조회로 바뀌어서 저장하지 않았어요. 다시 [셀메이트에 저장]을 눌러 주세요' };
      }
      const oc = w.confirm, oa = w.alert; let alertMsg = '';
      w.confirm = () => true; w.alert = m => { alertMsg = String(m || ''); };
      try {
        if (typeof w.fnCsConfirm === 'function') w.fnCsConfirm();
        else { const btn = [...d.querySelectorAll('button,input[type=button],a,span,td')].find(b => (b.value || b.textContent || '').trim() === '저장'); if (!btn) throw new Error('저장 버튼 없음'); btn.click(); }
      } catch (e) { w.confirm = oc; w.alert = oa; return { ok: false, msg: '셀메이트 저장 버튼을 누르지 못했어요: ' + e.message }; }
      const first = clean.split('\n')[0].trim().slice(0, 15);
      const done = await waitFor(() => memoRows(d).length > before || memoRows(d).some(x => (x.cells[3] || {}).innerText && x.cells[3].innerText.indexOf(first) >= 0), 8000);
      setTimeout(() => { w.confirm = oc; w.alert = oa; }, 1500);
      const memos = memoRows(d).map(parseMemo);
      if (done) return { ok: true, saved: true, memos };
      return { ok: false, saved: false, memos, msg: '저장됐는지 확인이 안 돼요' + (alertMsg ? ' (셀메이트 안내: ' + alertMsg + ')' : '') + '. 셀메이트 메모 목록을 직접 확인해 주세요' };
    }

    let busy = false, queued = null;
    const doneRids = new Set();
    async function run(req) {
      busy = true;
      let res;
      try {
        if (req.type === 'save') {
          if (doneRids.has(req.rid)) res = { ok: false, msg: '이미 처리한 저장 요청이에요' };
          else { doneRids.add(req.rid); res = await save(req); }
        } else res = await open(req);
      } catch (e) { res = { ok: false, msg: '셀메이트 읽기 오류: ' + e.message }; }
      delete res.w; delete res.d;
      GM_setValue('jt_res', Object.assign(res, { rid: req.rid, at: Date.now(), ver: VER }));
      busy = false;
      if (queued) { const q = queued; queued = null; if (Date.now() - q.at < 60000) run(q); }
    }
    // 셀메이트 탭이 여러 개 열려 있어도 한 탭만 처리 (저장이 두 번 되지 않게)
    const me = Math.random().toString(36).slice(2);
    GM_addValueChangeListener('jt_req', async (k, o, req) => {
      if (!req || Date.now() - req.at > 30000) return;
      const c0 = GM_getValue('jt_claim', null);
      if (c0 && c0.rid === req.rid) return;
      GM_setValue('jt_claim', { rid: req.rid, tab: me });
      await sleep(250);
      const c1 = GM_getValue('jt_claim', null);
      if (!c1 || c1.rid !== req.rid || c1.tab !== me) return;
      if (busy) {
        if (req.type === 'save') { setTimeout(() => GM_setValue('jt_res', { rid: req.rid, ok: false, msg: '셀메이트가 다른 조회 중이었어요. 잠시 후 다시 저장해 주세요', at: Date.now() }), 0); return; }
        queued = req; return;
      }
      run(req);
    });
    // 톡 화면에서 주문을 누르면 이 탭이 주소(#jt=검색어&p=순번)로 열려요 → 그 주문을 찾아서 열어 둬요
    let lastHash = '';
    async function fromHash() {
      const m = location.hash.match(/jt=([^&]*)&p=(\d+)/);
      if (!m || location.hash === lastHash) return;
      lastHash = location.hash;
      for (let k = 0; k < 60 && busy; k++) await sleep(500);
      busy = true;
      try { await open({ text: decodeURIComponent(m[1]), pick: +m[2] }); } catch (e) {}
      busy = false;
      if (queued) { const q = queued; queued = null; if (Date.now() - q.at < 60000) run(q); }
    }
    W2.addEventListener('hashchange', fromHash);
    setTimeout(fromHash, 800);
    const bornAt = Date.now();
    GM_addValueChangeListener('jt_cmd', (k, o, cmd) => { if (cmd && cmd.type === 'reload' && Date.now() - cmd.at < 10000 && Date.now() - bornAt > 5000) location.reload(); });
    const beat = () => { try { GM_setValue('jt_alive', Date.now()); GM_setValue('jt_ver', VER); } catch (e) {} };
    beat(); setInterval(beat, 15000);
    console.log('[더제이수 톡] 셀메이트 CS관리 연결 대기 중 v' + VER);
  }
})();
