/* 더제이수 지연 안내 — 판단 규칙 (직원 화면과 Apps Script가 같은 파일을 씁니다)
 * 누구에게 / 왜 / 어떤 문구로 보낼지를 여기서만 정합니다. 바꿀 때는 이 파일과 gas/core.gs를 같이 바꿔 주세요.
 * 날짜는 모두 'YYYY-MM-DD' 글자, 입고일을 모르면 '미정'
 */
var DelayCore = (function () {
  var DEFAULT = { lateOnlyShops: ['W컨셉'], firstDays: 2, unFirstDays: 4, unDays: 7, maxBytes: 1998 };
  // 2027-01-02 확정 문구. 카카오에 승인받은 문구와 글자까지 같아야 하므로, 고치면 심사도 다시 받아야 함 (jsoo-rpa의 delay_templates.json도 같이)
  var LINE = '━━━━━━━━━━', HI = '\n\n{이름} 고객님, 안녕하세요.\n', BOX = '\n\n' + LINE + '\n{상품}\n' + LINE + '\n\n';
  var MOVE = '\n\n일정은 조금 앞당겨지거나 늦어질 수 있어요. 더 늦어지면 다시 알려드리겠습니다.';
  var ASK = '\n\n궁금하신 점은 더제이수 홈페이지 1:1 문의로 편하게 남겨 주세요.';
  var CANCEL = '\n\n기다리기 어려우시면 더제이수 홈페이지 1:1 문의로 남겨 주세요. 취소와 환불을 도와드리겠습니다.';
  var TEMPLATES = {
    first: '[더제이수] 배송 지연 안내' + HI + '주문하신 상품의 입고가 조금 늦어지고 있어 말씀드려요.' + BOX + '기다리게 해드려서 죄송합니다.\n도착하면 꼼꼼히 살펴 바로 보내드릴게요.' + MOVE + ASK,
    change: '[더제이수] 입고일 변경 안내' + HI + '말씀드린 날짜를 지키지 못해 진심으로 죄송합니다.\n상품 준비가 늦어져 입고일이 바뀌었어요.' + BOX + '오래 기다려 주신 만큼, 도착하면 꼼꼼히 살펴 최대한 빠르게 보내드릴게요.' + MOVE + CANCEL,
    none: '[더제이수] 배송 지연 안내' + HI + '주문하신 상품의 입고가 늦어지고 있어 말씀드려요.' + BOX + '기다리게 해드려서 죄송합니다.\n정확한 입고일이 정해지는 대로 바로 알려드릴게요.' + CANCEL
  };
  var NAMES = { first: '첫 안내', change: '날짜 변경', none: '날짜 미정' };

  function clean(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }
  function optNorm(s) { return clean(s).split(/[,\/]/).map(clean).filter(function (x) { return x && !/^free$/i.test(x); }).join(','); }
  function pkey(name, opt) { return clean(name) + '|' + optNorm(opt); }
  function showName(n) { return clean(n).replace(/^\[the J\.?Soo[^\]]*\]\s*/i, ''); }
  function addDays(d, n) { var t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); }
  function diff(a, b) { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5); }
  function dow(d) { return new Date(d + 'T00:00:00Z').getUTCDay(); }
  function isWork(d, hol) { var w = dow(d); return w > 0 && w < 6 && (hol || []).indexOf(d) < 0; }
  /* 주문 다음 날부터 오늘까지의 영업일 수 (토·일·공휴일 제외) */
  function workDays(a, b, hol) { var n = 0; while (a < b) { a = addDays(a, 1); if (isWork(a, hol)) n++; } return n; }
  function nextWork(d, hol) { do { d = addDays(d, 1); } while (!isWork(d, hol)); return d; }
  function md(d) { return +d.slice(5, 7) + '월 ' + (+d.slice(8, 10)) + '일'; }
  function mdw(d) { return md(d) + '(' + '일월화수목금토'.charAt(dow(d)) + ')'; }
  function bytes(s) { var n = 0; for (var i = 0; i < s.length; i++) n += s.charCodeAt(i) > 255 ? 2 : 1; return n; }

  /* 직원이 셀메이트에서 직접 보낸 지연 문자에서 안내한 날짜 읽기. 지연 문자가 아니면 null */
  function parseNotice(msg, sent) {
    msg = String(msg || '');
    if (!/배송\s*지연\s*안내|입고일 변경 안내|입고\s*예정|일정이.*지연/.test(msg) || /반품|불량/.test(msg)) return null;
    var y = +sent.slice(0, 4), m = +sent.slice(5, 7), d = +sent.slice(8, 10), M, D, r;
    function p2(n) { return (n < 10 ? '0' : '') + n; }
    function ok(a, b) { return a >= 1 && a <= 12 && b >= 1 && b <= 31; }
    if ((r = msg.match(/(\d{1,2})\s*월\s*(\d{1,2})\s*일/)) && ok(+r[1], +r[2])) { M = +r[1]; D = +r[2]; }
    else if ((r = msg.match(/(\d{1,2})\s*\/\s*(\d{1,2})\s*일?/)) && ok(+r[1], +r[2])) { M = +r[1]; D = +r[2]; }
    else if ((r = msg.match(/(\d{1,2})\s*일\s*(?:경|쯤)?\s*입고/)) && ok(1, +r[1])) { D = +r[1]; M = D >= d ? m : m % 12 + 1; }
    else if ((r = msg.match(/(이번|다음)\s*주\s*([월화수목금토])요일/))) {
      var s = sent.slice(0, 10), w = dow(s) || 7;
      return addDays(s, '월화수목금토'.indexOf(r[2]) + 1 - w + (r[1] === '다음' ? 7 : 0));
    }
    if (!D) return '미정';
    if (M < m - 6) y++;
    return y + '-' + p2(M) + '-' + p2(D);
  }

  /* 입고 예정 현황(회차) → 상품별 날짜. 기다리는 수량을 모두 채우는 회차의 날짜를 씁니다 */
  function schedule(rounds, orders) {
    var need = {}, by = {}, out = {};
    (orders || []).forEach(function (o) { (o.items || []).forEach(function (i) { if (!i.sold) { var k = pkey(i.name, i.opt); need[k] = (need[k] || 0) + (o.qty || 1); } }); });
    (rounds || []).forEach(function (r) { if (r.remaining > 0) { var k = pkey(r.product_name, [r.color, r.size].join(',')); (by[k] = by[k] || []).push(r); } });
    Object.keys(by).forEach(function (k) {
      var sum = 0, date = '', open = false, n = need[k] || 1;
      by[k].sort(function (a, b) { return a.no - b.no; }).some(function (r) {
        sum += r.remaining;
        if (!r.expected_date) open = true; else if (r.expected_date > date) date = r.expected_date;
        return sum >= n;
      });
      out[k] = open || sum < n ? '' : date;   // 한 회차라도 날짜가 없거나 발주 수량이 모자라면 날짜를 약속하지 않음
    });
    return out;
  }

  /* 처음 확인한 입고일 기록 (주문줄별, 100일 보관). 한 번 적은 날짜는 바꾸지 않음 */
  function baseline(old, orders, sched, today) {
    var out = {};
    Object.keys(old || {}).forEach(function (id) { if (old[id].day >= addDays(today, -100)) out[id] = { day: old[id].day, m: Object.assign({}, old[id].m) }; });
    (orders || []).forEach(function (o) {
      (o.items || []).forEach(function (i) {
        var k = pkey(i.name, i.opt), d = sched[k];
        if (!d || d < today || (out[o.id] && out[o.id].m[k])) return;
        (out[o.id] = out[o.id] || { day: today, m: {} }).m[k] = d;
      });
    });
    return out;
  }

  /* 직원이 저장한 날짜에 입고 예정 현황의 날짜를 덮어쓴 것 = [일정 가져오기]를 눌렀을 때의 날짜 */
  function overlay(plan, sched, today) {
    var p = Object.assign({}, plan);
    Object.keys(sched).forEach(function (k) { if (sched[k] && sched[k] >= today) p[k] = { d: sched[k], un: false }; });
    return p;
  }

  /* 상품 입고일: 직원이 저장한 값. 지난 날짜는 없는 것으로 봄 */
  function valueOf(plan, k, today) { var p = (plan || {})[k]; if (!p) return ''; if (p.un) return '미정'; return p.d && p.d >= today ? p.d : ''; }

  /* 고객별 안내 대상.
   * lateOnlyShops(W컨셉): 상품 페이지에서 입고일을 보고 주문하므로 첫 안내는 안 하고, base(처음 확인한 입고일)나 안내한 날짜보다 늦어질 때만 안내
   * sched = schedule() 결과. 있으면 비워 둔 입고일을 영업일 4일부터 미정으로 처리
   * x = {orders, sched, base:{주문줄:{m:{상품키:날짜}}}, hist:{전화:{d,at}}, sent:[{ids:{주문줄:{상품키:날짜}}, day}], plan, today, holidays, cfg} */
  function targets(x) {
    var cfg = Object.assign({}, DEFAULT, x.cfg || {}), today = x.today, tmr = nextWork(today, x.holidays), by = {}, told = {};
    (x.sent || []).slice().sort(function (a, b) { return a.day < b.day ? -1 : a.day > b.day ? 1 : 0; }).forEach(function (s) {
      Object.keys(s.ids || {}).forEach(function (id) { Object.keys(s.ids[id]).forEach(function (k) { told[id + '#' + k] = { d: s.ids[id][k], day: s.day }; }); });
    });
    function cause(i, late) {
      var v = i.v, t = i.told;
      if (t && t !== '미정' && t < today) return ['날짜 지남', 5];
      if (t && t !== '미정' && v && (v === '미정' || v > t)) return ['날짜 늦어짐', 4];
      if (late) return null;
      if (!t) return i.work >= cfg.firstDays ? ['첫 안내', 2] : null;
      if (t === '미정' && v && v !== '미정') return ['날짜 정해짐', 3];
      if (t === '미정' && i.ago >= cfg.unDays) return ['미정 ' + cfg.unDays + '일 지남', 1];
      return null;
    }
    (x.orders || []).forEach(function (o) {
      var late = cfg.lateOnlyShops.indexOf(o.shop) >= 0;
      var items = (o.items || []).filter(function (i) { return !i.sold; });
      if (!items.length || !/^0\d{9,11}$/.test(o.phone || '')) return;
      var h = (x.hist || {})[o.phone], b = (((x.base || {})[o.id] || {}).m) || {};
      items = items.map(function (i) {
        var k = pkey(i.name, i.opt), t = told[o.id + '#' + k];
        if (h && h.at.slice(0, 10) >= o.date && (!t || h.at.slice(0, 10) > t.day)) t = { d: h.d, day: h.at.slice(0, 10) };
        if (late && b[k] && (!t || t.d === '미정')) t = { d: b[k], day: o.date, page: true };
        var it = { k: k, name: i.name, opt: i.opt, v: valueOf(x.plan, k, today), told: t ? t.d : '', page: !!(t && t.page), ago: t ? diff(t.day, today) : 0, days: diff(o.date, today), work: workDays(o.date, today, x.holidays) };
        it.cause = cause(it, late);
        return it;
      }).filter(function (i) { return !late || i.cause; });
      if (!items.length) return;
      var c = by[o.phone] = by[o.phone] || { phone: o.phone, name: o.name, shop: o.shop, days: 0, items: [], ids: {}, cs: '', ex: true };
      c.days = Math.max(c.days, diff(o.date, today));
      if (o.cs) c.cs = o.cs;
      if (!o.ex) c.ex = false;
      c.ids[o.id] = {};
      items.forEach(function (i) {
        c.ids[o.id][i.k] = 1;
        c.items.push(i);
      });
    });
    return Object.keys(by).map(function (ph) {
      var c = by[ph], why = '', rank = 0;
      c.items.forEach(function (i) { if (i.cause && i.cause[1] > rank) { why = i.cause[0]; rank = i.cause[1]; } });
      if (why && c.items.every(function (i) { return i.v && i.v !== '미정' && i.v <= tmr; })) why = '';
      c.why = why;
      // 입고일을 비워 둔 상품: 날짜를 아는 다른 상품이 있으면 바로, 모두 모르면 영업일 4일부터 '날짜 미정'과 똑같이 봄. 입고 예정 현황에 날짜가 있으면 제외([일정 가져오기]를 안 누른 것), 현황을 못 읽었으면 적용 안 함
      if (x.sched && c.items.some(function (i) { return i.work >= cfg.unFirstDays || (i.v && i.v !== '미정'); })) c.items.forEach(function (i) { if (!i.v && !(x.sched[i.k] && x.sched[i.k] >= today)) { i.v = '미정'; i.auto = true; } });
      c.noTel = !/^(01\d|050\d)/.test(c.phone);   // 문자를 받을 수 없는 번호 → 직원이 따로 연락
      c.allUn = c.items.every(function (i) { return i.v === '미정'; });
      // 입고일을 전혀 모르는 첫 안내는 영업일 4일부터. 그 전에는 직원이 날짜를 알아봄 (약속한 날짜를 못 지킨 경우는 바로 안내)
      c.early = c.allUn && rank === 2 && !c.items.some(function (i) { return i.cause && i.cause[1] === 2 && i.work >= cfg.unFirstDays; });
      c.ready = !c.noTel && !c.early && c.items.every(function (i) { return i.v; });
      c.kind = c.allUn ? 'none' : rank >= 4 ? 'change' : 'first';
      // 취소·반품·환불을 처리 중인 고객은 기본으로 빼 두고 직원이 확인
      c.hold = /취소|반품|환불/.test(c.cs) && /처리중/.test(c.cs);
      c.sortRank = rank;
      return c;
    }).filter(function (c) { return c.why; }).sort(function (a, b) { return b.sortRank - a.sortRank || b.days - a.days; });
  }

  function message(c, tpl) {
    var t = (tpl || TEMPLATES)[c.kind], seen = {}, lines = [];
    if (c.ex) t = t.replace('주문하신 상품', '교환 상품').replace(CANCEL, ASK);
    c.items.forEach(function (i) {
      if (seen[i.k]) return; seen[i.k] = 1;
      lines.push(showName(i.name) + (optNorm(i.opt) ? ' (' + optNorm(i.opt).replace(/,/g, ' ') + ')' : '') + '\n▶ ' + (i.v === '미정' ? '입고 일정 확인 중' : mdw(i.v) + (c.kind === 'change' && i.told && i.told !== '미정' && i.v !== i.told ? ' 입고로 변경' : ' 입고 예정')));
    });
    return t.split('{이름}').join(c.name).split('{상품}').join(lines.join('\n\n'));
  }

  /* 승인한 고객 1명 → 발송 자료 */
  /* 카톡에서 크게 보이는 제목. 문자에는 없음 (solapi_send.py의 title과 같은 규칙) */
  function title(c) {
    var d = c.items.map(function (i) { return i.v; }).filter(function (v, n, a) { return a.indexOf(v) === n; });
    return d.length > 1 ? '상품별 입고 예정일' : d[0] === '미정' ? '입고 일정 확인 중' : mdw(d[0]) + ' 입고 예정';
  }
  function jobItem(c, tpl) {
    var v = {}; c.items.forEach(function (i) { v[i.k] = i.v; });
    var ids = {}; Object.keys(c.ids).forEach(function (id) { ids[id] = {}; Object.keys(c.ids[id]).forEach(function (k) { ids[id][k] = v[k]; }); });
    return { phone: c.phone, name: c.name, shop: c.shop, kind: c.kind, why: c.why, text: message(c, tpl), ids: ids };
  }

  return { DEFAULT: DEFAULT, TEMPLATES: TEMPLATES, NAMES: NAMES, pkey: pkey, optNorm: optNorm, showName: showName, addDays: addDays, diff: diff, isWork: isWork, workDays: workDays, nextWork: nextWork, md: md, mdw: mdw, dow: dow, bytes: bytes, parseNotice: parseNotice, schedule: schedule, baseline: baseline, overlay: overlay, valueOf: valueOf, targets: targets, message: message, title: title, jobItem: jobItem };
})();
if (typeof module !== 'undefined') module.exports = DelayCore;
