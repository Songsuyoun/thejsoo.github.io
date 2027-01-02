// 카페24 연결: 네이버페이 구매평 가져오기
// 카페24가 네이버페이 구매평을 REVIEW 게시판에 자동으로 넣어 주면, 1시간마다 그 게시판을 읽어서 새 구매평만 자체 리뷰로 옮겨요.
// 필요한 값: CAFE24_MALL_ID, REVIEW_BOARD_NO (vars) / CAFE24_CLIENT_ID, CAFE24_CLIENT_SECRET (secret)

const SCOPES = 'mall.read_community mall.read_product mall.read_order mall.read_customer mall.write_customer mall.read_mileage mall.write_mileage';  // 주문 읽기: 구매 확인, 적립금 쓰기: 리뷰 적립금 지급 (2026-12-29 카페24가 적립금 권한 부여)
const NAVER_WRITER = /네이버\s*페이\s*구매자/;
const NAVER_TAIL = /\s*\(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} 에 등록된 네이버 페이 구매평\)\s*$/;
export const NEW_ID_START = 900000;

async function getSetting(env, k) { return env.DB.prepare('SELECT v FROM settings WHERE k = ?').bind(k).first('v'); }
async function setSetting(env, k, v) { await env.DB.prepare('INSERT INTO settings (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').bind(k, v).run(); }
const api = env => env.CAFE24_API_BASE || `https://${env.CAFE24_MALL_ID}.cafe24api.com/api/v2`; // CAFE24_API_BASE 는 테스트용
const redirectUri = (env, url) => `${url.origin}/cafe24/callback`;

// 1) 관리 화면 '카페24 연결하기' → 카페24 동의 화면 주소를 돌려줌 (비밀번호는 주소에 싣지 않음)
export async function connectUrl(env, url) {
  const state = crypto.randomUUID();
  await setSetting(env, 'oauth_state', state);
  const u = new URL(`${api(env)}/oauth/authorize`);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('client_id', env.CAFE24_CLIENT_ID);
  u.searchParams.set('state', state);
  u.searchParams.set('redirect_uri', redirectUri(env, url));
  u.searchParams.set('scope', SCOPES);
  return u.toString();
}

// 2) 카페24가 돌려보내는 주소
export async function callback(env, url) {
  const state = await getSetting(env, 'oauth_state');
  if (!state || url.searchParams.get('state') !== state) return html('연결 확인 값이 맞지 않아요. 다시 시도해 주세요.', 400);
  await setSetting(env, 'oauth_state', '');
  const code = url.searchParams.get('code');
  if (!code) {
    const esc = t => String(t).replace(/[<>&"']/g, c => '&#' + c.charCodeAt(0) + ';').slice(0, 200);
    const e = esc(url.searchParams.get('error') || ''), d = esc(url.searchParams.get('error_description') || '');
    if (/scope/i.test(e + d)) return html('카페24 앱 권한 설정과 요청한 권한이 달라요. (' + (d || e) + ') Claude에게 이 화면을 보여 주세요.', 400);
    return html(e ? '카페24 연결이 안 됐어요: ' + (d || e) : '카페24에서 연결을 취소했어요.', 400);
  }
  await tokenRequest(env, { grant_type: 'authorization_code', code, redirect_uri: redirectUri(env, url) });
  return html('카페24 연결 완료! 이 창은 닫으셔도 돼요. 네이버페이 구매평은 1시간마다 자동으로 들어와요.');
}

async function tokenRequest(env, body) {
  const r = await fetch(`${api(env)}/oauth/token`, {
    method: 'POST',
    headers: { 'Authorization': 'Basic ' + btoa(`${(env.CAFE24_CLIENT_ID || '').trim()}:${(env.CAFE24_CLIENT_SECRET || '').trim()}`), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body),
  });
  const txt = await r.text();
  let d = {};
  try { d = JSON.parse(txt); } catch (_) { d = { error: txt.slice(0, 200) }; }
  if (!r.ok || !d.access_token) throw new Error('카페24 토큰 발급 실패: ' + (d.error_description || d.error || r.status));
  await setSetting(env, 'cafe24_token', JSON.stringify({
    access_token: d.access_token, expires_at: d.expires_at, refresh_token: d.refresh_token, refresh_token_expires_at: d.refresh_token_expires_at,
  }));
  return d.access_token;
}

// 카페24가 주는 만료 시각은 시간대 표시가 없는 한국 시간이라 +09:00 을 붙여서 읽음
function kstTime(v) { const s = String(v || ''); return Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : s + '+09:00'); }
async function accessToken(env, force) {
  const raw = await getSetting(env, 'cafe24_token');
  if (!raw) throw new Error('카페24가 아직 연결되지 않았어요');
  const t = JSON.parse(raw);
  // 만료 10분 전이면 새로 받기 (리프레시 토큰은 2주짜리라, 1시간마다 돌면 계속 이어짐)
  if (!force && kstTime(t.expires_at) - Date.now() > 10 * 60e3) return t.access_token;
  try {
    return await tokenRequest(env, { grant_type: 'refresh_token', refresh_token: t.refresh_token });
  } catch (e) {
    // 리프레시 토큰은 한 번만 쓸 수 있음: 같은 시각에 다른 작업(네이버 동기화 등)이 먼저 새로 받았으면 그 토큰을 씀
    const again = JSON.parse((await getSetting(env, 'cafe24_token')) || '{}');
    if (again.refresh_token && again.refresh_token !== t.refresh_token && kstTime(again.expires_at) > Date.now()) return again.access_token;
    throw e;
  }
}

export async function c24get(env, path, retried) {
  const tk = await accessToken(env, retried);
  const r = await fetch(`${api(env)}${path}`, { headers: { 'Authorization': 'Bearer ' + tk, 'Content-Type': 'application/json', 'X-Cafe24-Api-Version': env.CAFE24_API_VERSION || '2026-12-01' } });
  if (r.status === 401 && !retried) return c24get(env, path, true);  // 토큰이 만료됐으면 새로 받아서 한 번 더
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`카페24 API 오류 ${r.status}: ${(d.error && d.error.message) || ''}`);
  return d;
}

function stripHtml(s) {
  return String(s || '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n').replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n').trim();
}
function kstText(iso) { // '2026-12-25T03:24:12+09:00' → '2026-12-25 03:24:12'
  const d = new Date(iso);
  return isNaN(d) ? String(iso).slice(0, 19).replace('T', ' ') : new Date(d.getTime() + 9 * 3600e3).toISOString().slice(0, 19).replace('T', ' ');
}

// 3) 1시간마다 실행: 마지막으로 가져온 날부터 게시판 글을 읽어 네이버페이 구매평만 넣기
export async function syncNaver(env) {
  const since = (await getSetting(env, 'naver_sync_since')) || env.NAVER_SYNC_START || kstText(new Date(Date.now() - 3 * 864e5).toISOString()).slice(0, 10);
  const today = kstText(new Date().toISOString()).slice(0, 10);
  let offset = 0, added = 0, skipped = 0, seen = 0;
  const productNames = {};
  for (;;) {
    const d = await c24get(env, `/admin/boards/${env.REVIEW_BOARD_NO}/articles?start_date=${since}&end_date=${today}&limit=100&offset=${offset}`);
    const list = d.articles || [];
    for (const a of list) {
      seen++;
      if (!NAVER_WRITER.test(a.writer || '') && !NAVER_TAIL.test(stripHtml(a.content))) continue;
      if (a.deleted === 'T' || a.reply_depth > 0) continue;
      const exists = await env.DB.prepare('SELECT 1 FROM reviews WHERE cafe24_article_no = ?').bind(a.article_no).first();
      if (exists) { skipped++; continue; }
      const content = stripHtml(a.content).replace(NAVER_TAIL, '').trim();
      const productNo = +a.product_no || null;
      // 스냅리뷰에서 이미 옮겨 온 같은 구매평이면 건너뛰기 (같은 상품 + 같은 내용)
      const dup = await env.DB.prepare('SELECT id FROM reviews WHERE is_naver = 1 AND product_no IS ? AND content = ? LIMIT 1').bind(productNo, content).first();
      if (dup) { await env.DB.prepare('UPDATE reviews SET cafe24_article_no = ? WHERE id = ?').bind(a.article_no, dup.id).run(); skipped++; continue; }
      if (productNo && !(productNo in productNames)) {
        try { const p = await c24get(env, `/admin/products/${productNo}?fields=product_name`); productNames[productNo] = p.product ? p.product.product_name : null; }
        catch (e) { productNames[productNo] = null; }
      }
      const maxId = await env.DB.prepare('SELECT MAX(id) m FROM reviews').first('m');
      const id = Math.max((maxId || 0) + 1, NEW_ID_START);
      const rating = Math.min(Math.max(+a.rating || 5, 1), 5);
      await env.DB.prepare(`INSERT INTO reviews (id, source, is_naver, product_no, product_name, content, rating, created_at, status, reward_status, cafe24_article_no, updated_at)
          VALUES (?, 'naver', 1, ?, ?, ?, ?, ?, 'show', 'none', ?, ?)`)
        .bind(id, productNo, productNames[productNo] || null, content || '(내용 없음)', rating, kstText(a.created_date), a.article_no, kstText(new Date().toISOString())).run();
      added++;
    }
    if (list.length < 100) break;
    offset += 100;
    if (offset >= 5000) break; // 안전장치
  }
  await setSetting(env, 'naver_sync_since', today);
  const result = { at: kstText(new Date().toISOString()), since, seen, added, skipped };
  await setSetting(env, 'naver_sync_last', JSON.stringify(result));
  await env.DB.prepare("DELETE FROM settings WHERE k = 'naver_sync_error'").run(); // 성공하면 예전 오류 기록 지움
  return result;
}

// 상품명 찾기 (새 리뷰에 상품명이 없을 때)
// 팝업용 상품 정보 (이름·목록 사진·분류)
export async function productInfo(env, productNo) {
  try {
    const p = (await c24get(env, `/admin/products/${productNo}?fields=product_name,list_image,small_image,category`)).product || {};
    return { name: p.product_name || '', image: p.list_image || p.small_image || '', categories: (p.category || []).map(c => Number(c.category_no)) };
  } catch (e) { return { name: '', image: '', categories: [] }; }
}

// 상품이 속한 분류 번호들 (리뷰 작성 금지 분류 확인용)
export async function productCategories(env, productNo) {
  try {
    const p = await c24get(env, `/admin/products/${productNo}?fields=category`);
    return ((p.product && p.product.category) || []).map(c => Number(c.category_no));
  } catch (e) { return []; }
}

export async function productName(env, productNo) {
  try {
    if (!env.CAFE24_CLIENT_ID || !productNo) return null;
    const p = await c24get(env, `/admin/products/${productNo}?fields=product_name`);
    return p.product ? p.product.product_name : null;
  } catch (e) { return null; }
}

export async function status(env) {
  const tok = await getSetting(env, 'cafe24_token');
  const last = await getSetting(env, 'naver_sync_last');
  let t = null; try { t = tok && JSON.parse(tok); } catch (e) {}
  return { connected: !!t, refresh_expires: t ? t.refresh_token_expires_at : null, last_sync: last ? JSON.parse(last) : null };
}

function html(msg, status = 200) {
  return new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font-family:sans-serif;padding:40px;text-align:center"><p>${msg}</p></body>`,
    { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}


// ---------- 구매 확인: 이 회원이 최근 6개월 안에 이 상품(또는 묶음 상품)을 샀는지 ----------
// 돌려주는 값: [{ order_id, order_item_code, product_no, option, buyer, ordered_at }] (취소 건 제외)
export async function findPurchases(env, memberId, productNos, days = 180) {
  const want = productNos ? new Set(productNos.map(Number)) : null;  // null = 모든 상품
  const out = [];
  const day = 86400e3;
  const fmtD = t => new Date(t + 9 * 3600e3).toISOString().slice(0, 10);
  for (let w = 0; w < Math.ceil(days / 90); w++) {  // 카페24 주문 조회는 기간이 길면 안 돼서 90일씩 두 번
    const end = Date.now() - w * 90 * day, start = end - (Math.min(90, days - w * 90) - 1) * day;
    let offset = 0;
    for (let page = 0; page < 5; page++) {
      const d = await c24get(env, `/admin/orders?member_id=${encodeURIComponent(memberId)}&start_date=${fmtD(start)}&end_date=${fmtD(end)}&embed=items&limit=100&offset=${offset}`);
      const orders = d.orders || [];
      for (const o of orders) {
        for (const it of (o.items || [])) {
          if (want && !want.has(Number(it.product_no))) continue;
          out.push({ order_id: o.order_id, order_item_code: it.order_item_code, product_no: Number(it.product_no),
            option: it.option_value || '', buyer: o.billing_name || '', ordered_at: o.order_date || '', product_name: it.product_name || '',
            status: it.order_status || '', shipped_at: it.shipped_date || '', delivered_at: it.delivered_date || '' });
        }
      }
      if (orders.length < 100) break;
      offset += 100;
    }
  }
  return out;
}

// 카페24로 보내기 (POST) — 적립금 지급 등
export async function c24post(env, path, body, retried) {
  const tk = await accessToken(env, retried);
  const r = await fetch(`${api(env)}${path}`, { method: 'POST', headers: { 'Authorization': 'Bearer ' + tk, 'Content-Type': 'application/json', 'X-Cafe24-Api-Version': env.CAFE24_API_VERSION || '2026-12-01' }, body: JSON.stringify(body) });
  if (r.status === 401 && !retried) return c24post(env, path, body, true);
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`카페24 API 오류 ${r.status}: ${(d.error && d.error.message) || ''}`);
  return d;
}
