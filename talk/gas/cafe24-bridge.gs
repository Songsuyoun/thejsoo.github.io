/**
 * 더제이수 톡 — 카페24 주문 조회 다리 (Google Apps Script 웹 앱)
 *
 * 하는 일
 *  1) 카페24 앱 설치(로그인) 연결: 처음 한 번 대표님이 '카페24 연결하기'를 누르면 열쇠(토큰)를 받아 이 스크립트 안에만 보관
 *  2) 직원 상담 화면이 "이 고객 주문 보여줘"라고 부르면 카페24에서 주문을 읽어 돌려줌 (읽기 전용)
 *     - 부르는 사람이 등록된 직원인지 Firebase로 확인한 뒤에만 답해요
 *
 * 스크립트 속성 (프로젝트 설정 > 스크립트 속성) — 대표님이 직접 넣어 주세요
 *  CAFE24_MALL_ID        : 카페24 쇼핑몰 아이디
 *  CAFE24_CLIENT_ID      : 개발자센터 앱의 Client ID
 *  CAFE24_CLIENT_SECRET  : 개발자센터 앱의 Client Secret (비밀번호처럼 관리)
 *  SOLAPI_API_KEY        : 솔라피 API Key (알림톡 발송 전용)
 *  SOLAPI_API_SECRET     : 솔라피 API Secret (비밀번호처럼 관리)
 *
 *  ANTHROPIC_API_KEY     : Claude API 키 (AI 답변 초안 전용, 비밀번호처럼 관리)
 *  AI_DAILY_LIMIT        : (선택) 직원 1명당 하루 AI 초안 횟수, 없으면 20
 *
 *  4) AI 답변 초안: 직원이 버튼을 누르면 대화·주문·매크로를 보고 답변 초안을 만들어 돌려줌 (보내지는 않음)
 *     - 직원마다 하루 횟수를 서버에서 세고, 넘으면 Claude를 부르지 않아요
 *
 *  3) 답변 알림톡: 직원이 답하면 고객에게 "답변이 도착했어요" 알림톡을 보냄
 *     - 고객이 상담창을 보고 있으면 안 보내고, 한 상담에 30분에 한 번까지만 보내요
 */

var FIREBASE_PROJECT = 'jsoo-talk';
var SCOPES = 'mall.read_order,mall.read_customer';

function prop_(k) { return PropertiesService.getScriptProperties().getProperty(k); }
function setProp_(k, v) { PropertiesService.getScriptProperties().setProperty(k, v); }
function base_() { return 'https://' + prop_('CAFE24_MALL_ID') + '.cafe24api.com/api/v2'; }
function redirectUri_() { return ScriptApp.getService().getUrl(); }
function html_(body) {
  return HtmlService.createHtmlOutput('<meta name="viewport" content="width=device-width,initial-scale=1"><div style="font-family:sans-serif;max-width:420px;margin:60px auto;padding:24px;border:1px solid #ddd;border-radius:14px;line-height:1.7">' + body + '</div>')
    .setTitle('더제이수 톡 · 카페24 연결');
}

/* ── 1. 카페24 연결 (OAuth) ── */
function doGet(e) {
  var p = (e && e.parameter) || {};
  if (p.code) {
    if (p.state !== prop_('OAUTH_STATE')) return html_('연결 요청이 맞지 않아요. 처음부터 다시 눌러 주세요.');
    try {
      saveTokens_(tokenRequest_({ grant_type: 'authorization_code', code: p.code, redirect_uri: redirectUri_() }));
      return html_('<b>카페24 연결 완료 ✅</b><br>이제 직원 상담 화면에서 고객 주문을 불러올 수 있어요. 이 창은 닫으셔도 돼요.');
    } catch (err) {
      return html_('연결하지 못했어요: ' + String(err).slice(0, 300));
    }
  }
  if (p.action === 'connect') {
    var state = Utilities.getUuid();
    setProp_('OAUTH_STATE', state);
    var url = base_() + '/oauth/authorize?response_type=code&client_id=' + encodeURIComponent(prop_('CAFE24_CLIENT_ID')) +
      '&state=' + state + '&redirect_uri=' + encodeURIComponent(redirectUri_()) + '&scope=' + encodeURIComponent(SCOPES);
    return html_('<b>카페24 연결하기</b><br>아래 버튼을 누르고 쇼핑몰 관리자 계정으로 승인해 주세요.<br><br><a href="' + url + '" target="_top" style="display:inline-block;background:#231F20;color:#fff;padding:12px 18px;border-radius:24px;text-decoration:none">카페24 연결하기</a>');
  }
  var ok = !!prop_('CAFE24_REFRESH_TOKEN');
  return html_('<b>더제이수 톡 · 카페24 다리</b><br>상태: ' + (ok ? '연결됨 ✅ (마지막 갱신 ' + (prop_('CAFE24_TOKEN_AT') || '-') + ')' : '아직 연결 안 됨') +
    '<br><br><a href="' + redirectUri_() + '?action=connect" target="_top">카페24 연결하기 / 다시 연결</a>');
}

function tokenRequest_(payload) {
  var res = UrlFetchApp.fetch(base_() + '/oauth/token', {
    method: 'post',
    headers: { Authorization: 'Basic ' + Utilities.base64Encode(prop_('CAFE24_CLIENT_ID') + ':' + prop_('CAFE24_CLIENT_SECRET')) },
    payload: payload,
    muteHttpExceptions: true
  });
  var j = JSON.parse(res.getContentText() || '{}');
  if (res.getResponseCode() !== 200) throw new Error((j.error_description || j.error || res.getContentText()).toString());
  return j;
}
function saveTokens_(j) {
  setProp_('CAFE24_ACCESS_TOKEN', j.access_token);
  setProp_('CAFE24_REFRESH_TOKEN', j.refresh_token);
  setProp_('CAFE24_ACCESS_EXP', String(Date.parse(j.expires_at) || (Date.now() + 110 * 60 * 1000)));
  setProp_('CAFE24_TOKEN_AT', Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm'));
}
function accessToken_() {
  var exp = Number(prop_('CAFE24_ACCESS_EXP') || 0);
  if (Date.now() < exp - 5 * 60 * 1000) return prop_('CAFE24_ACCESS_TOKEN');
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    exp = Number(prop_('CAFE24_ACCESS_EXP') || 0);
    if (Date.now() < exp - 5 * 60 * 1000) return prop_('CAFE24_ACCESS_TOKEN');
    saveTokens_(tokenRequest_({ grant_type: 'refresh_token', refresh_token: prop_('CAFE24_REFRESH_TOKEN') }));
    return prop_('CAFE24_ACCESS_TOKEN');
  } finally { lock.releaseLock(); }
}
// 갱신 열쇠는 2주가 지나면 만료돼요 → 매일 한 번 새로 받아 두는 시간 트리거용
function keepAlive() { if (prop_('CAFE24_REFRESH_TOKEN')) { setProp_('CAFE24_ACCESS_EXP', '0'); accessToken_(); } }

function api_(path) {
  var res = UrlFetchApp.fetch(base_() + path, {
    headers: { Authorization: 'Bearer ' + accessToken_(), 'Content-Type': 'application/json' },
    muteHttpExceptions: true
  });
  var code = res.getResponseCode();
  var j = JSON.parse(res.getContentText() || '{}');
  if (code !== 200) throw new Error('카페24 ' + code + ': ' + JSON.stringify(j.error || j).slice(0, 200));
  return j;
}

/* ── 2. 직원 화면의 주문 조회 ── */
function doPost(e) {
  var out;
  try {
    var req = JSON.parse(e.postData.contents || '{}');
    if (req.action === 'shipNow') return ContentService.createTextOutput(JSON.stringify(shipNow_(req))).setMimeType(ContentService.MimeType.JSON);
    if (req.action === 'guestOrder') return ContentService.createTextOutput(JSON.stringify(guestOrder_(req))).setMimeType(ContentService.MimeType.JSON);
    var staff = verifyStaff_(req.idToken);
    if (!staff) throw new Error('등록된 직원만 조회할 수 있어요');
    if (req.action === 'notify') out = notify_(req, req.idToken);
    else if (req.action === 'solapiCheck') out = solapiCheck_();
    else if (req.action === 'aiDraft') out = aiDraft_(req, req.idToken, staff);
    else if (req.action === 'aiLeft') out = { ok: true, left: aiLeft_(staff), limit: aiLimit_() };
    else if (req.action === 'aiHandover') out = aiHandover_(req, req.idToken);
    else if (req.action === 'handoverSend') out = handoverSend_(req, staff);
    else {
      if (!prop_('CAFE24_REFRESH_TOKEN')) throw new Error('카페24가 아직 연결되지 않았어요');
      if (req.action === 'orders') out = { ok: true, orders: findOrders_(req) };
      else if (req.action === 'status') out = { ok: true, connected: true };
      else if (req.action === 'phoneCheck') out = phoneCheck_(req);
      else if (req.action === 'guestLog') out = { ok: true, log: JSON.parse(CacheService.getScriptCache().get('GUEST_LOG') || '[]') };
      else throw new Error('알 수 없는 요청');
    }
  } catch (err) {
    out = { ok: false, error: String(err.message || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

// Firebase 로그인 열쇠로 직원 명단 문서를 읽어 봐서, 읽히면 등록된 직원이에요 (보안 규칙이 확인)
function verifyStaff_(idToken) {
  if (!idToken) return null;
  var parts = String(idToken).split('.');
  if (parts.length !== 3) return null;
  var payload = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[1])).getDataAsString());
  var email = payload.email;
  if (!email) return null;
  var url = 'https://firestore.googleapis.com/v1/projects/' + FIREBASE_PROJECT + '/databases/(default)/documents/staff/' + encodeURIComponent(email);
  var res = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + idToken }, muteHttpExceptions: true });
  return res.getResponseCode() === 200 ? email : null;
}

function ymd_(d) { return Utilities.formatDate(d, 'Asia/Seoul', 'yyyy-MM-dd'); }
function findOrders_(req) {
  var end = new Date(), start = new Date(Date.now() - 90 * 24 * 3600 * 1000);
  var q = '/admin/orders?start_date=' + ymd_(start) + '&end_date=' + ymd_(end) + '&embed=items&limit=20';
  if (req.orderNo) q = '/admin/orders/' + encodeURIComponent(req.orderNo) + '?embed=items';
  else if (req.memberId) q += '&member_id=' + encodeURIComponent(req.memberId);
  else if (req.phone) q += '&buyer_cellphone=' + encodeURIComponent(req.phone);
  else if (req.name) q += '&buyer_name=' + encodeURIComponent(req.name);
  else throw new Error('회원아이디·전화번호·주문번호 중 하나가 필요해요');
  var j = api_(q);
  var list = j.orders || (j.order ? [j.order] : []);
  return list.map(function (o) {
    return {
      no: o.order_id, date: String(o.order_date || '').slice(0, 10), paid: o.paid === 'T',
      amount: o.actual_order_amount ? o.actual_order_amount.payment_amount || o.actual_order_amount.order_price_amount : o.payment_amount,
      buyer: o.billing_name || '', member: o.member_id || '',
      items: (o.items || []).map(function (it) {
        return { name: it.product_name, option: it.option_value || '', qty: it.quantity, status: it.order_status, statusText: it.status_text || '', invoice: it.tracking_no || '', courier: it.shipping_company_name || '', shipped: String(it.shipped_date || '').slice(0, 10), delivered: String(it.delivered_date || '').slice(0, 10) };
      })
    };
  }).map(function (o, oi) { addTrace_(o, oi); return o; });
}

// 비회원 고객 상담창: 주문번호 + 연락처가 둘 다 맞는 주문만 상품명·옵션을 돌려줘요 (주소·금액은 안 보내요)
function guestOrder_(req) {
  var r = guestOrderRun_(req);
  try {   // 최근 시도 기록 (직원 점검용, 번호는 뒷4자리만)
    var c = CacheService.getScriptCache(), log = JSON.parse(c.get('GUEST_LOG') || '[]');
    log.unshift({ t: Utilities.formatDate(new Date(), 'Asia/Seoul', 'MM-dd HH:mm:ss'), no: String(req.orderNo || '').slice(0, 20), ph: '***' + String(req.phone || '').replace(/\D/g, '').slice(-4), found: !!r.found, why: r.why || '' });
    c.put('GUEST_LOG', JSON.stringify(log.slice(0, 30)), 21600);
  } catch (e) {}
  return r;
}
function guestOrderRun_(req) {
  var no = String(req.orderNo || '').trim(), ph = String(req.phone || '').replace(/\D/g, '');
  if (!/^\d{8}-\d{7}$/.test(no) || !/^01\d{8,9}$/.test(ph) || !prop_('CAFE24_REFRESH_TOKEN')) return { ok: true, found: false, why: 'input' };
  var cache = CacheService.getScriptCache(), ck = 'GUEST_' + ph, n = Number(cache.get(ck) || 0);
  if (n >= 8) return { ok: true, found: false, why: 'limit' };          // 같은 번호로 10분에 8번까지
  cache.put(ck, String(n + 1), 600);
  try {
    var o = api_('/admin/orders/' + encodeURIComponent(no) + '?embed=items,buyer,receivers').order;
    if (!o) return { ok: true, found: false, why: 'noorder' };
    if (orderPhones_(o).indexOf(ph) < 0) return { ok: true, found: false, why: 'nomatch' };
    return { ok: true, found: true, order: { no: o.order_id, date: String(o.order_date || '').slice(0, 10),
      items: (o.items || []).slice(0, 8).map(function (it) { return { name: it.product_name, option: it.option_value || '' }; }) } };
  } catch (e) { return { ok: true, found: false, why: 'error: ' + String(e.message || e).slice(0, 80) }; }
}
// 상담 고객이 그 주문의 주인인지 (회원 아이디 또는 주문자·받는 분 휴대폰 번호)
function ownOrder_(c, no, o) {
  var cu = c.customer || {};
  if (cu.memberId && o.member && String(cu.memberId) === String(o.member)) return true;
  var ph = String(cu.phone || '').replace(/\D/g, '');
  if (!/^01\d{8,9}$/.test(ph)) return false;
  try { return orderPhones_(api_('/admin/orders/' + encodeURIComponent(no) + '?embed=buyer,receivers').order || {}).indexOf(ph) >= 0; } catch (e) { return false; }
}
// 주문자·받는 분 휴대폰 번호 (숫자만)
function orderPhones_(o) {
  var list = [];
  if (o.buyer) list.push(o.buyer.cellphone, o.buyer.phone);
  (o.receivers || []).forEach(function (r) { list.push(r.cellphone, r.phone); });
  list.push(o.buyer_cellphone, o.buyer_phone);
  return list.map(function (x) { return String(x || '').replace(/\D/g, ''); }).filter(function (x) { return x.length >= 10; });
}
// (직원 전용) 연락처 검색 점검: 주문의 번호 뒷4자리와 목록 검색 결과 수
function phoneCheck_(req) {
  var o = api_('/admin/orders/' + encodeURIComponent(req.orderNo) + '?embed=items,buyer,receivers').order || {};
  var ps = orderPhones_(o), p = ps[0] || '', end = new Date(), start = new Date(Date.now() - 90 * 864e5), base = '/admin/orders?start_date=' + ymd_(start) + '&end_date=' + ymd_(end) + '&limit=50&buyer_cellphone=';
  var hy = p.replace(/^(01\d)(\d{3,4})(\d{4})$/, '$1-$2-$3'), a = 0, b = 0;
  try { a = (api_(base + encodeURIComponent(p)).orders || []).length; } catch (e) { a = 'err'; }
  try { b = (api_(base + encodeURIComponent(hy)).orders || []).length; } catch (e) { b = 'err'; }
  return { ok: true, phones: ps.map(function (x) { return '***' + x.slice(-4); }), byDigits: a, byHyphen: b, buyerKeys: Object.keys(o.buyer || {}).join(',') };
}

// 배송 조회 카드용 데이터 (송장별로 묶어요) — store.js 의 U.shipData 와 같은 모양
function shipData_(o) {
  var groups = [], by = {};
  (o.items || []).forEach(function (it) {
    var k = it.invoice || '_none';
    if (!by[k]) { by[k] = { courier: it.courier || '', invoice: it.invoice || '', shipped: it.shipped || '', delivered: it.delivered || '', status: it.statusText || it.status || '', trace: it.trace || null, items: [] }; groups.push(by[k]); }
    by[k].items.push({ name: it.name, option: it.option || '', qty: it.qty || 1 });
  });
  return { no: o.no, groups: groups.slice(0, 4) };
}

/* ── 2-1. 우체국 배송 위치 (공공데이터포털 '우체국 종적 조회', 스크립트 속성 EPOST_KEY) ── */
var traceBudget_ = 0;
function addTrace_(o, oi) {
  if (oi === 0) traceBudget_ = 6;                          // 한 번 조회에 우체국 호출은 최대 6번
  if (!prop_('EPOST_KEY')) return;
  var seen = {};
  o.items.forEach(function (it) {
    var no = String(it.invoice || '').replace(/\D/g, '');
    if (!/^\d{13}$/.test(no) || (it.courier && !/우체국|우편|epost/i.test(it.courier))) return;
    if (it.delivered && Date.now() - new Date(it.delivered + 'T00:00:00+09:00').getTime() > 3 * 864e5) return;
    if (!seen[no]) { if (traceBudget_ <= 0) return; traceBudget_--; seen[no] = tracePost_(no) || 'none'; }
    if (seen[no] !== 'none') it.trace = seen[no];
  });
}
function tracePost_(no) {
  var cache = CacheService.getScriptCache(), ck = 'TRACE_' + no, hit = cache.get(ck);
  if (hit) return hit === 'none' ? null : JSON.parse(hit);
  var out = null;
  try {
    var url = 'http://openapi.epost.go.kr/trace/retrieveLongitudinalCombinedService/retrieveLongitudinalCombinedService/getLongitudinalCombinedList' +
      '?ServiceKey=' + encodeURIComponent(prop_('EPOST_KEY')) + '&rgist=' + no;
    var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
    if (res.getResponseCode() === 200) out = parseTrace_(res.getContentText());
  } catch (e) { out = null; }
  cache.put(ck, out ? JSON.stringify(out) : 'none', out ? 600 : 120);   // 10분 (실패는 2분) 동안 다시 안 물어봄
  return out;
}
function parseTrace_(xml) {
  var root = XmlService.parse(xml).getRootElement(), steps = [], state = '';
  (function walk(el) {
    var kids = el.getChildren(), names = {};
    kids.forEach(function (k) { names[k.getName().toLowerCase()] = k.getText().trim(); });
    if (names.trackstate && !state) state = names.trackstate;
    if (names.date && (names.location || names.statue)) steps.push({ d: names.date, t: names.time || '', s: names.statue || names.status || '', at: names.location || '' });
    kids.forEach(walk);
  })(root);
  if (!steps.length && !state) return null;
  steps.sort(function (a, b) { return (a.d + a.t) < (b.d + b.t) ? -1 : 1; });
  return { state: state, steps: steps.slice(-6) };
}
// 고객·직원에게 보여줄 한 줄: "📍 배달준비 · 김해우체국 (12/22 14:20)"
function traceLine_(tr) {
  if (!tr) return '';
  var last = tr.steps[tr.steps.length - 1];
  if (!last) return tr.state ? '📍 ' + tr.state : '';
  var md = last.d.replace(/^\d{4}[-.]?(\d{2})[-.]?(\d{2})$/, function (m, a, b) { return Number(a) + '/' + Number(b); });
  var st = (last.s || tr.state) === '운송장출력' ? '송장 발행 (우체국 접수 전)' : (last.s || tr.state);
  return '📍 ' + st + (last.at ? ' · ' + last.at : '') + ' (' + md + (last.t ? ' ' + last.t : '') + ')';
}

/* ── 3. 답변 알림톡 (솔라피) ── */
var SOLAPI_PFID = 'KA01PF261217103855165PfMB8iCQh9n';          // 카카오 채널 '더제이수'
var SOLAPI_TEMPLATE = 'KA01TP261217104227322IUN9eE1iMcb';      // 상담 답변 도착 안내
var NOTIFY_GAP_MS = 30 * 60 * 1000;                              // 한 상담에 30분에 한 번
var SEEN_MS = 90 * 1000;                                         // 고객이 90초 안에 상담창을 봤으면 안 보냄

function fsUrl_(path) { return 'https://firestore.googleapis.com/v1/projects/' + FIREBASE_PROJECT + '/databases/(default)/documents/' + path; }
function num_(v) { return v ? Number(v.integerValue || v.doubleValue || 0) : 0; }
function str_(v) { return v ? String(v.stringValue || '') : ''; }

function fsPatch_(cid, idToken, fields) {
  var mask = Object.keys(fields).map(function (k) { return 'updateMask.fieldPaths=' + k; }).join('&');
  var res = UrlFetchApp.fetch(fsUrl_('conversations/' + cid) + '?' + mask + '&currentDocument.exists=true', {
    method: 'patch', contentType: 'application/json', headers: { Authorization: 'Bearer ' + idToken },
    payload: JSON.stringify({ fields: fields }), muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) throw new Error('상담 기록을 고치지 못했어요 (' + res.getResponseCode() + ')');
}

function notify_(req, idToken) {
  var cid = String(req.convId || '');
  if (!/^[A-Za-z0-9]{10,40}$/.test(cid)) throw new Error('상담 번호가 이상해요');
  if (!prop_('SOLAPI_API_KEY') || !prop_('SOLAPI_API_SECRET')) return { ok: true, sent: false, reason: '솔라피 키가 아직 없어요' };
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var res = UrlFetchApp.fetch(fsUrl_('conversations/' + cid), { headers: { Authorization: 'Bearer ' + idToken }, muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) throw new Error('상담을 찾지 못했어요');
    var f = JSON.parse(res.getContentText()).fields || {};
    var cust = (f.customer && f.customer.mapValue && f.customer.mapValue.fields) || {};
    var name = str_(cust.name).slice(0, 20) || '고객';
    var phone = str_(cust.phone).replace(/\D/g, '');
    var now = Date.now();
    if (!/^01\d{8,9}$/.test(phone)) return { ok: true, sent: false, reason: '휴대폰 번호가 없어요' };
    if (now - num_(f.seenAt) < SEEN_MS) return { ok: true, sent: false, reason: '고객이 상담창을 보고 있어요' };
    var prev = num_(f.notifiedAt);
    if (now - prev < NOTIFY_GAP_MS) return { ok: true, sent: false, reason: '30분 안에 이미 알림을 보냈어요' };

    var key = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
    fsPatch_(cid, idToken, { linkKey: { stringValue: key }, notifiedAt: { integerValue: String(now) } });
    try {
      // 알림톡이 안 가면(카톡 미사용 등) 문자로 대신 보내요 — 문자에는 버튼이 없어서 링크를 본문에 넣어요
      var msg = { to: phone, kakaoOptions: { pfId: SOLAPI_PFID, templateId: SOLAPI_TEMPLATE, disableSms: true,   // 문자 대체발송은 고정 IP가 필요해 Apps Script에선 못 써요
        variables: { '#{고객명}': name, '#{링크키}': cid + '.' + key } },
        text: '[더제이수] ' + name + '님, 문의하신 상담에 답변이 도착했어요.\n아래 링크에서 확인해 주세요.\nhttps://thejsoo.com/?talk=' + cid + '.' + key };
      if (prop_('SOLAPI_FROM')) msg.from = prop_('SOLAPI_FROM');
      var r = solapi_('post', '/messages/v4/send', { message: msg });
      var code = String(r.statusCode || '');
      if (code && !/^[23]/.test(code)) throw new Error(r.statusMessage || code);
    } catch (err) {
      fsPatch_(cid, idToken, { notifiedAt: { integerValue: String(prev) } });   // 실패하면 30분 제한을 되돌려요
      throw new Error('알림톡을 보내지 못했어요: ' + String(err.message || err).slice(0, 160));
    }
    return { ok: true, sent: true };
  } finally { lock.releaseLock(); }
}

function solapiCheck_() {
  if (!prop_('SOLAPI_API_KEY') || !prop_('SOLAPI_API_SECRET')) return { ok: false, error: '솔라피 키가 스크립트 속성에 없어요' };
  solapi_('get', '/messages/v4/list?limit=1');
  return { ok: true, solapi: 'connected' };
}

function solapi_(method, path, body) {
  var date = new Date().toISOString();
  var salt = Utilities.getUuid().replace(/-/g, '');
  var sig = Utilities.computeHmacSha256Signature(date + salt, prop_('SOLAPI_API_SECRET'))
    .map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
  var opt = { method: method, muteHttpExceptions: true, contentType: 'application/json',
    headers: { Authorization: 'HMAC-SHA256 apiKey=' + prop_('SOLAPI_API_KEY') + ', date=' + date + ', salt=' + salt + ', signature=' + sig } };
  if (body) opt.payload = JSON.stringify(body);
  var res = UrlFetchApp.fetch('https://api.solapi.com' + path, opt);
  var j = {};
  try { j = JSON.parse(res.getContentText() || '{}'); } catch (e) {}
  if (res.getResponseCode() !== 200) throw new Error('솔라피 ' + res.getResponseCode() + ': ' + (j.errorMessage || j.errorCode || res.getContentText()).toString().slice(0, 160));
  return j;
}

/* ── 4. 서버 자동 처리 (직원 화면이 꺼져 있어도 1분마다) ──
 * 자동 종료 · 종료 전 확인 메시지 · 배송 조회 자동 답변
 * 처음 한 번: 편집기에서 installSweep 실행(권한 승인) → 1분마다 sweep 이 돌아요.
 * 대표 계정 권한으로 파이어베이스를 직접 읽고 써요 (appsscript.json 에 datastore 권한 필요).
 */
var KST = 9 * 3600 * 1000;
var HOURS = { days: [1, 2, 3, 4, 5], open: '10:30', close: '17:00', lunch: ['13:00', '14:00'] };
var DEFAULT_HOLIDAYS = ['2026-12-25', '2027-01-01', '2027-02-06', '2027-02-07', '2027-02-08', '2027-02-09', '2027-03-01'];
var DEFAULT_CLOSE_MSG = '추가 문의가 없으셔서 상담을 종료할게요. 더 궁금하신 점이 있으면 언제든 다시 말씀해 주세요. 감사합니다 :)';
var DEFAULT_REMIND_MSG = '고객님, 추가로 궁금하신 점은 없으실까요? 😊\n답변이 없으시면 잠시 후 상담이 자동으로 종료돼요. 종료 후에도 언제든 다시 문의하실 수 있어요.';

function installSweep() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'sweep') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('sweep').timeBased().everyMinutes(1).create();
  sweep();
  return '1분마다 자동 처리 시작';
}

function fsAdmin_(method, path, body) {
  var opt = { method: method, contentType: 'application/json', muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } };
  if (body) opt.payload = JSON.stringify(body);
  var res = UrlFetchApp.fetch('https://firestore.googleapis.com/v1/projects/' + FIREBASE_PROJECT + '/databases/(default)/documents' + path, opt);
  var code = res.getResponseCode();
  if (code !== 200) { var e = new Error('firestore ' + code + ' ' + res.getContentText().slice(0, 200)); e.code = code; throw e; }
  return JSON.parse(res.getContentText() || '{}');
}
function plain_(v) {
  if (!v) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(plain_);
  if ('mapValue' in v) { var o = {}, f = v.mapValue.fields || {}; Object.keys(f).forEach(function (k) { o[k] = plain_(f[k]); }); return o; }
  return null;
}
function doc_(d) { var o = plain_({ mapValue: { fields: d.fields || {} } }); o._name = d.name; o._updateTime = d.updateTime; o.id = d.name.split('/').pop(); return o; }
function sval_(x) { return typeof x === 'number' ? (Math.floor(x) === x ? { integerValue: String(x) } : { doubleValue: x }) : { stringValue: String(x) }; }
function query_(field, value) {
  var r = fsAdmin_('post', ':runQuery', { structuredQuery: { from: [{ collectionId: 'conversations' }], where: { fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: sval_(value) } }, limit: 500 } });
  return (r || []).filter(function (x) { return x.document; }).map(function (x) { return doc_(x.document); });
}
function newId_() { return Utilities.getUuid().replace(/-/g, '').slice(0, 20); }

// 대화에 봇 메시지를 넣고 상담 문서를 고쳐요 — 그사이 바뀌었으면(updateTime 다름) 아무것도 안 해요
function commitBot_(c, texts, fields, del) {
  var base = 'projects/' + FIREBASE_PROJECT + '/databases/(default)/documents/conversations/' + c.id;
  var now = Date.now(), writes = [];
  texts.forEach(function (t, i) {
    var mf = { from: { stringValue: t.from || 'bot' }, text: { stringValue: t.text }, by: { stringValue: '' }, at: { integerValue: String(now + i) } };
    if (t.ship) mf.ship = { stringValue: t.ship };
    writes.push({ update: { name: base + '/messages/' + newId_(), fields: mf } });
  });
  var f = {}; Object.keys(fields).forEach(function (k) { f[k] = sval_(fields[k] === '@now' ? now : fields[k]); });
  var mask = Object.keys(f).concat(del || []);
  writes.push({ update: { name: base, fields: f }, updateMask: { fieldPaths: mask }, currentDocument: { updateTime: c._updateTime } });
  try { fsAdmin_('post', ':commit', { writes: writes }); return true; }
  catch (e) { if (e.code === 400 || e.code === 409 || e.code === 412) return false; throw e; }
}

function hm_(s) { var p = s.split(':'); return (+p[0]) * 60 + (+p[1]); }
function kstDay_(ms) { var d = new Date(ms + KST); return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(), dow: d.getUTCDay() }; }
function isWork_(k, holidays) {
  var s = k.y + '-' + ('0' + (k.m + 1)).slice(-2) + '-' + ('0' + k.d).slice(-2);
  return HOURS.days.indexOf(k.dow) >= 0 && holidays.indexOf(s) < 0;
}
function addBusinessMs_(from, need, holidays) {
  var w = [[hm_(HOURS.open), hm_(HOURS.close)]];   // 점심시간도 포함해서 셈 (12/18 대표 결정)
  var left = need, k0 = kstDay_(from);
  for (var day = 0; day < 60 && left > 0; day++) {
    var mid = Date.UTC(k0.y, k0.m, k0.d + day) - KST;   // 그날 한국 자정
    if (!isWork_(kstDay_(mid), holidays)) continue;
    for (var i = 0; i < w.length; i++) {
      var s = mid + w[i][0] * 60000, e = mid + w[i][1] * 60000;
      if (e <= from) continue;
      var st = Math.max(s, from);
      if (e - st >= left) return st + left;
      left -= (e - st);
    }
  }
  return from + need;
}

function sweep() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  try {
    var wf = {}, settings = {};
    try { wf = doc_(fsAdmin_('get', '/public/workflow')); } catch (e) { if (e.code !== 404) throw e; }
    try { settings = doc_(fsAdmin_('get', '/settings/main')); } catch (e) { if (e.code !== 404) throw e; }
    var holidays = Array.isArray(wf.holidays) ? wf.holidays : DEFAULT_HOLIDAYS;
    var closeOn = wf.autoCloseOn !== false, hours = +wf.autoCloseHours > 0 ? +wf.autoCloseHours : 4;
    var bizOnly = typeof wf.autoCloseBusinessOnly === 'boolean' ? wf.autoCloseBusinessOnly : true;
    var closeMsg = (wf.autoCloseMessage || '').trim() || DEFAULT_CLOSE_MSG;
    var remindOn = wf.remindOn !== false, remindMin = +wf.remindMinutes > 0 ? +wf.remindMinutes : 60;
    var remindMsg = (wf.remindMessage || '').trim() || DEFAULT_REMIND_MSG;
    var now = Date.now();

    // 1) 자동 종료 · 종료 전 확인
    if (closeOn) query_('status', 'open').forEach(function (c) {
      if (!c.lastStaffAt || (c.lastCustomerAt || 0) > c.lastStaffAt) return;
      var need = hours * 3600000;
      var due = settings.testAutoClose ? c.lastStaffAt + 60000 : (bizOnly ? addBusinessMs_(c.lastStaffAt, need, holidays) : c.lastStaffAt + need);
      if (now >= due) {
        commitBot_(c, [{ text: closeMsg }, { from: 'system', text: '상담이 종료됐어요' }],
          { status: 'closed', closedAt: '@now', closedBy: 'auto', updatedAt: '@now', lastText: closeMsg }, ['typing']);
      } else if (remindOn && !settings.testAutoClose && remindMin * 60000 < need && now >= due - remindMin * 60000 && c.remindedFor !== c.lastStaffAt) {
        commitBot_(c, [{ text: remindMsg }], { remindedFor: c.lastStaffAt, updatedAt: '@now', lastText: remindMsg });
      }
    });

    // 2) 배송 조회 자동 답변 (카페24 연결돼 있을 때만)
    if (wf.shipOn !== false && prop_('CAFE24_REFRESH_TOKEN')) query_('status', 'waiting').forEach(function (c) { shipOne_(c, now); });
    setProp_('SWEEP_AT', Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss'));
  } finally { lock.releaseLock(); }
}



// 배송 조회 자동 안내 한 건 (1분 sweep 과 고객 화면 shipNow 가 같이 써요)
function shipOne_(c, now) {
      if (c.category !== 'delivery' || c.autoShip) return false;
      if (c.detail && c.detail !== '배송 조회') return false;
      var no = c.order && c.order.no;
      if (!/^\d{8}-\d{7}$/.test(no || '') || now - (c.createdAt || 0) > 6 * 3600000) return false;
      var o;
      try { o = findOrders_({ orderNo: no })[0]; } catch (e) { o = null; }
      // 본인 주문인지 확인: 회원은 회원 아이디, 비회원은 휴대폰 번호가 주문과 맞아야 배송 정보를 보여줘요
      if (o && !ownOrder_(c, no, o)) {
        var chk = '주문 확인이 필요해서 담당자가 확인 후 배송 현황을 안내드릴게요.';
        return commitBot_(c, [{ text: chk }], { autoShip: now, updatedAt: '@now', lastText: chk });
      }
      if (!o || !o.items || !o.items.length) {
        var miss = '주문 정보를 바로 찾지 못했어요. 담당자가 확인 후 배송 현황을 안내드릴게요.';
        return commitBot_(c, [{ text: miss }], { autoShip: now, updatedAt: '@now', lastText: miss });
      }
      var lines = o.items.slice(0, 6).map(function (it) {
        var st = it.statusText || it.status || '';
        return '• ' + it.name + (it.option ? ' (' + it.option + ')' : '') + '\n   ' + st + (it.invoice ? ' · ' + (it.courier ? it.courier + ' ' : '') + it.invoice : '') +
          (it.trace ? '\n   ' + traceLine_(it.trace) : '');
      }).join('\n');
      var anyInv = o.items.some(function (it) { return it.invoice; });
      var allTr = anyInv && o.items.every(function (it) { return !it.invoice || it.trace; });
      var text = '📦 주문하신 상품의 배송 현황이에요 (주문번호 ' + o.no + ')\n' + lines + '\n\n' +
        (allTr ? '📍 표시는 우체국에서 방금 확인한 현재 위치예요.' : anyInv ? '송장번호로 택배사 홈페이지에서 실시간 위치를 확인하실 수 있어요.' : '아직 출고 전인 상품은 출고되면 송장번호를 알려드릴게요.') +
        '\n추가로 궁금하신 점을 남겨 주시면 담당자가 확인해 드릴게요.';
      return commitBot_(c, [{ text: text, ship: JSON.stringify(shipData_(o)) }], { autoShip: now, updatedAt: '@now', lastText: text });
}

// 고객 화면: 배송 조회를 고르면 바로 불러요. 고객 본인 상담인지 고객 로그인 열쇠로 확인해요.
function shipNow_(req) {
  var cid = String(req.cid || '');
  if (!/^[A-Za-z0-9]{10,40}$/.test(cid) || !req.idToken) throw new Error('잘못된 요청');
  for (var i = 0; i < 5; i++) {
    var res = UrlFetchApp.fetch(fsUrl_('conversations/' + cid), { headers: { Authorization: 'Bearer ' + req.idToken }, muteHttpExceptions: true });
    if (res.getResponseCode() === 200) break;
    if (res.getResponseCode() !== 404 || i === 4) throw new Error('상담을 확인하지 못했어요');
    Utilities.sleep(1200);
  }
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: true, later: true };
  try {
    var c = doc_(fsAdmin_('get', '/conversations/' + cid));
    if (!prop_('CAFE24_REFRESH_TOKEN')) return { ok: true, sent: false };
    return { ok: true, sent: !!shipOne_(c, Date.now()) };
  } finally { lock.releaseLock(); }
}

/* ── 4. AI 답변 초안 (Claude API) ── */
var AI_MODEL = 'claude-sonnet-5-5';
var AI_GUIDE_DEFAULT = [
  '너는 여성의류 쇼핑몰 더제이수(the J.Soo) 고객센터 직원이 보낼 답변의 "초안"을 쓰는 도우미야. 직원이 읽고 고쳐서 보낸다.',
  '- 브랜드: 30~40대 여성 오피스룩·하객룩, 슬로건 "단정한 우아함". 말투는 단정하고 따뜻한 존댓말(~해요/~드릴게요). 과한 감탄·이모티콘은 쓰지 않기.',
  '- "^^"는 더제이수가 실제로 쓰는 표현이라 써도 되지만 남발하지 않기: 한 답변에 많아야 1번, 인사·감사·마무리처럼 부드러움이 필요한 자리에만. 사과·불량·환불 지연처럼 무거운 상황에는 쓰지 않기.',
  '- 첫 줄은 "안녕하세요 고객님, 더제이수입니다." 처럼 짧게 인사하고 바로 본론. 3~6문장 안으로 짧게.',
  '- 아래 [매크로]에 있는 기간·금액·정책만 사실로 쓴다. 모르는 정보(입고일, 재고, 환불 완료 여부 등)는 지어내지 말고 "확인 후 다시 안내드릴게요"라고 쓴다.',
  '- 주문 정보가 있으면 상품명·주문번호를 자연스럽게 언급한다. 고객 개인정보(전화번호 등)는 답변에 다시 적지 않는다.',
  '- 사과가 필요한 상황이면 먼저 정중히 사과한다. 약속(무료 교환, 적립금 지급 등)은 [매크로]에 있는 경우만 쓴다.',
  '- 답변 본문만 출력한다. 설명·제목·따옴표 없이.'
].join('\n');

function aiLimit_() { return Math.max(1, Number(prop_('AI_DAILY_LIMIT') || 20)); }
function aiKey_(email) { return 'AI_CNT_' + Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyyMMdd') + '_' + email; }
function aiLeft_(email) { return Math.max(0, aiLimit_() - Number(prop_(aiKey_(email)) || 0)); }

// Firestore REST 값 → 보통 값
function fsVal_(v) {
  if (!v) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  if ('mapValue' in v) { var o = {}, f = v.mapValue.fields || {}; Object.keys(f).forEach(function (k) { o[k] = fsVal_(f[k]); }); return o; }
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fsVal_);
  return null;
}
function fsGet_(path, idToken) {
  var res = UrlFetchApp.fetch(fsUrl_(path), { headers: { Authorization: 'Bearer ' + idToken }, muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) return null;
  return JSON.parse(res.getContentText());
}
function fsDoc_(path, idToken) { var j = fsGet_(path, idToken); return j && j.fields ? fsVal_({ mapValue: { fields: j.fields } }) : null; }

// CS 인수인계를 슬랙 #cs-인수인계 방으로 보내요
// 스크립트 속성 SLACK_HANDOVER_WEBHOOK = #cs-인수인계 방 웹훅 주소 (공개 코드에 넣지 않아요)
function handoverSend_(req, staff) {
  var u = prop_('SLACK_HANDOVER_WEBHOOK');
  if (!u) return { ok: false, need: 'webhook', error: '슬랙 인수인계 방이 아직 연결되지 않았어요 (대표님께 문의)' };
  var text = String(req.text || '').trim().slice(0, 3500);
  if (!text) throw new Error('보낼 내용이 없어요');
  var res = UrlFetchApp.fetch(u, { method: 'post', contentType: 'application/json; charset=utf-8', muteHttpExceptions: true,
    payload: JSON.stringify({ text: text + '\n_보낸 사람: ' + (String(req.by || '').trim().slice(0, 20) || String(staff || '').replace(/@.*/, '')) + '_' }) });
  if (res.getResponseCode() !== 200) return { ok: false, error: '슬랙 전송 실패 (' + res.getResponseCode() + ')' };
  return { ok: true };
}

// CS 인수인계용 접수 내용 요약 (1~2줄). AI 초안 횟수와 따로, 짧게만 써요
function aiHandover_(req, idToken) {
  var cid = String(req.convId || '');
  if (!/^[A-Za-z0-9]{10,40}$/.test(cid)) throw new Error('상담 번호가 이상해요');
  if (!prop_('ANTHROPIC_API_KEY')) throw new Error('AI 키가 아직 설정되지 않았어요');
  var c = fsDoc_('conversations/' + cid, idToken);
  if (!c) throw new Error('상담을 찾지 못했어요');
  var ms = (fsGet_('conversations/' + cid + '/messages?pageSize=300', idToken) || {}).documents || [];
  ms = ms.map(function (d) { return fsVal_({ mapValue: { fields: d.fields || {} } }); })
    .sort(function (a, b) { return (a.at || 0) - (b.at || 0); }).slice(-40);
  var convo = ms.filter(function (m) { return m.from === 'customer' || m.from === 'staff'; }).map(function (m) {
    return (m.from === 'customer' ? '고객' : '직원') + ': ' + String(m.text || (m.image ? '(사진 첨부)' : '')).slice(0, 600);
  }).join('\n');
  var user = '문의 유형: ' + (c.categoryLabel || '') + (c.detail ? ' / ' + c.detail : '') + '\n\n[대화]\n' + convo +
    '\n\n위 상담을 다른 CS 직원에게 넘길 인수인계용으로 요약해 줘. 형식:\n' +
    '접수: (고객이 무엇을 요청했는지 한 문장, 사진 첨부 여부 포함)\n진행: (직원이 지금까지 안내·처리한 것 한 문장, 없으면 "아직 답변 전")\n' +
    '다른 말 없이 이 두 줄만. 고객 이름·전화번호는 쓰지 마.';
  var res = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { 'x-api-key': prop_('ANTHROPIC_API_KEY'), 'anthropic-version': '2023-06-01' },
    payload: JSON.stringify({ model: prop_('AI_MODEL') || AI_MODEL, max_tokens: 250, messages: [{ role: 'user', content: user }] })
  });
  var j = JSON.parse(res.getContentText() || '{}');
  if (res.getResponseCode() !== 200) throw new Error('AI 응답 오류 ' + res.getResponseCode());
  var text = (j.content || []).filter(function (b) { return b.type === 'text'; }).map(function (b) { return b.text; }).join('').trim();
  if (!text) throw new Error('AI가 빈 답을 줬어요');
  return { ok: true, text: text };
}

function aiDraft_(req, idToken, email) {
  var cid = String(req.convId || '');
  if (!/^[A-Za-z0-9]{10,40}$/.test(cid)) throw new Error('상담 번호가 이상해요');
  if (!prop_('ANTHROPIC_API_KEY')) throw new Error('AI 키가 아직 설정되지 않았어요 (대표님께 문의)');

  // 1) 하루 횟수: 먼저 세고(잠금) 넘으면 바로 막아요
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  var key = aiKey_(email), used;
  try {
    used = Number(prop_(key) || 0);
    if (used >= aiLimit_()) return { ok: false, limited: true, left: 0, error: '오늘 AI 초안 ' + aiLimit_() + '번을 모두 썼어요. 내일 다시 쓸 수 있어요.' };
    setProp_(key, String(used + 1));
    var today = key.slice(0, 15), props = PropertiesService.getScriptProperties();   // 지난 날짜 횟수는 지워요
    props.getKeys().forEach(function (k) { if (k.indexOf('AI_CNT_') === 0 && k.slice(0, 15) !== today) props.deleteProperty(k); });
  } finally { lock.releaseLock(); }

  try {
    // 2) 상담·메시지·매크로·가이드 읽기 (직원 열쇠로 — 보안 규칙 그대로)
    var c = fsDoc_('conversations/' + cid, idToken);
    if (!c) throw new Error('상담을 찾지 못했어요');
    var ms = (fsGet_('conversations/' + cid + '/messages?pageSize=300', idToken) || {}).documents || [];
    ms = ms.map(function (d) { return fsVal_({ mapValue: { fields: d.fields || {} } }); })
      .sort(function (a, b) { return (a.at || 0) - (b.at || 0); }).slice(-30);
    var macros = ((fsGet_('macros?pageSize=200', idToken) || {}).documents || [])
      .map(function (d) { var m = fsVal_({ mapValue: { fields: d.fields || {} } }); return '■ ' + (m.key || '') + ': ' + String(m.text || '').replace(/\s+/g, ' ').slice(0, 400); })
      .join('\n').slice(0, 14000);
    var st = fsDoc_('settings/main', idToken) || {};
    var guide = (st.aiGuide && String(st.aiGuide).trim()) ? String(st.aiGuide) : AI_GUIDE_DEFAULT;

    var cust = c.customer || {}, o = c.order || {};
    var info = ['문의 유형: ' + (c.categoryLabel || ''), '고객: ' + (cust.name || '고객') + (cust.member ? ' (로그인 회원)' : ' (비회원)')];
    if (o && (o.no || o.name)) info.push('선택한 주문: ' + [o.name, o.option, o.no, o.status].filter(Boolean).join(' / '));
    if (c.detail) info.push('세부: ' + c.detail);
    var convo = ms.filter(function (m) { return m.from !== 'system'; }).map(function (m) {
      var who = m.from === 'customer' ? '고객' : m.from === 'staff' ? '직원' : '자동안내';
      return who + ': ' + String(m.text || (m.image ? '(사진)' : '')).slice(0, 800);
    }).join('\n');
    var extra = String(req.hint || '').slice(0, 300);

    var user = '[상담 정보]\n' + info.join('\n') + '\n\n[대화 (오래된 순)]\n' + convo +
      (extra ? '\n\n[직원 요청]\n' + extra : '') + '\n\n위 대화의 마지막 고객 메시지에 대한 직원 답변 초안을 써 줘.';

    var res = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      headers: { 'x-api-key': prop_('ANTHROPIC_API_KEY'), 'anthropic-version': '2023-06-01' },
      payload: JSON.stringify({ model: prop_('AI_MODEL') || AI_MODEL, max_tokens: 700,
        system: guide + '\n\n[매크로 — 더제이수 공식 안내 문구]\n' + macros,
        messages: [{ role: 'user', content: user }] })
    });
    var j = JSON.parse(res.getContentText() || '{}');
    if (res.getResponseCode() !== 200) throw new Error('AI 응답 오류 ' + res.getResponseCode() + ': ' + String((j.error && j.error.message) || '').slice(0, 160));
    var text = (j.content || []).filter(function (b) { return b.type === 'text'; }).map(function (b) { return b.text; }).join('').trim();
    if (!text) throw new Error('AI가 빈 답을 줬어요');
    return { ok: true, text: text, left: aiLeft_(email), limit: aiLimit_() };
  } catch (err) {
    // 실패하면 횟수를 돌려줘요
    lock.waitLock(20000);
    try { setProp_(key, String(Math.max(0, Number(prop_(key) || 1) - 1))); } finally { lock.releaseLock(); }
    throw err;
  }
}


/* ── 6. 운영 알림 (슬랙 JSoo Alert) · 매일 백업 ──
 * 스크립트 속성 SLACK_WEBHOOK = JSoo Alert 웹훅 주소 (공개 코드에 넣지 않아요)
 * 처음 한 번: 편집기에서 installOps 실행(드라이브 권한 승인) → 1시간마다 healthCheck, 매일 새벽 3시 backupDaily
 */
function slack_(text) {
  var u = prop_('SLACK_WEBHOOK');
  if (!u || !text) return;
  UrlFetchApp.fetch(u, { method: 'post', contentType: 'application/json; charset=utf-8', payload: JSON.stringify({ text: text }), muteHttpExceptions: true });
}
function nowKst_() { return Utilities.formatDate(new Date(), 'Asia/Seoul', 'MM/dd HH:mm'); }
// 문제가 생기면 한 번 알리고(6시간마다 다시), 풀리면 복구 알림을 한 번 보내요
function alertState_(key, bad, badMsg, okMsg) {
  var k = 'ALERT_' + key, was = prop_(k);
  if (bad) {
    if (!was || Date.now() - Number(was) > 6 * 3600e3) { slack_(badMsg + '\n🕐 ' + nowKst_()); setProp_(k, String(Date.now())); }
  } else if (was) {
    PropertiesService.getScriptProperties().deleteProperty(k);
    if (okMsg) slack_(okMsg + '\n🕐 ' + nowKst_());
  }
}

function healthCheck() {
  // 1) 카페24 연결
  if (prop_('CAFE24_REFRESH_TOKEN')) {
    var err = '';
    try { api_('/admin/orders/count?start_date=' + ymd_(new Date(Date.now() - 864e5)) + '&end_date=' + ymd_(new Date())); }
    catch (e) { err = String(e.message || e).slice(0, 120); }
    alertState_('CAFE24', !!err,
      '⚠️ *[확인필요] 더제이수 톡 · 카페24 연결 끊김*\n직원 화면 주문 조회와 배송 자동 안내가 멈췄어요.\nClaude에게 "카페24 다시 연결해줘"라고 해 주세요. (' + err + ')',
      '✅ *[복구] 더제이수 톡 · 카페24 연결 정상*');
  }
  // 2) 솔라피 잔액
  if (prop_('SOLAPI_API_KEY')) {
    var min = Number(prop_('SOLAPI_MIN') || 5000), bal = null, serr = '';
    try { var b = solapi_('get', '/cash/v1/balance'); bal = Number(b.balance || 0) + Number(b.point || 0); }
    catch (e) { serr = String(e.message || e).slice(0, 120); }
    alertState_('SOLAPI_API', !!serr, '⚠️ *[확인필요] 솔라피 잔액을 확인하지 못했어요*\n' + serr, '');
    if (bal !== null) alertState_('SOLAPI', bal < min,
      '⚠️ *[확인필요] 솔라피 잔액 부족*\n남은 잔액 ' + Math.round(bal).toLocaleString() + '원 (기준 ' + min.toLocaleString() + '원)\n알림톡·문자가 멈추기 전에 솔라피에서 충전해 주세요.',
      '✅ *[복구] 솔라피 잔액 충전 확인* (' + Math.round(bal).toLocaleString() + '원)');
  }
  // 3) 1분 자동 처리(sweep)가 멈췄는지
  var at = prop_('SWEEP_AT');
  if (at) {
    var last = new Date(at.replace(' ', 'T') + '+09:00').getTime();
    alertState_('SWEEP', Date.now() - last > 30 * 60e3,
      '⚠️ *[확인필요] 더제이수 톡 자동 처리 멈춤*\n자동 종료·배송 자동 안내가 30분 넘게 돌지 않았어요. (마지막 ' + at + ')',
      '✅ *[복구] 더제이수 톡 자동 처리 정상*');
  }
}

// Firestore 문서 전체 목록 (페이지 넘기며)
function listAll_(path) {
  var out = [], token = '';
  do {
    var r = fsAdmin_('get', '/' + path + '?pageSize=300' + (token ? '&pageToken=' + encodeURIComponent(token) : ''));
    (r.documents || []).forEach(function (d) { out.push(doc_(d)); });
    token = r.nextPageToken || '';
  } while (token);
  return out;
}
// 드라이브 '더제이수톡 백업' 폴더 — 고급 서비스 Drive(v3) 사용, drive.file 권한(이 스크립트가 만든 파일만)
function backupFolder_() {
  var id = prop_('BACKUP_FOLDER');
  if (id) return id;
  var f = Drive.Files.create({ name: '더제이수톡 백업', mimeType: 'application/vnd.google-apps.folder' });
  setProp_('BACKUP_FOLDER', f.id);
  return f.id;
}
function saveBackup_(name, data) {
  return Drive.Files.create({ name: name, parents: [backupFolder_()], mimeType: 'application/json' },
    Utilities.newBlob(JSON.stringify(data), 'application/json', name));
}
// 매일: 설정·매크로·직원 전체 + 최근 3일 사이 바뀐 상담(메시지 포함). 처음 한 번은 backupAll 로 전체.
function backupDaily(sinceMs) {
  var since = typeof sinceMs === 'number' ? sinceMs : Date.now() - 3 * 864e5;
  try {
    var convs = listAll_('conversations').filter(function (c) { return new Date(c._updateTime).getTime() >= since; });
    convs.forEach(function (c) { c.messages = listAll_('conversations/' + c.id + '/messages'); });
    var data = { at: new Date().toISOString(), since: new Date(since).toISOString(),
      macros: listAll_('macros'), settings: listAll_('settings'), public: listAll_('public'), staff: listAll_('staff'), conversations: convs };
    var name = (since === 0 ? '전체_' : '') + Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd_HHmm') + '.json';
    saveBackup_(name, data);
    alertState_('BACKUP', false, '', '✅ *[복구] 더제이수 톡 백업 정상*');
    return name + ' · 상담 ' + convs.length + '건';
  } catch (e) {
    alertState_('BACKUP', true, '⚠️ *[확인필요] 더제이수 톡 매일 백업 실패*\n' + String(e.message || e).slice(0, 160), '');
    throw e;
  }
}
function backupAll() { return backupDaily(0); }

function installOps() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (['healthCheck', 'backupDaily'].indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('healthCheck').timeBased().everyHours(1).create();
  ScriptApp.newTrigger('backupDaily').timeBased().atHour(3).everyDays(1).inTimezone('Asia/Seoul').create();
  healthCheck();
  return '1시간마다 점검 + 매일 새벽 3시 백업 시작 · ' + backupAll();
}
function testSlack() { slack_('✅ *[테스트] 더제이수 톡 운영 알림 연결 완료*\n카페24 연결·솔라피 잔액·자동 처리·백업에 문제가 생기면 여기로 알려드릴게요.\n🕐 ' + nowKst_()); return 'sent'; }

// 점검용: 최근 배송중 주문의 우체국 송장 하나로 위치 조회를 시험해요 (편집기에서 실행)
function testTrace() {
  var end = new Date(), start = new Date(Date.now() - 7 * 864e5);
  var j = api_('/admin/orders?start_date=' + ymd_(start) + '&end_date=' + ymd_(end) + '&embed=items&limit=50&order_status=N30,N40');
  var no = '';
  (j.orders || []).some(function (o) { return (o.items || []).some(function (it) { var t = String(it.tracking_no || '').replace(/\D/g, ''); if (/^\d{13}$/.test(t)) { no = t; Logger.log('ORDER ' + o.order_id); return true; } }); });
  if (!no) return '최근 7일 배송중 우체국 송장이 없어요';
  CacheService.getScriptCache().remove('TRACE_' + no);
  var url = 'http://openapi.epost.go.kr/trace/retrieveLongitudinalCombinedService/retrieveLongitudinalCombinedService/getLongitudinalCombinedList?ServiceKey=' + encodeURIComponent(prop_('EPOST_KEY')) + '&rgist=' + no;
  var raw = UrlFetchApp.fetch(url, { muteHttpExceptions: true }).getContentText();
  var tr = null; try { tr = parseTrace_(raw); } catch (e) {}
  Logger.log('RAW ' + raw.slice(0, 1500));
  Logger.log('PARSED ' + JSON.stringify(tr));
  Logger.log('LINE ' + traceLine_(tr));
  return traceLine_(tr) || raw.slice(0, 300);
}
function testSolapiBalance() {
  try { Logger.log(JSON.stringify(solapi_('get', '/cash/v1/balance'))); } catch (e) { Logger.log('ERR ' + e.message); }
}
