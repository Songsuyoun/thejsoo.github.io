// 더제이수 자체 리뷰 서버 (Cloudflare Worker)
// 창고: D1(리뷰 글) = env.DB, R2(사진) = env.PHOTOS
// 비밀값: ADMIN_TOKEN (직원 관리 화면 비밀번호), ALLOWED_ORIGINS (쉼표 구분)

import { runRewards, weeklyReport, orderSample, pointsTest, pointsCheck } from './reward.js';
import { c24post } from './cafe24.js';
import { parseOption } from './options.js';
import { connectUrl, callback, syncNaver, status as cafe24Status, productName, findPurchases, NEW_ID_START, productCategories, productInfo } from './cafe24.js';

const PAGE = 10;
const MAX_PHOTOS = 5;
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

export default {
  async fetch(req, env0, ctx) {
    const url = new URL(req.url);
    const cors = corsHeaders(req, env0);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const env = meter(env0);
    try {
      const res = await cachedRoute(req, env, url, ctx);
      res.headers.set('X-Rows-Read', String(env.__rows.n));  // 이 요청에서 DB를 몇 줄 읽었는지 (점검용)
      for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
      return res;
    } catch (e) {
      const status = e.status || 500;
      console.error('ERR', url.pathname, e && e.stack || e);
      if (ctx && isLimitError(e)) ctx.waitUntil(limitAlert(env0, e));
      if (url.pathname.startsWith('/cafe24/')) return new Response('연결 중 문제가 생겼어요: ' + (e && e.message), { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      return json({ error: e.status ? e.message : '서버 오류' }, status, cors);
    }
  },
  // 1시간마다 자동 실행 (wrangler.toml 의 crons)
  async scheduled(event, env, ctx) {
    if (!env.CAFE24_CLIENT_ID) return;
    // 매일 오전 9시대: 리뷰 적립금 (시험 기간엔 목록만) / 월요일은 주간 리포트도
    const kst = new Date(Date.now() + 9 * 3600e3);
    // 카페24 토큰을 동시에 새로 받다가 꼬이지 않게, 네이버 동기화 → 적립금 순서로 차례대로 실행
    const naver = syncNaver(env).then(r => r && r.added > 0 ? clearCache(env) : null).catch(async e => {
      if (isLimitError(e)) return limitAlert(env, e);
      await env.DB.prepare("INSERT INTO settings (k, v) VALUES ('naver_sync_error', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind(kstNow() + ' ' + e.message).run();
    });
    ctx.waitUntil(naver);
    if (kst.getUTCHours() === 9) {
      const fail = e => isLimitError(e) ? limitAlert(env, e) : null;
      ctx.waitUntil(naver.then(() => runRewards(env)).then(() => clearCache(env)).catch(fail));
      if (kst.getUTCDay() === 1) ctx.waitUntil(weeklyReport(env).catch(fail));
    }
  },
};

// ---------- Cloudflare 무료 한도가 다 찼을 때 대표님 슬랙으로 알림 ----------
// 웹훅 주소는 비밀값 SLACK_WEBHOOK 에만 저장 (코드에 넣지 않음)
// DB가 막혀 있으니 '보냈는지' 기록은 사진 창고(R2)에 남기고, 6시간에 한 번만 보냄
function isLimitError(e) { return /exceeded D1|free tier|daily row (read|write) limit|code: 7500/i.test(String(e && (e.message || e))); }
async function limitAlert(env, e) {
  try {
    if (!env.SLACK_WEBHOOK || !env.PHOTOS) return;
    const mark = await env.PHOTOS.head('_system/limit-alert');
    if (mark && Date.now() - mark.uploaded.getTime() < 6 * 3600e3) return;
    await env.PHOTOS.put('_system/limit-alert', String(Date.now()));
    const kind = /write/i.test(String(e.message)) ? '쓰기' : '읽기';
    const t = new Date(Date.now() + 9 * 3600e3).toISOString().slice(11, 16);
    await fetch(env.SLACK_WEBHOOK, { method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify({
      text: `⚠️ *[확인필요] 리뷰 서버 무료 한도 초과*\nCloudflare 하루 ${kind} 한도를 다 써서 리뷰 화면·리뷰 쓰기가 멈췄어요. 오전 9시에 다시 풀려요. Claude 대화창에서 알려 주세요.\n🕐 ${t}` }) });
  } catch (x) { console.error('ALERT_FAIL', x && x.message); }
}

// ---------- 읽는 양 줄이기 ----------
// DB를 몇 줄 읽었는지 세는 포장 (Cloudflare 무료 한도: 하루 500만 줄)
function meter(env) {
  const box = { n: 0 };
  const add = r => { box.n += (r && r.meta && r.meta.rows_read) || 0; return r; };
  const wrapStmt = st => ({
    bind: (...a) => wrapStmt(st.bind(...a)),
    all: () => st.all().then(add),
    run: () => st.run().then(add),
    raw: o => st.raw(o),
    first: async col => { const r = add(await st.all()); const row = r.results[0]; return row === undefined ? null : col ? row[col] : row; },
    __st: st,
  });
  const DB = {
    prepare: sql => wrapStmt(env.DB.prepare(sql)),
    batch: list => env.DB.batch(list.map(x => x.__st || x)).then(rs => { rs.forEach(add); return rs; }),
    exec: sql => env.DB.exec(sql),
  };
  return Object.assign(Object.create(env), { DB, __rows: box, __raw: env });
}

// 손님 화면에서 자주 여는 결과는 DB에 저장해 두고 다시 씀 (한 번 읽기 = 1줄)
// 리뷰가 새로 들어오거나 바뀌면(POST·DELETE) 저장해 둔 것을 지워서 바로 새로 보이게 함
const CACHE_PUBLIC = new Set(['/api/reviews', '/api/summary', '/api/photos', '/api/queens']);
async function cachedRoute(req, env, url, ctx) {
  const p = url.pathname.replace(/\/+$/, '');
  const isGet = req.method === 'GET';
  const cacheable = isGet && (CACHE_PUBLIC.has(p) || /^\/api\/reviews\/\d+$/.test(p) || (p.startsWith('/api/admin/') && ['/api/admin/reviews', '/api/admin/stats', '/api/admin/groups'].includes(p)));
  if (cacheable) {
    if (p.startsWith('/api/admin/')) await checkAdmin(req, env);
    const sp = new URLSearchParams(url.search); sp.sort();
    const key = p + '?' + sp.toString();
    const hit = await env.DB.prepare('SELECT body FROM api_cache WHERE k = ? AND exp > ?').bind(key, Date.now()).first('body');
    if (hit) return new Response(hit, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'X-Cache': 'HIT' } });
    const res = await route(req, env, url);
    if (res.status === 200) {
      const body = await res.clone().text();
      // 전체 리뷰 요약(4만 개 계산)은 6시간마다, 나머지는 리뷰가 바뀔 때까지 하루 동안 저장
      const total = p === '/api/summary' && !url.searchParams.get('product');
      const ttl = total ? 6 * 3600e3 : 24 * 3600e3;
      const put = env.DB.prepare('INSERT INTO api_cache (k, body, exp, scope) VALUES (?, ?, ?, ?) ON CONFLICT(k) DO UPDATE SET body = excluded.body, exp = excluded.exp, scope = excluded.scope')
        .bind(key, body, Date.now() + ttl, total ? 't' : 'w').run().catch(() => {});
      ctx && ctx.waitUntil ? ctx.waitUntil(put) : await put;
    }
    res.headers.set('X-Cache', 'MISS');
    return res;
  }
  const res = await route(req, env, url);
  if (!isGet && res.status < 400) {
    // 바뀐 리뷰의 상품(과 묶음 상품) 화면만 지우고, 다른 상품 화면은 그대로 둠
    let id = (p.match(/^\/api\/(?:admin\/)?reviews\/(\d+)/) || [])[1];
    if (!id && p === '/api/reviews') id = await res.clone().json().then(d => d && d.id).catch(() => null);
    let prod = null;
    if (id) prod = await env.DB.prepare('SELECT product_no FROM reviews WHERE id = ?').bind(+id).first('product_no');
    await clearCache(env, prod);
  }
  return res;
}
async function clearCache(env, productNo) {
  if (productNo) {
    const list = await groupList(env, +productNo);
    const likes = list.map(() => "k LIKE ? OR k LIKE ?").join(' OR ');
    const args = list.flatMap(n => ['%product=' + n + '&%', '%product=' + n]);
    await env.DB.prepare(`DELETE FROM api_cache WHERE scope = 'w' AND (k NOT LIKE '%product=%' OR ${likes})`).bind(...args).run().catch(() => {});
  } else {
    await env.DB.prepare("DELETE FROM api_cache WHERE scope = 'w'").run().catch(() => {});
  }
}
// 시간 기준으로만 저장하는 값 (예: 전체 리뷰 수). 리뷰가 바뀌어도 지우지 않음
async function cachedValue(env, key, ttlMs, fn) {
  const hit = await env.DB.prepare('SELECT body FROM api_cache WHERE k = ? AND exp > ?').bind(key, Date.now()).first('body');
  if (hit != null) return JSON.parse(hit);
  const v = await fn();
  await env.DB.prepare("INSERT INTO api_cache (k, body, exp, scope) VALUES (?, ?, ?, 't') ON CONFLICT(k) DO UPDATE SET body = excluded.body, exp = excluded.exp").bind(key, JSON.stringify(v), Date.now() + ttlMs).run().catch(() => {});
  return v;
}

async function route(req, env, url) {
  const p = url.pathname.replace(/\/+$/, '');
  const m = req.method;
  if (m === 'GET' && p.startsWith('/img/')) return serveImage(env, p.slice(5), req);
  if (m === 'GET' && p === '/api/reviews') return listReviews(env, url.searchParams, false);
  if (m === 'GET' && p === '/api/summary') return summary(env, url.searchParams);
  if (m === 'GET' && p === '/api/photos') return photoWall(env, url.searchParams);
  if (m === 'GET' && p === '/api/queens') return queens(env, url.searchParams);
  if (m === 'POST' && p === '/api/reviews') return createReview(req, env);
  if (m === 'GET' && p === '/api/review-check') return reviewCheck(env, url.searchParams);
  const oneR = p.match(/^\/api\/reviews\/(\d+)$/);
  if (m === 'GET' && oneR) return getOne(env, +oneR[1]);
  const like = p.match(/^\/api\/reviews\/(\d+)\/like$/);
  if (m === 'POST' && like) return likeReview(env, +like[1]);
  if (m === 'GET' && p === '/api/my-reviews') return myReviews(env, url.searchParams);
  const mine = p.match(/^\/api\/reviews\/(\d+)\/(edit|delete)$/);
  if (m === 'POST' && mine) return mine[2] === 'edit' ? editMyReview(req, env, +mine[1]) : deleteMyReview(req, env, +mine[1]);
  if (m === 'GET' && p === '/api/review-pending') return reviewPending(env, url.searchParams);
  if (m === 'GET' && p === '/cafe24/callback') return callback(env, url);
  // 직원 로그인 (대표 비밀번호 또는 대표가 등록한 직원 이름·비밀번호)
  if (m === 'POST' && p === '/api/login') return login(req, env);
  if (m === 'POST' && p === '/api/logout') return logout(req, env);
  if (p.startsWith('/api/admin/')) {
    const me = await checkAdmin(req, env);
    // 대표만: 실제 적립금 시험 지급, 카페24 연결, 직원 계정 관리
    const ownerOnly = ['/api/admin/queen-pay', '/api/admin/points-test', '/api/admin/points-check', '/api/admin/cafe24/connect', '/api/admin/cafe24/order-sample'].includes(p) || p.startsWith('/api/admin/staff');
    if (ownerOnly && me.role !== 'owner') throw err(403, '대표님 계정에서만 할 수 있어요');
    if (m === 'GET' && p === '/api/admin/me') return json(me);
    // 리뷰퀸: 후보 목록 / 적립금 지급 (지급은 대표만)
    if (m === 'GET' && p === '/api/admin/queen-candidates') return queenCandidates(env, url.searchParams.get('month'));
    if (m === 'POST' && p === '/api/admin/queen-pay') return queenPay(req, env);
    if (m === 'GET' && p === '/api/admin/staff') return listStaff(env);
    if (m === 'POST' && p === '/api/admin/staff') return saveStaff(req, env);
    const sd = p.match(/^\/api\/admin\/staff\/(.+)$/);
    if (sd && m === 'DELETE') return deleteStaff(env, decodeURIComponent(sd[1]));
    if (m === 'GET' && p === '/api/admin/reviews') return listReviews(env, url.searchParams, true);
    if (m === 'GET' && p === '/api/admin/stats') return adminStats(env);
    // 직원·대표 시험용: 적립금 판단 미리보기 (실제 지급 안 함), 주간 리포트 미리보기
    if (m === 'POST' && p === '/api/admin/reward-preview') return json(await runRewards(env, { dry: true, notify: url.searchParams.get('slack') === '1' }));
    if (m === 'GET' && p === '/api/admin/points-check') return json(await pointsCheck(env, url.searchParams.get('member_id')));
    if (m === 'POST' && p === '/api/admin/points-test') { const b = await req.json(); return json(await pointsTest(env, b.member_id, b.amount)); }
    if (m === 'GET' && p === '/api/admin/cafe24/order-sample') return json(await orderSample(env));
    if (m === 'POST' && p === '/api/admin/weekly-report') return json(await weeklyReport(env, { notify: url.searchParams.get('slack') === '1' }));
    if (m === 'GET' && p === '/api/admin/cafe24') return json(await cafe24Status(env));
    if (m === 'POST' && p === '/api/admin/cafe24/connect') return json({ url: await connectUrl(env, url) });
    if (m === 'POST' && p === '/api/admin/sync-naver') return json(await syncNaver(env));
    if (m === 'GET' && p === '/api/admin/groups') return listGroups(env, url.searchParams);
    if (m === 'POST' && p === '/api/admin/groups') return saveGroup(req, env);
    const ug = p.match(/^\/api\/admin\/groups\/(\d+)$/);
    if (ug && m === 'DELETE') return ungroup(env, +ug[1], whoOf(env));
    if (m === 'GET' && p === '/api/admin/products') return findProducts(env, url.searchParams.get('q') || '');
    const one = p.match(/^\/api\/admin\/reviews\/(\d+)$/);
    if (one && m === 'POST') return adminUpdate(req, env, +one[1]);
    if (one && m === 'DELETE') return adminDelete(req, env, +one[1]);
  }
  if (m === 'GET' && p === '') return json({ ok: true, name: 'jsoo-review' });
  throw err(404, '없는 주소예요');
}

// ---------- 공개 API ----------
async function listReviews(env, q, admin) {
  const where = [];
  const args = [];
  if (!admin) where.push("r.status = 'show'");
  else if (q.get('status')) { where.push('r.status = ?'); args.push(q.get('status')); }
  const plist = q.get('product') ? await groupList(env, +q.get('product')) : null;
  if (plist) where.push(IN_LIST('r.product_no', plist));
  if (q.get('photo') === '1') where.push('r.photo_count > 0');
  for (const k of ['age', 'height', 'weight']) if (q.get(k)) { where.push(`r.${k} = ?`); args.push(q.get(k)); }
  // 상품 화면 '컬러'·'사이즈' 선택 상자
  if (q.get('color')) { where.push('r.opt_color = ?'); args.push(q.get('color')); }
  if (q.get('size')) { where.push('r.opt_size = ?'); args.push(q.get('size')); }
  if (q.get('rating')) { where.push('r.rating = ?'); args.push(+q.get('rating')); }
  if (admin) {
    if (q.get('reward')) { where.push('r.reward_status = ?'); args.push(q.get('reward')); }
    if (q.get('from')) { where.push('r.created_at >= ?'); args.push(q.get('from')); }
    if (q.get('to')) { where.push('r.created_at < ?'); args.push(q.get('to')); }
    if (q.get('q')) { where.push('(r.content LIKE ? OR r.product_name LIKE ? OR r.name LIKE ? OR r.member_id = ? OR CAST(r.id AS TEXT) = ? OR CAST(r.product_no AS TEXT) = ?)'); const s = `%${q.get('q')}%`; args.push(s, s, s, q.get('q'), q.get('q'), q.get('q')); }
    if (q.get('queen') === '1') where.push('r.queen_month IS NOT NULL');
  }
  const order = {
    recent: (admin ? '' : 'r.sink, ') + 'r.created_at DESC',
    // 스냅리뷰 추천순과 같은 공식 (2026-12-29 스냅 상품 60개·2,400건 순서로 확인, 100% 일치):
    // 별점 높은 순 → 추천수 많은 순 → 영상 있는 순 → 사진 많은 순 → 최신순 → (같은 시각이면) 리뷰 번호 큰 순.  idx_rv_best 와 같은 순서
    best: 'r.sink, r.rating DESC, r.likes DESC, r.video_count DESC, (r.photo_count - r.video_count) DESC, r.created_at DESC, r.id DESC',
    rating: 'r.sink, r.rating DESC, r.created_at DESC',
    low: 'r.rating ASC, r.created_at DESC',
  }[q.get('sort') || (admin ? 'recent' : 'best')] || 'r.created_at DESC';
  // 상품 화면 추천순: 직원이 '맨 위에 고정'한 리뷰를 고정 순서대로 먼저 보여 줌 (스냅리뷰 고정 리뷰와 같은 방식)
  const sortKey = q.get('sort') || (admin ? 'recent' : 'best');
  // 묶음 상품이면 지금 보고 있는 상품의 고정 리뷰가 먼저
  // 상품 화면 추천순: 고정 리뷰를 고정 순서대로 먼저 (스냅리뷰처럼 묶음 상품 고정 리뷰를 순서대로 섞어서)
  const ordered = plist && sortKey === 'best' ? '(r.pin IS NULL), r.pin, ' + order : order;
  const limit = Math.min(+q.get('limit') || PAGE, admin ? 200 : 50);
  const offset = Math.max(+q.get('offset') || 0, 0);
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const from = plist ? 'reviews r INDEXED BY idx_rv_product' : 'reviews r';
  let total, rows;
  if (!admin && !plist) {
    // 전체 리뷰 게시판: 4만 개를 세지 않고 한 개 더 가져와서 '더보기'가 필요한지만 봄
    rows = (await env.DB.prepare(`SELECT r.* FROM ${from} ${w} ORDER BY ${ordered} LIMIT ? OFFSET ?`).bind(...args, limit + 1, offset).all()).results;
    total = offset + rows.length;
    rows = rows.slice(0, limit);
  } else {
    total = await env.DB.prepare(`SELECT COUNT(*) n FROM ${from} ${w}`).bind(...args).first('n');
    rows = (await env.DB.prepare(`SELECT r.* FROM ${from} ${w} ORDER BY ${ordered} LIMIT ? OFFSET ?`).bind(...args, limit, offset).all()).results;
  }
  const photos = await photosFor(env, rows.map(r => r.id));
  return json({ total, offset, limit, items: rows.map(r => shape(r, photos[r.id] || [], admin)) });
}

// 묶음 상품 번호 목록을 먼저 구해서 'product_no IN (1,2,3)' 으로 찾음 → 상품 목차(idx_rv_product)를 확실히 씀
async function groupList(env, productNo) {
  const rows = (await env.DB.prepare('SELECT g2.product_no p FROM product_groups g1 JOIN product_groups g2 ON g2.group_id = g1.group_id WHERE g1.product_no = ?').bind(productNo).all()).results;
  const set = new Set([productNo, ...rows.map(x => x.p)]);
  return [...set].map(Number).filter(n => Number.isFinite(n));
}
const IN_LIST = (col, list) => `${col} IN (${list.map(n => Math.trunc(n)).join(',')})`;

// 상품 묶음: 묶인 상품끼리 리뷰를 함께 보여줌 (리뷰는 원래 상품에 그대로)
const IN_GROUP = col => `${col} IN (SELECT ? UNION SELECT g2.product_no FROM product_groups g1 JOIN product_groups g2 ON g2.group_id = g1.group_id WHERE g1.product_no = ?)`;

async function summary(env, q) {
  const prod = q.get('product');
  const plist = prod ? await groupList(env, +prod) : null;
  const w = plist ? "WHERE status = 'show' AND " + IN_LIST('product_no', plist) : "WHERE status = 'show'";
  const a = [];
  const s = await env.DB.prepare(`SELECT COUNT(*) n, ROUND(AVG(rating),1) avg, SUM(photo_count > 0) photo_n,
      SUM(rating >= 4) good, SUM(rating=5) r5, SUM(rating=4) r4, SUM(rating=3) r3, SUM(rating<=2) r12,
      SUM(size_eval='small') s_small, SUM(size_eval='fit') s_fit, SUM(size_eval='large') s_large,
      SUM(color_eval IS NOT NULL) c_n, SUM(color_eval='same') c_same
      FROM reviews ${w}`).bind(...a).first();
  const sizeN = (s.s_small || 0) + (s.s_fit || 0) + (s.s_large || 0);
  const pct = (x, n) => (n ? Math.round((x || 0) * 100 / n) : null);
  // 상품 화면: 리뷰에 실제로 있는 컬러·사이즈와 리뷰 수 (선택 상자 목록)
  let options = null;
  if (plist) {
    const o = (await env.DB.prepare(`SELECT opt_color c, opt_size s, COUNT(*) n FROM reviews INDEXED BY idx_rv_product ${w} AND (opt_color IS NOT NULL OR opt_size IS NOT NULL) GROUP BY opt_color, opt_size`).bind(...a).all()).results;
    const add = (m, k, n) => { if (k) m.set(k, (m.get(k) || 0) + n); };
    const cm = new Map(), sm = new Map();
    for (const x of o) { add(cm, x.c, x.n); add(sm, x.s, x.n); }
    const SIZE_ORDER = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '2XL', '3XL', 'Free'];
    const so = v => { const i = SIZE_ORDER.indexOf(v); return i >= 0 ? i : 100 + (+v || 0); };
    options = {
      colors: [...cm].sort((x, y) => y[1] - x[1]).map(([v, n]) => ({ v, n })),
      sizes: [...sm].sort((x, y) => so(x[0]) - so(y[0])).map(([v, n]) => ({ v, n })),
    };
  }
  const recent = await env.DB.prepare(`SELECT p.r2_key, p.kind, p.review_id FROM ${plist ? 'reviews r INDEXED BY idx_rv_product' : 'reviews r'} JOIN photos p ON p.review_id = r.id
      ${plist ? "WHERE r.status = 'show' AND " + IN_LIST('r.product_no', plist) : "WHERE r.status = 'show'"} AND r.photo_count > 0 AND p.seq = 1 ORDER BY r.sink, r.created_at DESC LIMIT 6`).bind(...a).all();
  return json({
    count: s.n, avg: s.avg || 0, photo_count: s.photo_n || 0,
    satisfied_pct: pct(s.good, s.n),
    size: sizeN ? { small: pct(s.s_small, sizeN), fit: pct(s.s_fit, sizeN), large: pct(s.s_large, sizeN), n: sizeN } : null,
    color_same_pct: s.c_n ? pct(s.c_same, s.c_n) : null,
    ratings: { 5: pct(s.r5, s.n), 4: pct(s.r4, s.n), 3: pct(s.r3, s.n), '1-2': pct(s.r12, s.n) },
    recent_photos: recent.results.map(x => ({ url: imgUrl(x.r2_key), kind: x.kind, review_id: x.review_id })),
    options,
  });
}

async function photoWall(env, q) {
  const prod = q.get('product');
  const limit = Math.min(+q.get('limit') || 24, 60);
  const offset = Math.max(+q.get('offset') || 0, 0);
  const plist = prod ? await groupList(env, +prod) : null;
  const w = (plist ? "r.status = 'show' AND " + IN_LIST('r.product_no', plist) : "r.status = 'show'") + ' AND r.photo_count > 0';
  const rows = (await env.DB.prepare(`SELECT p.r2_key, p.kind, p.review_id, p.seq FROM ${plist ? 'reviews r INDEXED BY idx_rv_product' : 'reviews r'} JOIN photos p ON p.review_id = r.id
      WHERE ${w} ORDER BY r.sink, r.created_at DESC, p.seq LIMIT ? OFFSET ?`).bind(limit, offset).all()).results;
  return json({ items: rows.map(x => ({ url: imgUrl(x.r2_key), kind: x.kind, review_id: x.review_id, seq: x.seq })) });
}

async function queens(env, q) {
  let month = q.get('month');
  if (!month) month = await env.DB.prepare('SELECT queen_month m FROM reviews WHERE queen_month IS NOT NULL ORDER BY queen_month DESC LIMIT 1').first('m');
  if (!month) return json({ month: null, items: [] });
  const rows = (await env.DB.prepare("SELECT * FROM reviews WHERE queen_month = ? AND status = 'show' ORDER BY created_at DESC LIMIT 3").bind(month).all()).results;
  const photos = await photosFor(env, rows.map(r => r.id));
  return json({ month, items: rows.map(r => shape(r, photos[r.id] || [], false)) });
}

async function getOne(env, id) {
  const r = await env.DB.prepare("SELECT * FROM reviews WHERE id = ? AND status = 'show'").bind(id).first();
  if (!r) throw err(404, '리뷰가 없어요');
  const ph = await photosFor(env, [id]);
  return json(shape(r, ph[id] || [], false));
}

// ---- 로그인한 회원 확인 ----
// 고객 화면이 카페24 Front SDK(getEncryptedMemberId)로 받은 암호 토큰(JWT, HS512)을 보내면
// 앱의 Service Key 로 서명을 확인해서 진짜 회원 아이디를 꺼냄. 아이디만 보내는 건 믿지 않음.
const TOKEN_MAX_AGE = 6 * 3600;  // 토큰 발급 후 6시간까지 인정
function b64urlBytes(s) { s = String(s).replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return Uint8Array.from(atob(s), c => c.charCodeAt(0)); }
async function memberFrom(env, token) {
  token = String(token || '').trim();
  if (!token || !env.CAFE24_SERVICE_KEY) return '';
  const parts = token.split('.');
  if (parts.length !== 3) return '';
  try {
    const header = JSON.parse(new TextDecoder().decode(b64urlBytes(parts[0])));
    if (header.alg !== 'HS512') return '';
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.CAFE24_SERVICE_KEY), { name: 'HMAC', hash: 'SHA-512' }, false, ['verify']);
    const ok = await crypto.subtle.verify('HMAC', key, b64urlBytes(parts[2]), new TextEncoder().encode(parts[0] + '.' + parts[1]));
    if (!ok) return '';
    const p = JSON.parse(new TextDecoder().decode(b64urlBytes(parts[1])));
    if (env.CAFE24_MALL_ID && p.mall_id !== env.CAFE24_MALL_ID) return '';
    const now = Math.floor(Date.now() / 1000);
    if (!p.iat || p.iat > now + 300 || now - p.iat > TOKEN_MAX_AGE) return '';
    return String(p.member_id || '').trim();
  } catch (e) { return ''; }
}

// ---- 고객이 자기 리뷰 고치기·지우기 (스냅리뷰처럼 적립금 지급 전까지만) ----
const EDITABLE = "reward_status IN ('none','pending')";
async function myReviews(env, q) {
  const memberId = await memberFrom(env, q.get('token'));
  if (!memberId) return json({ items: [] });
  const rows = (await env.DB.prepare(`SELECT id, (${EDITABLE}) editable FROM reviews WHERE member_id = ? AND status IN ('show','pending') ORDER BY id DESC LIMIT 500`).bind(memberId).all()).results;
  return json({ items: rows.map(r => ({ id: r.id, editable: !!r.editable })) });
}
async function ownReview(env, id, memberId) {
  if (!memberId) throw err(401, '로그인 후 이용할 수 있어요');
  const r = await env.DB.prepare("SELECT * FROM reviews WHERE id = ? AND member_id = ? AND status IN ('show','pending')").bind(id, memberId).first();
  if (!r) throw err(404, '리뷰를 찾을 수 없어요');
  if (!['none', 'pending'].includes(r.reward_status)) throw err(403, '적립금이 지급된 리뷰는 고치거나 지울 수 없어요');
  return r;
}
async function editMyReview(req, env, id) {
  const f = await req.formData();
  const memberId = await memberFrom(env, f.get('token'));
  const r = await ownReview(env, id, memberId);
  const content = String(f.get('content') || '').trim();
  if (validLength(content) <= 10) throw err(400, '리뷰는 띄어쓰기를 빼고 11자 이상 써 주세요');
  if (content.length > 1000) throw err(400, '리뷰는 1,000자까지 쓸 수 있어요');
  const rating = Math.min(Math.max(+f.get('rating') || r.rating, 1), 5);
  await env.DB.batch([
    env.DB.prepare('UPDATE reviews SET content = ?, rating = ?, updated_at = ? WHERE id = ?').bind(content, rating, kstNow(), id),
    env.DB.prepare('INSERT INTO admin_log (at, who, review_id, action, detail) VALUES (?, ?, ?, ?, ?)').bind(kstNow(), '고객', id, 'customer_edit', '고객이 리뷰 수정'),
  ]);
  return json({ ok: true, content, rating });
}
async function deleteMyReview(req, env, id) {
  const f = await req.formData();
  const memberId = await memberFrom(env, f.get('token'));
  await ownReview(env, id, memberId);
  await env.DB.batch([
    env.DB.prepare("UPDATE reviews SET status = 'deleted', reward_status = 'skip', updated_at = ? WHERE id = ?").bind(kstNow(), id),
    env.DB.prepare('INSERT INTO admin_log (at, who, review_id, action, detail) VALUES (?, ?, ?, ?, ?)').bind(kstNow(), '고객', id, 'customer_delete', '고객이 리뷰 삭제'),
  ]);
  return json({ ok: true });
}

// ---- 리뷰 작성 유도 팝업: 지금 리뷰를 쓸 수 있는 주문 상품 (배송중~배송완료 후 30일) ----
async function reviewPending(env, q) {
  const memberId = await memberFrom(env, q.get('token'));
  if (!memberId || !env.CAFE24_CLIENT_ID) return json({ items: [] });
  const buys = (await findPurchases(env, memberId, null, 60)).filter(canWriteNow);
  const used = new Set((await env.DB.prepare("SELECT order_id FROM reviews WHERE member_id = ? AND order_id != ''").bind(memberId).all()).results.map(x => x.order_id));
  const out = [], seen = new Set();
  for (const b of buys.sort((a, c) => String(c.ordered_at).localeCompare(String(a.ordered_at)))) {
    if (used.has(b.order_item_code) || seen.has(b.product_no)) continue;
    seen.add(b.product_no);
    const info = await productInfo(env, b.product_no);
    if (info.categories.some(c => BLOCK_CATEGORIES.includes(c))) continue;
    out.push({ product_no: b.product_no, name: info.name || b.product_name || '', image: info.image || '', option: b.option });
    if (out.length >= 3) break;
  }
  return json({ items: out });
}

async function likeReview(env, id) {
  await env.DB.prepare("UPDATE reviews SET likes = likes + 1 WHERE id = ? AND status = 'show'").bind(id).run();
  const n = await env.DB.prepare('SELECT likes FROM reviews WHERE id = ?').bind(id).first('likes');
  return json({ likes: n || 0 });
}

// 새 리뷰 작성 — 구매 확인 연결 전까지는 'pending'(직원 확인 후 노출)으로 저장
async function createReview(req, env) {
  const f = await req.formData();
  const content = String(f.get('content') || '').trim();
  const rating = Math.min(Math.max(+f.get('rating') || 0, 1), 5);
  const product_no = +f.get('product_no') || null;
  const member_id = await memberFrom(env, f.get('token'));
  if (validLength(content) <= 10) throw err(400, '리뷰는 띄어쓰기를 빼고 11자 이상 써 주세요');
  if (content.length > 1000) throw err(400, '리뷰는 1,000자까지 쓸 수 있어요');
  if (!product_no) throw err(400, '상품 정보가 없어요');
  if (!member_id) throw err(401, '로그인 후 작성할 수 있어요');
  const pick = (k, allowed) => { const v = String(f.get(k) || ''); return allowed.includes(v) ? v : null; };
  const files = f.getAll('photos').filter(x => x && typeof x === 'object' && x.size > 0).slice(0, MAX_PHOTOS);
  for (const file of files) {
    if (file.size > MAX_PHOTO_BYTES) throw err(400, '사진 한 장은 10MB까지 올릴 수 있어요');
    if (!/^image\/(jpeg|png|webp|heic|heif)$|^video\/mp4$/.test(file.type)) throw err(400, '사진(jpg·png) 또는 mp4만 올릴 수 있어요');
  }
  const v = await verifyPurchase(env, member_id, product_no);
  if (!v.ok) throw err(403, REASON_MSG[v.reason] || REASON_MSG.not_bought);
  const autoShow = (await env.DB.prepare("SELECT v FROM settings WHERE k = 'auto_show_verified'").first('v')) === '1';
  const verified = autoShow;  // 구매 확인된 리뷰를 바로 보이게 할지 (설정: auto_show_verified)
  const orderKey = v.item.order_item_code || (v.item.order_id + ':' + v.item.product_no);
  const buyer = v.item.buyer || String(f.get('name') || '');
  const pname = String(f.get('product_name') || '').slice(0, 200) || (await productName(env, product_no)) || '';
  const maxId = await env.DB.prepare('SELECT MAX(id) m FROM reviews').first('m');
  const id = Math.max((maxId || 0) + 1, NEW_ID_START);
  const now = kstNow();
  const optText = String(v.item.option || f.get('option_text') || '').slice(0, 200);
  const opt = parseOption(optText);
  await env.DB.prepare(`INSERT INTO reviews (id, source, member_id, name, product_no, product_name, option_text, opt_color, opt_size, order_id, content, rating, created_at,
      age, weight, height, size_eval, color_eval, status, photo_count, video_count, reward_status, updated_at)
      VALUES (?, 'new', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`).bind(
    id, member_id, buyer.slice(0, 30), product_no, pname,
    optText, opt.color, opt.size, String(orderKey).slice(0, 60), content, rating, now,
    pick('age', AGES), pick('weight', WEIGHTS), pick('height', HEIGHTS), pick('size_eval', ['small', 'fit', 'large']),
    pick('color_eval', ['dark', 'same', 'light']), verified ? 'show' : 'pending', files.length, files.filter(f => /mp4$/i.test(f.name || '') || /^video\//.test(f.type || '')).length, now).run();
  let seq = 0;
  for (const file of files) {
    seq++;
    const ext = file.type === 'video/mp4' ? 'mp4' : file.type === 'image/png' ? 'png' : 'jpg';
    const key = `new/${now.slice(0, 7)}/${id}_${seq}.${ext}`;
    await env.PHOTOS.put(key, file.stream(), { httpMetadata: { contentType: file.type } });
    await env.DB.prepare('INSERT INTO photos (review_id, seq, r2_key, kind) VALUES (?, ?, ?, ?)').bind(id, seq, key, ext === 'mp4' ? 'video' : 'img').run();
  }
  return json({ ok: true, id, status: verified ? 'show' : 'pending' }, 201);
}

// 구매 확인: 이 회원이 이 상품(묶음 상품 포함)을 샀고, 그 주문으로 아직 리뷰를 안 썼는지
async function groupProducts(env, productNo) {
  const r = await env.DB.prepare('SELECT g2.product_no p FROM product_groups g1 JOIN product_groups g2 ON g2.group_id = g1.group_id WHERE g1.product_no = ?').bind(productNo).all();
  const set = new Set([productNo, ...r.results.map(x => x.p)]);
  return [...set];
}
// ---- 리뷰 작성 조건 (스냅리뷰 설정과 똑같이) ----
// 구매회원만 / 배송중부터 작성 가능 / 배송완료 후 30일까지 / 주문 옵션(주문상품) 하나에 리뷰 하나
// 특정 회원은 구매 없이도 작성 가능 (명단은 DB settings 'review_allow_members' 에만 저장, 코드에 넣지 않음) / 벨트·귀걸이·목걸이·홈웨어·기타 분류 상품은 작성 불가
const WRITE_DAYS_AFTER_DELIVERY = 30;
const BLOCK_CATEGORIES = [165, 166, 167, 168, 169];  // BELT, EARRING, NECKLACE, HOMEWEAR, ETC.
async function allowMembers(env) {
  const v = await env.DB.prepare("SELECT v FROM settings WHERE k = 'review_allow_members'").first('v');
  return new Set(String(v || '').split(/[\s,]+/).filter(Boolean));
}
function kstDate(s) { const t = Date.parse(String(s).replace(' ', 'T').replace(/(\d\d:\d\d:\d\d)$/, '$1+09:00')); return isNaN(t) ? null : t; }
function canWriteNow(b) {
  if (b.status === 'N30') return true;                         // 배송중
  if (b.status !== 'N40' && b.status !== 'N50') return false;   // 배송완료·구매확정만 (취소·반품·교환 중 제외)
  const base = kstDate(b.delivered_at) || kstDate(b.shipped_at);
  if (!base) return true;
  return Date.now() <= base + (WRITE_DAYS_AFTER_DELIVERY + 1) * 86400e3;
}
async function verifyPurchase(env, memberId, productNo) {
  const cats = await productCategories(env, productNo);
  if (cats.some(c => BLOCK_CATEGORIES.includes(c))) return { ok: false, reason: 'blocked' };
  const used = new Set((await env.DB.prepare("SELECT order_id FROM reviews WHERE member_id = ? AND order_id != ''").bind(memberId).all()).results.map(x => x.order_id));
  const prods = await groupProducts(env, productNo);
  const buys = await findPurchases(env, memberId, prods);
  const ok = buys.filter(canWriteNow);
  const left = ok.filter(b => !used.has(b.order_item_code) && !used.has(b.order_id + ':' + b.product_no));
  if (left.length) {
    left.sort((a, b) => (b.product_no === productNo) - (a.product_no === productNo) || String(b.ordered_at).localeCompare(String(a.ordered_at)));
    return { ok: true, item: left[0] };
  }
  // 특정 회원: 구매 없이 상품당 리뷰 하나
  if ((await allowMembers(env)).has(memberId)) {
    const key = 'free:' + productNo;
    if (used.has(key)) return { ok: false, reason: 'already' };
    return { ok: true, item: { order_item_code: key, order_id: '', product_no: productNo, option: '', buyer: '' } };
  }
  if (ok.length) return { ok: false, reason: 'already' };
  if (buys.some(b => /^N[345]0$/.test(b.status) && !canWriteNow(b))) return { ok: false, reason: 'expired' };
  if (buys.some(b => /^N[12]0$|^N2\d$/.test(b.status) || b.status === 'N00')) return { ok: false, reason: 'not_shipped' };
  return { ok: false, reason: 'not_bought' };
}
// 글자 수: 띄어쓰기·자음/모음만 쓴 글자·같은 글자 반복은 빼고 셈 (스냅리뷰 '유효 글자' 기준)
function validLength(t) {
  return String(t).replace(/\s+/g, '').replace(/[\u3131-\u318E]/g, '').replace(/(.)\1+/g, '$1').length;
}
const REASON_MSG = {
  already: '이 주문으로는 이미 리뷰를 쓰셨어요',
  blocked: '이 상품은 리뷰를 쓸 수 없는 상품이에요',
  expired: '리뷰는 배송완료 후 30일까지 쓸 수 있어요',
  not_shipped: '상품이 발송된 후부터 리뷰를 쓸 수 있어요',
  not_bought: '이 상품을 구매하신 내역이 없어요',
};
async function reviewCheck(env, q) {
  const memberId = await memberFrom(env, q.get('token'));
  const productNo = +q.get('product') || 0;
  if (!memberId) throw err(401, '로그인 후 작성할 수 있어요');
  if (!productNo) throw err(400, '상품 정보가 없어요');
  const v = await verifyPurchase(env, memberId, productNo);
  return json({ can: v.ok, reason: v.reason || null, option: v.ok ? v.item.option : null });
}

// ---------- 직원용 ----------
// 로그인하면 받은 입장권(token)으로 누구인지 확인. 대표 비밀번호를 그대로 보내도 대표로 인정 (자동 작업용)
async function checkAdmin(req, env) {
  if (env.__me) return env.__me;
  const t = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!t) throw err(401, '로그인해 주세요');
  if (env.ADMIN_TOKEN && safeEqual(t, env.ADMIN_TOKEN)) return (env.__me = { name: '대표', role: 'owner' });
  const s = await env.DB.prepare('SELECT name, role FROM sessions WHERE token = ? AND exp > ?').bind(await sha256(t), Date.now()).first();
  if (!s) throw err(401, '로그인이 끝났어요. 다시 로그인해 주세요');
  if (s.role === 'staff' && !(await env.DB.prepare('SELECT 1 x FROM staff WHERE name = ?').bind(s.name).first())) throw err(401, '삭제된 직원 계정이에요');
  return (env.__me = { name: s.name, role: s.role });
}
function whoOf(env) { return env.__me ? env.__me.name.slice(0, 20) : ''; }

async function sha256(t) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function pwHash(pw, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: 20000 }, key, 256);
  return [...new Uint8Array(bits)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function randHex(n) { return [...crypto.getRandomValues(new Uint8Array(n))].map(b => b.toString(16).padStart(2, '0')).join(''); }

async function login(req, env) {
  const b = await req.json().catch(() => ({}));
  const name = String(b.name || '').trim().slice(0, 20), pw = String(b.password || '');
  if (!pw) throw err(400, '비밀번호를 입력해 주세요');
  // 15분에 10번 넘게 틀리면 잠깐 막기
  const since = new Date(Date.now() + 9 * 3600e3 - 15 * 60e3).toISOString().slice(0, 19).replace('T', ' ');
  const fails = await env.DB.prepare("SELECT COUNT(*) n FROM (SELECT 1 FROM admin_log WHERE action = 'login_fail' AND at >= ? LIMIT 11)").bind(since).first('n');
  if (fails > 10) throw err(429, '비밀번호를 여러 번 틀렸어요. 15분 뒤에 다시 해 주세요');
  let me = null;
  if (env.ADMIN_TOKEN && safeEqual(pw, env.ADMIN_TOKEN)) me = { name: name || '대표', role: 'owner' };
  else if (name) {
    const s = await env.DB.prepare('SELECT pw, salt FROM staff WHERE name = ?').bind(name).first();
    if (s && safeEqual(await pwHash(pw, s.salt), s.pw)) me = { name, role: 'staff' };
  }
  if (!me) {
    await env.DB.prepare('INSERT INTO admin_log (at, who, review_id, action, detail) VALUES (?, ?, 0, ?, ?)').bind(kstNow(), name, 'login_fail', '로그인 실패').run();
    throw err(401, name ? '이름이나 비밀번호가 맞지 않아요' : '직원은 이름도 입력해 주세요');
  }
  const token = randHex(32);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE exp < ?').bind(Date.now()),
    env.DB.prepare('INSERT INTO sessions (token, name, role, exp) VALUES (?, ?, ?, ?)').bind(await sha256(token), me.name, me.role, Date.now() + 30 * 864e5),
    me.role === 'staff' ? env.DB.prepare('UPDATE staff SET last_login = ? WHERE name = ?').bind(kstNow(), me.name) : env.DB.prepare('SELECT 1'),
  ]);
  return json({ token, ...me });
}
async function logout(req, env) {
  const t = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (t) await env.DB.prepare('DELETE FROM sessions WHERE token = ?').bind(await sha256(t)).run();
  return json({ ok: true });
}
async function listStaff(env) {
  const rows = (await env.DB.prepare('SELECT name, created_at, last_login FROM staff ORDER BY created_at').all()).results;
  return json({ items: rows });
}
async function saveStaff(req, env) {
  const b = await req.json();
  const name = String(b.name || '').trim(), pw = String(b.password || '');
  if (!name || name.length > 20) throw err(400, '이름을 1~20자로 입력해 주세요');
  if (name === '대표') throw err(400, '다른 이름을 써 주세요');
  if (pw.length < 6) throw err(400, '비밀번호는 6자 이상으로 해 주세요');
  const salt = randHex(16);
  await env.DB.batch([
    env.DB.prepare('INSERT INTO staff (name, pw, salt, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(name) DO UPDATE SET pw = excluded.pw, salt = excluded.salt').bind(name, await pwHash(pw, salt), salt, kstNow()),
    env.DB.prepare("DELETE FROM sessions WHERE name = ? AND role = 'staff'").bind(name),  // 비밀번호 바꾸면 기존 로그인 끊기
    env.DB.prepare('INSERT INTO admin_log (at, who, review_id, action, detail) VALUES (?, ?, 0, ?, ?)').bind(kstNow(), whoOf(env), 'staff', '직원 계정 저장: ' + name),
  ]);
  return listStaff(env);
}
async function deleteStaff(env, name) {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM staff WHERE name = ?').bind(name),
    env.DB.prepare("DELETE FROM sessions WHERE name = ? AND role = 'staff'").bind(name),
    env.DB.prepare('INSERT INTO admin_log (at, who, review_id, action, detail) VALUES (?, ?, 0, ?, ?)').bind(kstNow(), whoOf(env), 'staff', '직원 계정 삭제: ' + name),
  ]);
  return listStaff(env);
}

async function adminStats(env) {
  // 목차(인덱스)로 필요한 줄만 셈. 전체 수는 1시간마다만 다시 셈
  const one = (sql, ...a) => env.DB.prepare(sql).bind(...a).first('n');
  const [total, pending, hidden, reward_pending, week] = await Promise.all([
    cachedValue(env, 'cnt:all', 6 * 3600e3, () => one('SELECT COUNT(*) n FROM reviews')),
    one("SELECT COUNT(*) n FROM reviews WHERE status = 'pending'"),
    one("SELECT COUNT(*) n FROM reviews WHERE status = 'hide'"),
    one("SELECT COUNT(*) n FROM reviews WHERE reward_status = 'pending'"),
    one("SELECT COUNT(*) n FROM reviews WHERE created_at >= date('now','+9 hours','-7 days')"),
  ]);
  return json({ total, pending, hidden, reward_pending, week });
}

async function adminUpdate(req, env, id) {
  const b = await req.json();
  const sets = [], args = [], log = [];
  if (b.status && ['show', 'hide', 'pending'].includes(b.status)) { sets.push('status = ?'); args.push(b.status); log.push('status=' + b.status); }
  if (b.reward !== undefined) { sets.push('reward = ?'); args.push(Math.max(0, +b.reward || 0)); log.push('reward=' + b.reward); }
  if (b.reward_status && ['none', 'pending', 'paid', 'skip'].includes(b.reward_status)) { sets.push('reward_status = ?'); args.push(b.reward_status); log.push('reward_status=' + b.reward_status); }
  if (b.queen_month !== undefined) {
    const qm = b.queen_month && /^\d{4}-\d{2}$/.test(b.queen_month) ? b.queen_month : null;
    sets.push('queen_month = ?'); args.push(qm); log.push('queen=' + qm);
  }
  if (b.sink !== undefined) { const v = b.sink ? 1 : 0; sets.push('sink = ?'); args.push(v); log.push(v ? '아래로 내림' : '내림 취소'); }
  if (b.pin !== undefined) {
    if (b.pin) {
      // 같은 상품에서 이미 고정된 리뷰 다음 순서로 고정
      const cur = await env.DB.prepare('SELECT product_no FROM reviews WHERE id = ?').bind(id).first('product_no');
      const next = cur == null ? 0 : await env.DB.prepare('SELECT COALESCE(MAX(pin), -1) + 1 n FROM reviews WHERE product_no = ? AND pin IS NOT NULL').bind(cur).first('n');
      sets.push('pin = ?'); args.push(next); log.push('맨 위 고정');
    } else { sets.push('pin = NULL'); log.push('고정 풀기'); }
  }
  if (!sets.length) throw err(400, '바꿀 내용이 없어요');
  sets.push('updated_at = ?'); args.push(kstNow());
  await env.DB.prepare(`UPDATE reviews SET ${sets.join(', ')} WHERE id = ?`).bind(...args, id).run();
  await env.DB.prepare('INSERT INTO admin_log (at, who, review_id, action, detail) VALUES (?, ?, ?, ?, ?)')
    .bind(kstNow(), whoOf(env), id, 'update', log.join(' ')).run();
  const r = await env.DB.prepare('SELECT * FROM reviews WHERE id = ?').bind(id).first();
  const ph = await photosFor(env, [id]);
  return json(shape(r, ph[id] || [], true));
}

// 삭제는 실제로 지우지 않고 숨김 처리 (실수 복구용)
async function adminDelete(req, env, id) {
  await env.DB.prepare("UPDATE reviews SET status = 'hide', updated_at = ? WHERE id = ?").bind(kstNow(), id).run();
  await env.DB.prepare('INSERT INTO admin_log (at, who, review_id, action, detail) VALUES (?, ?, ?, ?, ?)')
    .bind(kstNow(), whoOf(env), id, 'delete', '숨김 처리').run();
  return json({ ok: true });
}

// ---------- 리뷰퀸 ----------
function prevMonth() { const d = new Date(Date.now() + 9 * 3600e3); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7); }
function nextMonthStart(m) { const [y, mo] = m.split('-').map(Number); return mo === 12 ? `${y + 1}-01-01` : `${y}-${String(mo + 1).padStart(2, '0')}-01`; }

// 후보: 그 달에 쓴 사진 리뷰 · 노출 중 · 회원(네이버페이 제외) · 별점 4 이상 · 예전 리뷰퀸 당첨 회원 제외
// (착용샷·얼굴 여부는 사진을 보고 사람이/Claude가 고름)
async function queenCandidates(env, month) {
  month = /^\d{4}-\d{2}$/.test(month || '') ? month : prevMonth();
  const rows = (await env.DB.prepare(`SELECT r.* FROM reviews r INDEXED BY idx_rv_created
      WHERE r.created_at >= ? AND r.created_at < ? AND r.status = 'show' AND r.is_naver = 0 AND r.photo_count > 0
        AND r.rating >= 4 AND r.member_id IS NOT NULL AND r.member_id <> ''
        AND r.member_id NOT IN (SELECT member_id FROM reviews INDEXED BY idx_rv_queen WHERE queen_month IS NOT NULL AND member_id IS NOT NULL)
      ORDER BY r.photo_count DESC, r.created_at DESC LIMIT 300`).bind(month + '-01', nextMonthStart(month)).all()).results;
  const past = await env.DB.prepare('SELECT COUNT(DISTINCT member_id) n FROM reviews INDEXED BY idx_rv_queen WHERE queen_month IS NOT NULL').first('n');
  const chosen = (await env.DB.prepare(`SELECT r.* FROM reviews r INDEXED BY idx_rv_queen WHERE r.queen_month = ?`).bind(month).all()).results;
  const ph = await photosFor(env, [...rows, ...chosen].map(r => r.id));
  const one = r => ({ ...shape(r, ph[r.id] || [], true), order_id: r.order_id, created_at: r.created_at, reward: r.reward, reward_status: r.reward_status, reward_note: r.reward_note });
  return json({ month, past_winners: past, items: rows.map(one), chosen: chosen.map(one) });
}

// 지급: 그 달 리뷰퀸으로 선정된 리뷰(queen_month)에 50,000원. 이미 지급한 리뷰는 건너뜀
async function queenPay(req, env) {
  const b = await req.json().catch(() => ({}));
  const month = /^\d{4}-\d{2}$/.test(b.month || '') ? b.month : null;
  if (!month) throw err(400, '리뷰퀸 월을 골라 주세요');
  const amount = Math.round(+b.amount || 50000);
  if (!(amount > 0 && amount <= 100000)) throw err(400, '금액이 이상해요');
  const ids = (b.ids || []).map(Number).filter(Boolean);
  if (!ids.length || ids.length > 5) throw err(400, '지급할 리뷰를 1~5개 골라 주세요');
  const rows = (await env.DB.prepare(`SELECT id, member_id, order_id, queen_month, reward_status, reward_note FROM reviews WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all()).results;
  const mm = +month.slice(5) % 12 + 1;  // 시상한 달 (11월 리뷰 → 12월 리뷰퀸)
  const reason = String(b.reason || `(the J.Soo) ${mm}월 리뷰퀸 당첨자`).slice(0, 100);
  const out = [];
  for (const id of ids) {
    const r = rows.find(x => x.id === id);
    if (!r) { out.push({ id, ok: false, why: '없는 리뷰' }); continue; }
    if (r.queen_month !== month) { out.push({ id, ok: false, why: month + ' 리뷰퀸으로 선정되지 않음' }); continue; }
    if (!r.member_id) { out.push({ id, ok: false, why: '회원 아이디 없음' }); continue; }
    if (r.reward_status === 'paid') { out.push({ id, ok: true, why: '이미 지급됨', skipped: true }); continue; }  // 스냅 시절 지급분 포함
    // 같은 회원·같은 달 중복 지급 막기
    const dup = await env.DB.prepare("SELECT 1 x FROM admin_log WHERE action = 'queen_paid' AND detail LIKE ? LIMIT 1").bind(`${month} ${r.member_id} %`).first();
    if (dup) { out.push({ id, ok: true, why: '이미 지급됨', skipped: true }); continue; }
    if (b.dry) { out.push({ id, ok: true, why: '지급 예정 ' + amount }); continue; }
    try {
      const request = { member_id: r.member_id, amount: String(amount), type: 'increase', reason };
      await c24post(env, '/admin/points', { shop_no: 1, request });
    } catch (e) { out.push({ id, ok: false, why: '카페24 지급 실패: ' + e.message }); continue; }
    await env.DB.batch([
      env.DB.prepare("UPDATE reviews SET reward = ?, reward_status = 'paid', reward_note = ?, updated_at = ? WHERE id = ?").bind(amount, `리뷰퀸 지급 · ${reason}`, kstNow(), id),
      env.DB.prepare("INSERT INTO admin_log (at, who, review_id, action, detail) VALUES (?, ?, ?, 'queen_paid', ?)").bind(kstNow(), whoOf(env), id, `${month} ${r.member_id} ${amount}`),
    ]);
    out.push({ id, ok: true, why: '지급 완료 ' + amount });
  }
  if (!b.dry) await clearCache(env).catch(() => {});
  return json({ month, amount, reason, items: out });
}

// ---------- 공통 ----------
const AGES = ['~30세', '31~35세', '36~40세', '41~44세', '45~세'];
const WEIGHTS = ['~45kg', '46~50kg', '51~55kg', '56~60kg', '61~65kg', '66~kg'];
const HEIGHTS = ['~155cm', '156~160cm', '161~165cm', '166~170cm', '171~cm'];

async function photosFor(env, ids) {
  const out = {};
  if (!ids.length) return out;
  const rows = (await env.DB.prepare(`SELECT review_id, seq, r2_key, kind FROM photos WHERE review_id IN (${ids.map(() => '?').join(',')}) ORDER BY review_id, seq`).bind(...ids).all()).results;
  for (const x of rows) (out[x.review_id] ||= []).push({ url: imgUrl(x.r2_key), kind: x.kind });
  return out;
}

function shape(r, photos, admin) {
  const o = {
    id: r.id, name: r.is_naver ? '네이버페이 구매자' : maskName(r.name || r.member_id || ''),
    naver: !!r.is_naver, product_no: r.product_no, product_name: r.product_name, option: cleanOption(r.option_text),
    content: r.content, rating: r.rating, date: (r.created_at || '').slice(0, 10).replace(/-/g, '.'),
    likes: r.likes, age: r.age, weight: r.weight, height: r.height, size_eval: r.size_eval, color_eval: r.color_eval,
    queen: r.queen_month, photos,
  };
  if (admin) Object.assign(o, {
    real_name: r.name, member_id: r.member_id, grade: r.member_grade, order_id: r.order_id, status: r.status,
    reward: r.reward, reward_status: r.reward_status, created_at: r.created_at, delivered_at: r.delivered_at, source: r.source, sink: r.sink, pin: r.pin, reward_note: r.reward_note,
  });
  return o;
}

function maskName(n) {
  n = String(n).replace(/@[a-z]$/, '');
  if (!n) return '고객';
  return n[0] + '***';
}

function cleanOption(t) {
  if (!t) return null;
  return t.replace(/사이즈\s*:\s*/g, '').replace(/색상\s*:\s*/g, '').replace(/\s*\/\s*/g, ' / ').trim() || null;
}

function imgUrl(key) { return '/img/' + key; }

async function serveImage(env, key, req) {
  key = decodeURIComponent(key);
  if (!/^[\w\-./]+$/.test(key) || key.includes('..') || key.startsWith('_system/')) throw err(400, '잘못된 주소예요');
  const obj = await env.PHOTOS.get(key);
  if (!obj) throw err(404, '사진이 없어요');
  const h = new Headers();
  obj.writeHttpMetadata(h);
  h.set('Cache-Control', 'public, max-age=31536000, immutable');
  h.set('ETag', obj.httpEtag);
  return new Response(obj.body, { headers: h });
}

function corsHeaders(req, env) {
  const origin = req.headers.get('Origin') || '';
  const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const ok = !allowed.length || allowed.includes(origin);
  return ok && origin ? {
    'Access-Control-Allow-Origin': origin, 'Vary': 'Origin',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Max-Age': '86400',
  } : {};
}

function kstNow() {
  return new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 19).replace('T', ' ');
}
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}
function err(status, message) { const e = new Error(message); e.status = status; return e; }
function json(o, status = 200, headers = {}) {
  return new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers } });
}


// ---------- 상품 묶음 (직원용) ----------
async function listGroups(env) {
  const rows = (await env.DB.prepare(`SELECT g.group_id, g.product_no, g.name,
      (SELECT product_name FROM reviews r WHERE r.product_no = g.product_no ORDER BY created_at DESC LIMIT 1) product_name,
      (SELECT COUNT(*) FROM reviews r WHERE r.product_no = g.product_no AND r.status = 'show') n
      FROM product_groups g ORDER BY g.group_id, g.product_no`).all()).results;
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.group_id)) map.set(r.group_id, { group_id: r.group_id, name: r.name || '', products: [], total: 0 });
    const gr = map.get(r.group_id); gr.products.push({ product_no: r.product_no, name: r.product_name || '', n: r.n }); gr.total += r.n;
    if (r.name && !gr.name) gr.name = r.name;
  }
  return json({ items: [...map.values()] });
}

async function findProducts(env, q) {
  q = q.trim();
  if (!q) return json({ items: [] });
  const isNo = /^\d+$/.test(q);
  const rows = (await env.DB.prepare(`SELECT r.product_no, MAX(r.product_name) name, COUNT(*) n, g.group_id FROM reviews r
      LEFT JOIN product_groups g ON g.product_no = r.product_no
      WHERE r.product_no IS NOT NULL AND ${isNo ? 'r.product_no = ?' : 'r.product_name LIKE ?'}
      GROUP BY r.product_no ORDER BY n DESC LIMIT 40`).bind(isNo ? +q : '%' + q + '%').all()).results;
  return json({ items: rows });
}

// 고른 상품들을 한 묶음으로 (이미 다른 묶음에 있던 상품이면 그 묶음째 합침)
async function saveGroup(req, env) {
  const b = await req.json();
  const nos = [...new Set((b.product_nos || []).map(Number).filter(n => n > 0))];
  if (nos.length < 2 && !b.group_id) throw err(400, '상품을 2개 이상 골라 주세요');
  const ph = nos.map(() => '?').join(',');
  const old = (await env.DB.prepare(`SELECT DISTINCT group_id FROM product_groups WHERE product_no IN (${ph || 'NULL'})`).bind(...nos).all()).results.map(r => r.group_id);
  const gid = b.group_id || old[0] || ((await env.DB.prepare('SELECT COALESCE(MAX(group_id), 0) + 1 g FROM product_groups').first()).g);
  const stmts = [];
  for (const o of old) if (o !== gid) stmts.push(env.DB.prepare('UPDATE product_groups SET group_id = ? WHERE group_id = ?').bind(gid, o));
  for (const n of nos) stmts.push(env.DB.prepare('INSERT INTO product_groups (product_no, group_id, name) VALUES (?, ?, ?) ON CONFLICT(product_no) DO UPDATE SET group_id = excluded.group_id').bind(n, gid, b.name || null));
  if (b.name !== undefined) stmts.push(env.DB.prepare('UPDATE product_groups SET name = ? WHERE group_id = ?').bind(b.name || null, gid));
  stmts.push(env.DB.prepare('INSERT INTO admin_log (at, who, review_id, action, detail) VALUES (?, ?, 0, ?, ?)').bind(kstNow(), whoOf(env), 'group', '묶음 ' + gid + ': ' + nos.join(',')));
  await env.DB.batch(stmts);
  return json({ ok: true, group_id: gid });
}

async function ungroup(env, productNo, who) {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM product_groups WHERE product_no = ?').bind(productNo),
    env.DB.prepare('INSERT INTO admin_log (at, who, review_id, action, detail) VALUES (?, ?, 0, ?, ?)').bind(kstNow(), who.slice(0, 20), 'ungroup', '묶음 해제 ' + productNo),
  ]);
  // 혼자 남은 묶음은 정리
  await env.DB.prepare('DELETE FROM product_groups WHERE group_id IN (SELECT group_id FROM product_groups GROUP BY group_id HAVING COUNT(*) < 2)').run();
  return json({ ok: true });
}
