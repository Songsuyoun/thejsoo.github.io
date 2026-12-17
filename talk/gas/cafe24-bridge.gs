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
    var staff = verifyStaff_(req.idToken);
    if (!staff) throw new Error('등록된 직원만 조회할 수 있어요');
    if (!prop_('CAFE24_REFRESH_TOKEN')) throw new Error('카페24가 아직 연결되지 않았어요');
    if (req.action === 'orders') out = { ok: true, orders: findOrders_(req) };
    else if (req.action === 'status') out = { ok: true, connected: true };
    else throw new Error('알 수 없는 요청');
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
  });
}
