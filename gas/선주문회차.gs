
// ============================================================
// 선주문 회차별 관리 v4.0  (2026-12-23)
// 시트 '선주문회차': 한 줄 = 상품 옵션의 발주 1회차
// 예상입고일은 직원이 넣고, 엑셀이 다시 올라와도 발주일 기준으로 유지됨
// ============================================================
var ROUND_SHEET_NAME = '선주문회차';
var ROUND_HEADERS = ['거래처', '사입상품명', '상품명', '색상', '사이즈', '회차', '발주일', '발주수량', '입고수량', '남은수량', '예상입고일', '이전날짜', '날짜수정', '업데이트'];

function cell_(v) { return (v === null || v === undefined ? '' : v).toString().trim(); }
function optKey_(internal, color, size) { return cell_(internal) + '|' + cell_(color) + '|' + cell_(size); }
function todayKst_() { return Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd'); }

function readRounds_(ss) {
  var sh = ss.getSheetByName(ROUND_SHEET_NAME);
  if (!sh || sh.getLastRow() <= 1) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, ROUND_HEADERS.length).getValues().map(function (r) {
    return {
      supplier: cell_(r[0]), internal_name: cell_(r[1]), product_name: cell_(r[2]), color: cell_(r[3]), size: cell_(r[4]),
      no: Number(r[5]) || 0, order_date: normalizeDate(r[6]), qty: Number(r[7]) || 0, received: Number(r[8]) || 0,
      remaining: Number(r[9]) || 0, expected_date: normalizeDate(r[10]), prev_date: normalizeDate(r[11]),
      date_updated: cell_(r[12]), updated_at: r[13] instanceof Date ? Utilities.formatDate(r[13], 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss') : cell_(r[13])
    };
  });
}

function writeRounds_(ss, list) {
  var sh = ss.getSheetByName(ROUND_SHEET_NAME) || ss.insertSheet(ROUND_SHEET_NAME);
  var rows = [ROUND_HEADERS].concat(list.map(function (o) {
    return [o.supplier, o.internal_name, o.product_name, o.color, o.size, o.no, o.order_date, o.qty, o.received, o.remaining,
      o.expected_date || '', o.prev_date || '', o.date_updated || '', o.updated_at];
  }));
  var before = sh.getLastRow();
  // 날짜 칸은 글자로 저장 (구글시트가 날짜로 바꾸면 고객 화면에 깨져 보임)
  sh.getRange(1, 1, rows.length, ROUND_HEADERS.length).setNumberFormat('@');
  sh.getRange(1, 1, rows.length, ROUND_HEADERS.length).setValues(rows);
  if (before > rows.length) sh.getRange(rows.length + 1, 1, before - rows.length, ROUND_HEADERS.length).clearContent();
  sh.getRange(1, 1, 1, ROUND_HEADERS.length).setFontWeight('bold').setBackground('#fff3e0');
  sh.setFrozenRows(1);
}

/** 기존 '선주문현황' 시트도 같은 내용으로 맞춤. 예상입고일 = 남은 수량이 모두 들어오는 날 (한 회차라도 미정이면 빈칸) */
function syncPreorderSheet_(ss, list, now) {
  var sh = ss.getSheetByName(PREORDER_SHEET_NAME) || ss.insertSheet(PREORDER_SHEET_NAME);
  var map = {}, order = [];
  list.forEach(function (o) {
    if (o.remaining <= 0) return;
    var k = optKey_(o.internal_name, o.color, o.size);
    if (!map[k]) { map[k] = { o: o, qty: 0, date: '', prev: '', open: false }; order.push(k); }
    map[k].qty += o.remaining;
    if (!o.expected_date) map[k].open = true;
    else if (o.expected_date > map[k].date) { map[k].date = o.expected_date; map[k].prev = o.prev_date; }
  });
  var rows = [['거래처', '사입상품명', '상품명', '색상', '사이즈', '수량', '예상입고일', '업데이트', '이전날짜']];
  order.forEach(function (k) {
    var m = map[k];
    rows.push([m.o.supplier, m.o.internal_name, m.o.product_name, m.o.color, m.o.size, m.qty, m.open ? '' : m.date, now, m.open ? '' : m.prev]);
  });
  var before = sh.getLastRow();
  sh.getRange(1, 7, rows.length, 1).setNumberFormat('@');
  sh.getRange(1, 9, rows.length, 1).setNumberFormat('@');
  sh.getRange(1, 1, rows.length, 9).setValues(rows);
  if (before > rows.length) sh.getRange(rows.length + 1, 1, before - rows.length, 9).clearContent();
}

/** 상품명|색상|사이즈 → 남은 회차 목록 (발주 순서) */
function roundMap_(list) {
  var map = {};
  list.forEach(function (o) {
    if (o.remaining <= 0) return;
    var k = optKey_(o.product_name, o.color, o.size);
    (map[k] = map[k] || []).push(o);
  });
  Object.keys(map).forEach(function (k) { map[k].sort(function (a, b) { return a.no - b.no; }); });
  return map;
}

/**
 * 지금 주문하는 고객이 받게 될 회차 찾기.
 * 가용재고 -6 = 먼저 주문한 6명이 기다리는 중 → 새 고객은 7번째
 * 날짜가 비었거나 지났거나, 대기가 발주 수량보다 많으면 날짜를 약속하지 않음 (입고 확인중)
 */
function pickRound_(stock, rounds, today) {
  var none = { status: 'check', date: '', no: 0, qty: 0, reason: 'none' };
  if (!rounds || !rounds.length) return none;
  var place = Math.max(0, -(Number(stock) || 0)) + 1, sum = 0;
  for (var i = 0; i < rounds.length; i++) {
    sum += rounds[i].remaining;
    if (sum >= place) {
      // 뒤 회차가 앞 회차보다 빠르게 적혀 있으면 늦은 날짜를 씀
      var date = rounds[i].expected_date;
      for (var j = 0; j < i && date; j++) if (rounds[j].expected_date > date) date = rounds[j].expected_date;
      var ok = date && date >= today;
      return { status: ok ? 'preorder' : 'check', date: ok ? date : '', no: rounds[i].no, qty: rounds[i].remaining, reason: ok ? 'ok' : (date ? 'past' : 'nodate') };
    }
  }
  none.reason = 'over';
  return none;
}

/** 재고현황 한 줄의 고객 표시 상태. 회차 정보가 없는 옵션은 저장된 상태 그대로 */
function liveStatus_(row, map, today) {
  var stock = Number(row[4]) || 0, status = cell_(row[5]);
  if (stock > 0 || status === 'soldout') return { status: status, date: '' };
  var rounds = map[optKey_(row[1], row[2], row[3])];
  if (rounds) return pickRound_(stock, rounds, today);
  var d = normalizeDate(row[7]);
  if (status === 'preorder' && (!d || d < today)) return { status: 'check', date: '' };
  return { status: status, date: status === 'preorder' ? d : '' };
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try { return fn(); } finally { SpreadsheetApp.flush(); lock.releaseLock(); }
}

/** 엑셀(SBS810L) 해석 결과 저장. options: [{..., rounds:[{no, order_date, qty, received}]}] */
function saveRounds_(ss, options, now) {
  if (!options || !options.length) return { success: false, message: '회차 데이터가 없습니다.' };
  return withLock_(function () {
    var old = {};
    readRounds_(ss).forEach(function (o) { old[optKey_(o.internal_name, o.color, o.size) + '|' + o.order_date] = o; });
    var list = [], kept = 0;
    options.forEach(function (p) {
      (p.rounds || []).forEach(function (r) {
        var prev = old[optKey_(p.internal_name, p.color, p.size) + '|' + r.order_date] || {};
        var remaining = Math.max(0, (Number(r.qty) || 0) - (Number(r.received) || 0));
        if (prev.expected_date && remaining > 0) kept++;
        list.push({
          supplier: cell_(p.supplier), internal_name: cell_(p.internal_name), product_name: cell_(p.product_name), color: cell_(p.color), size: cell_(p.size),
          no: Number(r.no) || 0, order_date: normalizeDate(r.order_date), qty: Number(r.qty) || 0, received: Number(r.received) || 0, remaining: remaining,
          expected_date: prev.expected_date || '', prev_date: prev.prev_date || '', date_updated: prev.date_updated || '', updated_at: now
        });
      });
    });
    if (!list.length) return { success: false, message: '회차 데이터가 없습니다.' };
    writeRounds_(ss, list);
    syncPreorderSheet_(ss, list, now);
    return { success: true, message: options.length + '개 옵션, ' + list.length + '개 회차 저장 완료 (입고일 유지 ' + kept + '건) (' + now + ')' };
  });
}

/** 예상입고일 저장. order_date가 있으면 그 회차만, 없으면 그 옵션의 남은 회차 전부 */
function saveRoundDates_(ss, updates, now) {
  if (!updates || !updates.length) return { success: false, message: '변경할 데이터가 없습니다.' };
  return withLock_(function () {
    var list = readRounds_(ss), changed = 0, missed = 0;
    updates.forEach(function (u) {
      var k = optKey_(u.internal_name, u.color, u.size), od = normalizeDate(u.order_date), nd = normalizeDate(u.expected_date), hit = false;
      list.forEach(function (o) {
        if (o.remaining <= 0 || optKey_(o.internal_name, o.color, o.size) !== k || (od && o.order_date !== od)) return;
        hit = true;
        if (o.expected_date === nd) return;
        o.prev_date = o.expected_date;
        o.expected_date = nd;
        o.date_updated = now;
        changed++;
      });
      if (!hit) missed++;
    });
    if (changed) { writeRounds_(ss, list); syncPreorderSheet_(ss, list, now); }
    if (missed) return { success: false, message: changed + '개 저장, ' + missed + '개는 이미 입고됐거나 바뀐 회차라 저장하지 못했습니다. 새로고침해 주세요.' };
    return { success: true, message: changed + '개 입고일 저장 완료 (' + now + ')' };
  });
}

/** 직원 화면용: 회차 전체 + 옵션별 대기 주문 수 + 지금 주문하는 고객에게 보이는 회차 */
function listRounds_(ss) {
  var list = readRounds_(ss), map = roundMap_(list), today = todayKst_(), stock = {};
  var sh = ss.getSheetByName(SHEET_NAME), stockAt = '';
  if (sh && sh.getLastRow() > 1) {
    var d = sh.getRange(2, 1, sh.getLastRow() - 1, 9).getValues();
    stockAt = d[0][8] instanceof Date ? Utilities.formatDate(d[0][8], 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss') : cell_(d[0][8]);
    d.forEach(function (r) { stock[optKey_(r[1], r[2], r[3])] = { stock: Number(r[4]) || 0, status: cell_(r[5]) }; });
  }
  var info = {};
  Object.keys(map).forEach(function (k) {
    var s = stock[k];
    if (!s) { info[k] = { stock: null }; return; }
    var p = s.stock > 0 ? { no: 0, reason: 'instock', date: '' } : s.status === 'soldout' ? { no: 0, reason: 'soldout', date: '' } : pickRound_(s.stock, map[k], today);
    info[k] = { stock: s.stock, no: p.no, reason: p.reason, date: p.date };
  });
  return { success: true, rounds: list, info: info, today: today, updated_at: list.length ? list[0].updated_at : '', stock_updated_at: stockAt };
}
