/**
 * 더제이수 지연 안내 — 다리 (Google Apps Script 웹 앱, core.gs와 같은 프로젝트)
 *
 * 하는 일
 *  1) CCTV PC 프로그램이 읽은 주문을 보안 저장소(Firestore jsoo-talk)에 저장
 *  2) 직원이 승인한 명단을 5분 뒤 CCTV PC에 넘기고, 결과를 기록 (한 명단은 한 번만 넘김)
 *  3) 영업일 10:45에 주문 읽기 시작, 문제가 있으면 슬랙으로 알림
 *
 * 스크립트 속성 (프로젝트 설정 > 스크립트 속성)
 *  DELAY_KEY      : install이 자동으로 만듦. GitHub Secrets의 DELAY_KEY에 같은 값을 넣기
 *  GITHUB_TOKEN   : jsoo-rpa 저장소 Actions 실행용 토큰
 *  SLACK_WEBHOOK  : 알림 받을 슬랙 채널 웹훅
 *
 * 처음 한 번: install 실행 (권한 승인 + 5분마다 확인 + 기본 설정 저장)
 */
var PROJECT = 'jsoo-talk', REPO = 'Songsuyoun/jsoo-rpa', WORKFLOW = 'delay-notice.yml';
var PAGE = 'https://songsuyoun.github.io/thejsoo.github.io/delay/';
var ROUNDS_URL = 'https://script.google.com/macros/s/AKfycbz1kR_wFxI3Hd3o9KwLvvti9IQcstZjaLzNgSkIJ9l3BA4S7VFGqfaKdr1Z1natPj0wZA/exec?action=rounds';
// 공휴일: 매년 여기에 추가 (더제이수 톡 config.js와 같은 날짜)
var HOLIDAYS = ['2026-12-25', '2027-01-01', '2027-02-08', '2027-02-09', '2027-03-01', '2027-05-03', '2027-05-05', '2027-05-13', '2027-07-19', '2027-08-16', '2027-09-14', '2027-09-15', '2027-09-16', '2027-10-04', '2027-10-11', '2027-12-27'];

function prop_(k) { return PropertiesService.getScriptProperties().getProperty(k); }
function setProp_(k, v) { PropertiesService.getScriptProperties().setProperty(k, v); }
function kst_(f, d) { return Utilities.formatDate(d || new Date(), 'Asia/Seoul', f); }
function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

/* ── Firestore ── */
function fs_(method, path, body) {
  var opt = { method: method, contentType: 'application/json', muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } };
  if (body) opt.payload = JSON.stringify(body);
  var res = UrlFetchApp.fetch('https://firestore.googleapis.com/v1/projects/' + PROJECT + '/databases/(default)/documents' + path, opt), code = res.getResponseCode();
  if (code === 404) return null;
  if (code !== 200) throw new Error('firestore ' + code + ' ' + res.getContentText().slice(0, 200));
  return JSON.parse(res.getContentText() || '{}');
}
function enc_(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Math.floor(v) === v ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(enc_) } };
  if (typeof v === 'object') { var f = {}; Object.keys(v).forEach(function (k) { f[k] = enc_(v[k]); }); return { mapValue: { fields: f } }; }
  return { stringValue: String(v) };
}
function dec_(v) {
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(dec_);
  if ('mapValue' in v) { var o = {}, f = v.mapValue.fields || {}; Object.keys(f).forEach(function (k) { o[k] = dec_(f[k]); }); return o; }
  return v.stringValue !== undefined ? v.stringValue : v.timestampValue || '';
}
function doc_(d) { if (!d || !d.name) return null; var o = dec_({ mapValue: { fields: d.fields || {} } }); o._id = d.name.split('/').pop(); o._t = d.updateTime; return o; }
function get_(path) { return doc_(fs_('get', path)); }
/** 문서 저장. merge면 적은 칸만 바꿈. since가 있으면 그 사이 바뀌지 않았을 때만 */
function put_(path, o, merge, since) {
  var q = merge ? Object.keys(o).map(function (k) { return 'updateMask.fieldPaths=' + k; }) : [];
  if (since) return fs_('post', ':commit', { writes: [{ update: { name: 'projects/' + PROJECT + '/databases/(default)/documents' + path, fields: enc_(o).mapValue.fields }, updateMask: { fieldPaths: Object.keys(o) }, currentDocument: { updateTime: since } }] });
  return fs_('patch', path + (q.length ? '?' + q.join('&') : ''), { fields: enc_(o).mapValue.fields });
}
function find_(coll, field, op, value) {
  var r = fs_('post', ':runQuery', { structuredQuery: { from: [{ collectionId: coll }], where: { fieldFilter: { field: { fieldPath: field }, op: op, value: enc_(value) } } } });
  return (r || []).filter(function (x) { return x.document; }).map(function (x) { return doc_(x.document); });
}

/* ── CCTV PC 프로그램이 부르는 곳 ── */
function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    var q = JSON.parse(e.postData.contents), key = prop_('DELAY_KEY');
    if (!key || key.length < 20 || q.key !== key) return out_({ ok: false, error: 'key' });
    lock.waitLock(25000);
    if (q.action === 'ping') return out_({ ok: true, mode: conf_().mode, today: kst_('yyyy-MM-dd') });
    if (q.action === 'save') return out_(save_(q));
    if (q.action === 'claim') return out_(claim_());
    if (q.action === 'report') return out_(report_(q));
    if (q.action === 'fail') { slack_('🚨 *[지연 안내] ' + String(q.stage || '').slice(0, 40) + ' 실패*\n' + String(q.msg || '').slice(0, 300)); return out_({ ok: true }); }
    return out_({ ok: false, error: 'action' });
  } catch (err) { return out_({ ok: false, error: String(err).slice(0, 300) }); }
  finally { try { lock.releaseLock(); } catch (x) {} }
}
function conf_() {
  var c = get_('/delay/config') || {};
  return Object.assign({}, DelayCore.DEFAULT, { mode: 'off', testPhone: '' }, c);
}
function state_() {
  var o = get_('/delay/orders') || {}, today = kst_('yyyy-MM-dd');
  return { orders: o.orders || [], hist: o.hist || {}, base: o.base || {}, day: o.day || '', plan: (get_('/delay/plan') || {}).dates || {}, sent: find_('delaySent', 'day', 'GREATER_THAN_OR_EQUAL', DelayCore.addDays(today, -100)), today: today, holidays: HOLIDAYS, cfg: conf_() };
}
function save_(q) {
  if (!Array.isArray(q.orders)) throw new Error('orders');
  var today = kst_('yyyy-MM-dd'), old = get_('/delay/orders') || {}, got = {}, schedOk = false;
  try { got = DelayCore.schedule(JSON.parse(UrlFetchApp.fetch(ROUNDS_URL, { muteHttpExceptions: true }).getContentText()).rounds, q.orders); schedOk = true; } catch (e) {}
  // W컨셉처럼 늦어질 때만 안내하는 판매처: 처음 확인한 입고일을 기록해 두고 비교
  var shops = conf_().lateOnlyShops, base = DelayCore.baseline(old.base, q.orders.filter(function (o) { return shops.indexOf(o.shop) >= 0; }), got, today);
  put_('/delay/orders', { orders: q.orders, hist: q.hist || {}, base: base, day: kst_('yyyy-MM-dd'), at: kst_('HH:mm'), bad: q.bad || [], holidays: HOLIDAYS });
  if (q.quiet) return { ok: true };
  var s = state_(), need = {};
  s.plan = DelayCore.overlay(s.plan, got, today);
  if (schedOk) s.sched = got;
  var L = DelayCore.targets(s);
  L.forEach(function (c) { c.items.forEach(function (i) { if (!i.v || i.auto) { var z = need[i.k] = need[i.k] || { t: DelayCore.showName(i.name) + (i.opt ? ' (' + i.opt + ')' : ''), n: 0 }; z.n++; } }); });
  // 길면 안 읽으므로 기다리는 고객이 많은 5개만. 나머지는 화면에서 확인
  var names = Object.keys(need).map(function (k) { return need[k]; }).sort(function (a, b) { return b.n - a.n; }).map(function (z) { return z.t + ' ' + z.n + '명'; });
  slack_('📋 *[지연 안내] 오늘 명단 ' + L.length + '명*' + (s.cfg.mode === 'live' ? '' : ' (연습 중, 문자는 나가지 않아요)') +
    (names.length ? '\n입고일을 넣을 상품 *' + names.length + '개*' + (names.length > 5 ? ' (많이 기다리는 5개)' : '') + '\n• ' + names.slice(0, 5).join('\n• ') : '') +
    (schedOk ? '' : '\n⚠ 입고 예정 현황을 읽지 못했어요. 화면에서 [일정 가져오기]를 눌러 주세요') +
    (q.bad && q.bad.length ? '\n⚠ 읽지 못한 주문 ' + q.bad.length + '건은 셀메이트에서 직접 확인해 주세요' : '') + '\n<' + PAGE + '|지연 안내 화면 열기>');
  return { ok: true, targets: L.length };
}
/** 5분이 지난 승인 명단 하나를 '보내는 중'으로 바꾸고 넘겨줌. 한 번 넘긴 명단은 다시 넘기지 않음 */
function claim_() {
  var c = conf_();
  if (c.mode !== 'live' && c.mode !== 'test') return { ok: true, job: null, mode: c.mode };
  var j = due_()[0];
  if (!j) return { ok: true, job: null, mode: c.mode };
  var today = kst_('yyyy-MM-dd'), done = {};
  find_('delaySent', 'day', 'EQUAL', today).forEach(function (s) { done[s.phone] = 1; });
  var list = j.list.map(function (x, n) { return { n: n, phone: x.phone, text: x.text, name: x.name, ids: Object.keys(x.ids || {}), dup: !!done[x.phone] }; }).filter(function (x) { return !x.dup; });
  put_('/delayJobs/' + j._id, { status: 'sending', sendMode: c.mode, claimedAt: Date.now() }, true, j._t);
  if (c.mode === 'test') {
    if (!/^01\d{8,9}$/.test(c.testPhone)) { put_('/delayJobs/' + j._id, { status: 'failed', note: '시험 번호가 없어요' }, true); return { ok: true, job: null, mode: c.mode }; }
    list = list.slice(0, 3).map(function (x) { return Object.assign(x, { phone: c.testPhone, ids: [] }); });
  }
  return { ok: true, mode: c.mode, job: { id: j._id, list: list } };
}
function due_() { return find_('delayJobs', 'status', 'EQUAL', 'queued').filter(function (j) { return j.sendAfter <= Date.now(); }).sort(function (a, b) { return a.sendAfter - b.sendAfter; }); }
/** results: [{n, r:'ok'|'fail'|'skip'|'unknown', via:'kakao'|'sms'}] */
function report_(q) {
  var j = get_('/delayJobs/' + String(q.id).replace(/[^\w-]/g, ''));
  if (!j || j.status !== 'sending') return { ok: false, error: 'status' };
  var today = kst_('yyyy-MM-dd'), cnt = { ok: 0, fail: 0, skip: 0, unknown: 0, kakao: 0, sms: 0 }, bad = [];
  (q.results || []).forEach(function (r) {
    var x = j.list[r.n], via = r.via === 'kakao' ? 'kakao' : 'sms'; if (!x || ['ok', 'fail', 'skip', 'unknown'].indexOf(r.r) < 0) return;
    cnt[r.r]++; if (r.r === 'ok') cnt[via]++; if (r.r === 'fail' || r.r === 'unknown') bad.push(x.name + ' (' + x.phone.slice(-4) + ')');
    // 결과를 모르는 고객도 '보냄'으로 적어 두 번 가는 일을 막고, 직원이 확인
    if (j.sendMode === 'live' && (r.r === 'ok' || r.r === 'unknown')) put_('/delaySent/' + j._id + '_' + r.n, { day: today, phone: x.phone, name: x.name, kind: x.kind, why: x.why, ids: x.ids, by: j.byName || j.by, r: r.r, via: via });
  });
  put_('/delayJobs/' + j._id, { status: 'done', doneAt: Date.now(), count: cnt, note: String(q.note || '') }, true);
  slack_((bad.length ? '⚠️' : '✅') + ' *[지연 안내' + (j.sendMode === 'test' ? ' 시험' : '') + '] ' + cnt.ok + '명 발송 완료*' + (cnt.ok ? ' (카톡 ' + cnt.kakao + ', 문자 ' + cnt.sms + ')' : '') + (cnt.skip ? '\n그사이 출고·취소되어 뺀 고객 ' + cnt.skip + '명' : '') +
    (bad.length ? '\n받았는지 확인이 필요한 고객 ' + bad.length + '명\n• ' + bad.join('\n• ') : '') + '\n승인: ' + (j.byName || j.by));
  return { ok: true };
}

/* ── 5분마다 ── */
function sweep() {
  var day = kst_('yyyy-MM-dd'), hm = kst_('HH:mm');
  if (!prop_('GITHUB_TOKEN') || !DelayCore.isWork(day, HOLIDAYS) || hm < '10:40' || hm > '18:30') return;
  if (hm >= '10:45' && hm < '15:00' && prop_('COLLECT_DAY') !== day) { setProp_('COLLECT_DAY', day); dispatch_('collect'); return; }
  if (hm >= '11:15' && prop_('LATE_DAY') !== day && (get_('/delay/orders') || {}).day !== day) { setProp_('LATE_DAY', day); slack_('⚠️ *[지연 안내] 오늘 명단이 아직 없어요*\nCCTV PC가 켜져 있고 인터넷이 되는지 확인해 주세요.'); }
  if (hm >= '15:00' && hm < '18:00' && prop_('REMIND_DAY') !== day) { setProp_('REMIND_DAY', day); remind_(day); }
  var mode = conf_().mode;
  if (mode !== 'off') {
    var d = due_();
    if (d.length && prop_('SENT_CALL') !== d[0]._id) { setProp_('SENT_CALL', d[0]._id); dispatch_('send'); }
    else if (d.length && Date.now() - d[0].sendAfter > 25 * 60000 && prop_('STUCK') !== d[0]._id) { setProp_('STUCK', d[0]._id); slack_('⚠️ *[지연 안내] 승인한 문자가 아직 나가지 않았어요*\nCCTV PC를 확인해 주세요. 중복을 막기 위해 다시 승인하지 말아 주세요.'); }
    find_('delayJobs', 'status', 'EQUAL', 'sending').forEach(function (j) {
      if (Date.now() - j.claimedAt < 25 * 60000) return;
      put_('/delayJobs/' + j._id, { status: 'check' }, true);
      slack_('🚨 *[지연 안내] 발송 결과를 확인하지 못했어요*\n솔라피 발송 내역과 셀메이트 메시지 전송 리스트에서 실제로 나갔는지 확인해 주세요. 자동으로 다시 보내지 않아요.');
    });
  }
  if (prop_('PURGE_DAY') !== day) { setProp_('PURGE_DAY', day); purge_(day); }
}
/** 오후 3시: 오늘 승인(연습 포함)이 하나도 없고 보낼 고객이 있으면 알림. 명단이 없는 날은 11:15 경고가 따로 있음 */
function remind_(day) {
  var s = state_();
  if (s.day !== day) return;
  if (find_('delayJobs', 'day', 'EQUAL', day).some(function (j) { return j.status !== 'cancelled' && j.status !== 'failed'; })) return;
  try { s.sched = DelayCore.schedule(JSON.parse(UrlFetchApp.fetch(ROUNDS_URL, { muteHttpExceptions: true }).getContentText()).rounds, s.orders); s.plan = DelayCore.overlay(s.plan, s.sched, day); } catch (e) {}
  var n = DelayCore.targets(s).filter(function (c) { return !c.early && !c.noTel && !c.hold; }).length;
  if (!n) return;
  slack_('⏰ *[지연 안내] 아직 승인하지 않은 고객이 ' + n + '명 있어요*\n' + (s.cfg.mode === 'live' ? '오후 6시 전에 승인하면 오늘 문자가 나가요.' : '연습 중이라 문자는 나가지 않아요. 시간 될 때 [연습 승인]까지 눌러봐 주세요.') + '\n<' + PAGE + '|지연 안내 화면 열기>');
}
/** 개인정보 정리: 승인 명단(문자 내용·연락처) 60일, 보낸 기록 120일 뒤 삭제 */
function purge_(day) {
  [['delayJobs', 60], ['delaySent', 120]].forEach(function (x) { find_(x[0], 'day', 'LESS_THAN', DelayCore.addDays(day, -x[1])).slice(0, 200).forEach(function (d) { fs_('delete', '/' + x[0] + '/' + d._id); }); });
}
function dispatch_(mode) {
  if (!prop_('GITHUB_TOKEN')) return;
  var r = UrlFetchApp.fetch('https://api.github.com/repos/' + REPO + '/actions/workflows/' + WORKFLOW + '/dispatches', { method: 'post', contentType: 'application/json', muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + prop_('GITHUB_TOKEN'), Accept: 'application/vnd.github+json' }, payload: JSON.stringify({ ref: 'main', inputs: { mode: mode } }) });
  if (r.getResponseCode() >= 300) slack_('🚨 *[지연 안내] CCTV PC 실행 요청 실패* (' + r.getResponseCode() + ')\nGitHub 토큰이 만료됐는지 확인해 주세요.');
}
function slack_(t) { var u = prop_('SLACK_WEBHOOK'); if (u) UrlFetchApp.fetch(u, { method: 'post', contentType: 'application/json', payload: JSON.stringify({ text: t }), muteHttpExceptions: true }); }

/** 처음 한 번 실행 */
function install() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'sweep') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('sweep').timeBased().everyMinutes(5).create();
  if (!prop_('DELAY_KEY')) setProp_('DELAY_KEY', (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''));   // 값은 로그에 남기지 않음
  if (!get_('/delay/config')) put_('/delay/config', { mode: 'off', lateOnlyShops: ['W컨셉'], testPhone: '' });
  slack_('✅ *[지연 안내] 연결 완료* (연습 상태, 문자는 나가지 않아요)');
}

/** 깃허브 토큰과 열쇠 확인: 실행하면 GitHub Actions에 '지연 안내' ping이 하나 돌고 끝남 (CCTV PC·셀메이트는 쓰지 않음) */
function testConnection() { dispatch_('ping'); }
