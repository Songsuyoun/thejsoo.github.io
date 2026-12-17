/* 더제이수 톡 — 데이터 저장소 + 공용 기능
 * 1단계: 이 브라우저 안(localStorage)에 저장하고, 탭끼리 실시간으로 주고받습니다.
 *        → 같은 PC 크롬에서 고객 탭과 직원 탭을 같이 열면 대화가 오갑니다.
 * 2단계: 아래 TalkStore 안쪽만 Firebase로 바꾸면 화면 코드는 그대로 씁니다.
 */
(function () {
  'use strict';
  var CFG = window.JSOO_TALK_CONFIG;
  var KEY = 'jsoo_talk_v1';
  var listeners = [];
  var bc = ('BroadcastChannel' in window) ? new BroadcastChannel('jsoo_talk') : null;

  function uid(p) { return (p || '') + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

  function load() {
    var raw = null;
    try { raw = localStorage.getItem(KEY); } catch (e) {}
    var db = null;
    try { db = raw ? JSON.parse(raw) : null; } catch (e) { db = null; }
    if (!db || typeof db !== 'object') db = {};
    if (!db.convs) db.convs = {};
    if (!db.macros) {
      db.macros = CFG.defaultMacros.map(function (m) {
        return Object.assign({ id: uid('m'), uses: 0, by: '기본', fav: false, tag: '', closeAfter: false }, m);
      });
    }
    if (!db.settings) db.settings = { testAutoClose: false };
    return db;
  }
  function save(db) {
    try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) { alert('저장 공간이 부족해요. 오래된 테스트 대화를 지워 주세요.'); }
    emit();
    if (bc) bc.postMessage('changed');
  }
  function emit() { listeners.forEach(function (fn) { try { fn(); } catch (e) { console.error(e); } }); }
  window.addEventListener('storage', function (e) { if (e.key === KEY) emit(); });
  if (bc) bc.onmessage = function () { emit(); };

  var Store = {
    subscribe: function (fn) { listeners.push(fn); },

    conversations: function () {
      var db = load();
      return Object.keys(db.convs).map(function (k) { return db.convs[k]; })
        .sort(function (a, b) { return b.updatedAt - a.updatedAt; });
    },
    conversation: function (id) { return load().convs[id] || null; },
    findOpenByCustomer: function (customerId) {
      return Store.conversations().filter(function (c) { return c.customer.id === customerId; })[0] || null;
    },

    createConversation: function (customer, meta) {
      var db = load();
      var now = Date.now();
      var c = {
        id: uid('c'), customer: customer, category: meta.category || 'etc', categoryLabel: meta.categoryLabel || '기타',
        order: meta.order || null, detail: meta.detail || '', tags: [], status: 'waiting',
        createdAt: now, updatedAt: now, lastCustomerAt: now, lastStaffAt: 0, unread: 0, messages: []
      };
      db.convs[c.id] = c;
      save(db);
      return c;
    },

    addMessage: function (convId, msg) {
      var db = load();
      var c = db.convs[convId];
      if (!c) return null;
      var now = Date.now();
      var m = { id: uid('x'), from: msg.from, text: String(msg.text || '').slice(0, 2000), by: msg.by || '', byReal: msg.byReal || '', at: now, card: msg.card || null };
      c.messages.push(m);
      c.updatedAt = now;
      if (msg.from === 'customer') {
        c.lastCustomerAt = now;
        c.unread = (c.unread || 0) + 1;
        if (c.status === 'closed') c.status = 'waiting';
      } else if (msg.from === 'staff') {
        c.lastStaffAt = now;
        c.unread = 0;
        if (c.status === 'waiting') c.status = 'open';
        c.assignee = msg.by || c.assignee;
        c.assigneeReal = msg.byReal || c.assigneeReal;
        c.typing = null;
      }
      save(db);
      return m;
    },

    update: function (convId, patch) {
      var db = load();
      if (!db.convs[convId]) return;
      Object.assign(db.convs[convId], patch);
      save(db);
    },
    setTyping: function (convId, who, real) {
      var db = load();
      if (!db.convs[convId]) return;
      db.convs[convId].typing = { who: who, real: real || '', at: Date.now() };
      save(db);
    },
    markRead: function (convId) {
      var db = load();
      if (db.convs[convId] && db.convs[convId].unread) { db.convs[convId].unread = 0; save(db); }
    },
    close: function (convId, byText) {
      var db = load();
      var c = db.convs[convId];
      if (!c || c.status === 'closed') return;
      if (byText) {
        c.messages.push({ id: uid('x'), from: 'bot', text: byText, at: Date.now() });
      }
      c.messages.push({ id: uid('x'), from: 'system', text: '상담이 종료됐어요', at: Date.now() });
      c.status = 'closed';
      c.closedAt = Date.now();
      c.updatedAt = Date.now();
      save(db);
    },
    reopen: function (convId) { Store.update(convId, { status: 'open', updatedAt: Date.now() }); },

    // 자동 종료: 직원이 마지막으로 답했고, 고객 답이 없이 기준 시간이 지나면 종료
    autoCloseDueAt: function (c) {
      if (c.status !== 'open' || !c.lastStaffAt || c.lastCustomerAt > c.lastStaffAt) return null;
      var s = load().settings;
      if (s.testAutoClose) return c.lastStaffAt + 60 * 1000;
      var need = CFG.autoClose.hours * 3600 * 1000;
      if (!CFG.autoClose.countOnlyBusinessHours) return c.lastStaffAt + need;
      return Hours.addBusinessMs(c.lastStaffAt, need);
    },
    sweepAutoClose: function () {
      var now = Date.now();
      Store.conversations().forEach(function (c) {
        var due = Store.autoCloseDueAt(c);
        if (due && now >= due) Store.close(c.id, CFG.autoClose.message);
      });
    },

    macros: function () { return load().macros.slice().sort(function (a, b) { return (b.uses || 0) - (a.uses || 0); }); },
    saveMacro: function (m) {
      var db = load();
      if (!m.id) { m.id = uid('m'); m.uses = 0; db.macros.push(m); }
      else { db.macros = db.macros.map(function (x) { return x.id === m.id ? Object.assign({}, x, m) : x; }); }
      save(db);
      return m;
    },
    deleteMacro: function (id) { var db = load(); db.macros = db.macros.filter(function (x) { return x.id !== id; }); save(db); },
    countMacroUse: function (id) {
      var db = load();
      db.macros.forEach(function (x) { if (x.id === id) x.uses = (x.uses || 0) + 1; });
      save(db);
    },

    settings: function () { return load().settings; },
    setSetting: function (k, v) { var db = load(); db.settings[k] = v; save(db); },

    resetAll: function () { try { localStorage.removeItem(KEY); } catch (e) {} emit(); if (bc) bc.postMessage('changed'); }
  };

  /* ── 운영시간 계산 ── */
  function hm(s) { var p = s.split(':'); return (+p[0]) * 60 + (+p[1]); }
  function ymd(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function isWorkday(d) { return CFG.hours.days.indexOf(d.getDay()) >= 0 && CFG.holidays.indexOf(ymd(d)) < 0; }
  // 하루의 운영 구간 [시작분, 끝분] 목록 (점심 제외)
  function windows() {
    var o = hm(CFG.hours.open), c = hm(CFG.hours.close);
    if (!CFG.hours.lunch) return [[o, c]];
    var l1 = hm(CFG.hours.lunch[0]), l2 = hm(CFG.hours.lunch[1]);
    return [[o, l1], [l2, c]];
  }
  var Hours = {
    state: function (now) {
      now = now || new Date();
      var min = now.getHours() * 60 + now.getMinutes();
      if (isWorkday(now)) {
        var w = windows();
        for (var i = 0; i < w.length; i++) if (min >= w[i][0] && min < w[i][1]) return { open: true, label: '지금 상담 가능해요' };
        if (CFG.hours.lunch && min >= hm(CFG.hours.lunch[0]) && min < hm(CFG.hours.lunch[1])) {
          return { open: false, lunch: true, label: '점심시간이에요 · ' + CFG.hours.lunch[1] + '부터 답변', next: '오늘 ' + CFG.hours.lunch[1] + '부터' };
        }
      }
      return { open: false, label: '지금은 운영시간이 아니에요 · ' + Hours.nextOpenText(now) + ' 답변', next: Hours.nextOpenText(now) };
    },
    nextOpenText: function (now) {
      var d = new Date(now);
      var min = d.getHours() * 60 + d.getMinutes();
      if (isWorkday(d) && min < hm(CFG.hours.open)) return '오늘 오전 ' + CFG.hours.open + '부터';
      for (var i = 1; i <= 14; i++) {
        var n = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i);
        if (isWorkday(n)) {
          var day = i === 1 ? '내일' : (n.getMonth() + 1) + '월 ' + n.getDate() + '일(' + '일월화수목금토'[n.getDay()] + ')';
          return day + ' 오전 ' + CFG.hours.open + '부터';
        }
      }
      return '다음 운영일에';
    },
    // from 시점부터 운영시간만 needMs 만큼 지난 시각
    addBusinessMs: function (from, needMs) {
      var left = needMs;
      var d = new Date(from);
      for (var day = 0; day < 60 && left > 0; day++) {
        var base = new Date(d.getFullYear(), d.getMonth(), d.getDate() + day);
        if (!isWorkday(base)) continue;
        var w = windows();
        for (var i = 0; i < w.length; i++) {
          var s = base.getTime() + w[i][0] * 60000, e = base.getTime() + w[i][1] * 60000;
          if (e <= from) continue;
          var st = Math.max(s, from);
          if (e - st >= left) return st + left;
          left -= (e - st);
        }
      }
      return from + needMs;
    },
    hoursText: function () {
      var map = '일월화수목금토';
      var ds = CFG.hours.days;
      var dayTxt = ds.length === 5 && ds[0] === 1 && ds[4] === 5 ? '월–금' : ds.map(function (x) { return map[x]; }).join('·');
      return { days: dayTxt, time: CFG.hours.open + '–' + CFG.hours.close, lunch: CFG.hours.lunch ? CFG.hours.lunch.join('–') : '' };
    }
  };

  /* ── 공용 도구 ── */
  var Util = {
    esc: function (s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
      });
    },
    time: function (t) {
      var d = new Date(t), h = d.getHours(), m = String(d.getMinutes()).padStart(2, '0');
      return (h < 12 ? '오전 ' : '오후 ') + (h % 12 || 12) + ':' + m;
    },
    ago: function (t) {
      var s = Math.floor((Date.now() - t) / 1000);
      if (s < 60) return '방금';
      if (s < 3600) return Math.floor(s / 60) + '분';
      if (s < 86400) return Math.floor(s / 3600) + '시간';
      var d = new Date(t); return (d.getMonth() + 1) + '/' + d.getDate();
    },
    left: function (ms) {
      if (ms <= 0) return '곧';
      var m = Math.ceil(ms / 60000);
      if (m < 60) return m + '분';
      return Math.floor(m / 60) + '시간 ' + (m % 60) + '분';
    },
    fill: function (text, c) {
      var o = (c && c.order) || {};
      return String(text)
        .replace(/\{고객명\}/g, (c && c.customer && c.customer.name) || '고객')
        .replace(/\{주문번호\}/g, o.no || '')
        .replace(/\{상품명\}/g, o.name || '')
        .replace(/\{옵션\}/g, o.option || '');
    }
  };

  window.TalkStore = Store;
  window.TalkHours = Hours;
  window.TalkUtil = Util;
})();
