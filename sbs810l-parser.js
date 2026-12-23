/**
 * 스마트비즈 SBS810L(동대문거래처 선주문 진행내역) 해석기
 * 브라우저(입고 예정 현황 화면)와 Node(CCTV PC smartbiz-rounds.js)가 같은 파일을 씁니다.
 *
 * 엑셀 구조: 날짜 하나가 두 칸입니다.  왼쪽 칸 = 그날 발주 수량, 오른쪽 칸 = 그날 입고 수량
 *   예) 100개 발주(20+30+10+20+20), 62개 입고(48+12+2), 잔여 38
 * 날짜는 '발주한 날'이지 입고 예정일이 아닙니다. 입고 예정일은 직원이 화면에서 넣습니다.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SBS810L = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function str(v) { return v === null || v === undefined ? '' : String(v).trim(); }
  function num(v) { var n = parseInt(String(v === null || v === undefined ? '' : v).replace(/,/g, ''), 10); return isNaN(n) ? 0 : n; }

  function toDate(v) {
    if (v instanceof Date && !isNaN(v)) {
      return v.getFullYear() + '-' + ('0' + (v.getMonth() + 1)).slice(-2) + '-' + ('0' + v.getDate()).slice(-2);
    }
    var m = str(v).match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})/);
    return m ? m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2) : '';
  }

  // 기존 선주문현황 시트에서 쓰던 거래처 이름으로 맞춤
  function supplierName(s) {
    if (/님프|NYMPN/i.test(s)) return '님프';
    if (/이프유|SWDCI/i.test(s)) return '이프유(SW컴퍼니)';
    if (/룸잉|아워슬로우/.test(s)) return '아워슬로우(룸잉)';
    if (/페니엘|peniel/i.test(s)) return '페니엘(PENIEL)';
    return s;
  }

  /** rows: 2차원 배열 → { options:[...], errors:[...] } */
  function parse(rows) {
    var options = [], errors = [], supplier = '', product = null, header = null;
    if (!rows.some(function (r) { return str(r[0]) === '옵션' && str(r[2]) === '주문수'; })) {
      return { options: [], errors: ['SBS810L(선주문 진행내역) 엑셀이 아닙니다.'] };
    }
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i] || [], a = str(r[0]);
      if (!a) { header = null; continue; }

      if (a === '옵션') {
        header = [];
        for (var c = 5; c < r.length; c++) { var d = toDate(r[c]); if (d) header.push({ col: c, date: d }); }
        continue;
      }

      if (header) {
        if (!product) { errors.push((i + 1) + '행: 상품명을 찾지 못했습니다.'); continue; }
        var parts = a.split(',');
        var opt = {
          supplier: supplier, internal_name: product.internal, product_name: product.name,
          color: str(parts[0]), size: str(parts.slice(1).join(',')),
          ordered: num(r[2]), received: num(r[3]), remaining: num(r[4]), rounds: []
        };
        var sumO = 0, sumR = 0;
        header.forEach(function (h) {
          var o = num(r[h.col]), rc = num(r[h.col + 1]);
          sumO += o; sumR += rc;
          if (o > 0) opt.rounds.push({ order_date: h.date, qty: o, received: 0 });
        });
        opt.rounds.sort(function (x, y) { return x.order_date < y.order_date ? -1 : 1; });
        // 검산: 회차 합계가 총계와 다르면 틀린 날짜가 나갈 수 있으므로 오류로 알림
        if (sumO !== opt.ordered || sumR !== opt.received || opt.ordered - opt.received !== opt.remaining) {
          errors.push((i + 1) + '행 ' + product.internal + ' ' + a + ': 합계가 맞지 않습니다 (발주 ' + sumO + '/' + opt.ordered + ', 입고 ' + sumR + '/' + opt.received + ')');
          continue;
        }
        // 입고분은 먼저 발주한 회차부터 채움
        var left = opt.received;
        opt.rounds.forEach(function (x, n) { x.no = n + 1; x.received = Math.min(x.qty, left); left -= x.received; });
        options.push(opt);
        continue;
      }

      // 상품명 행: 다음 행이 '옵션'
      if (str((rows[i + 1] || [])[0]) === '옵션') {
        var cut = a.indexOf(' - ');
        product = cut > 0 ? { internal: a.slice(0, cut).trim(), name: a.slice(cut + 3).trim() } : { internal: a, name: a };
      } else if (!str((rows[i - 1] || [])[0]) && str((rows[i + 1] || [])[0])) {
        supplier = supplierName(a); product = null;   // 거래처 행 (바로 아래는 주소)
      }
    }
    return { options: options, errors: errors };
  }

  return { parse: parse };
});
