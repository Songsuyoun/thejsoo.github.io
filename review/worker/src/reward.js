// 리뷰 적립금 자동 지급 + 주간 리포트
// - 매일 오전 9시: 지급할 리뷰를 골라 (시험 기간에는 목록만) 대표님 슬랙으로 보냄
// - 매주 월요일 오전 9시: 지난주 리뷰 리포트를 슬랙으로 보냄
// 설정(settings 표):
//   reward_mode            'preview'(기본, 목록만) / 'auto'(실제 지급)
//   reward_premium_cats    프리미엄 브랜드 상품분류 번호 (쉼표로 여러 개)
import { c24get, c24post, productCategories } from './cafe24.js';

const DAY = 86400e3;
const WAIT_DAYS = 7;          // 배송완료 후 반품 기간 7일이 지나면 지급
const PREMIUM_MAX = 0.40;     // 프리미엄: 할인율 40%까지 지급 (2026-12-29 대표님 결정)
const OTHER_MAX = 0.15;       // 그 외: 할인율 15%까지 지급

async function setting(env, k) { return env.DB.prepare('SELECT v FROM settings WHERE k = ?').bind(k).first('v'); }
function validLength(t) { return String(t || '').replace(/\s+/g, '').replace(/[\u3131-\u318E]/g, '').replace(/(.)\1+/g, '$1').length; }
function kstNow() { return new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 19).replace('T', ' '); }
function kstMs(s) { if (!s) return NaN; const t = String(s); return Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(t) ? t : t.replace(' ', 'T') + '+09:00'); }
const won = n => Number(n || 0).toLocaleString('ko-KR') + '원';
function mask(n) { n = String(n || ''); return n ? n[0] + '**' : '고객'; }

export function rewardAmount(r) {
  const len = validLength(r.content);
  if (r.photo_count > 0) return len >= 50 ? 3000 : 1000;
  return len >= 10 ? 500 : 0;
}

// 주문 품목 하나의 할인율 = (상품 할인 + 쿠폰 + 앱 할인) ÷ (판매가 + 옵션가) × 수량
export function discountRate(it) {
  const qty = Number(it.quantity) || 1;
  const base = (Number(it.product_price) + Number(it.option_price || 0)) * qty;
  const dc = Number(it.additional_discount_price || 0) + Number(it.coupon_discount_price || 0) + Number(it.app_item_discount_amount || 0) + Number(it.market_discount_amount || 0);
  return base > 0 ? Math.max(0, dc / base) : 0;
}

// 리뷰 한 건 판단 → { decision: 'pay'|'wait'|'skip', amount, why }
async function judge(env, r, premiumCats, cache) {
  if (r.is_naver) return { decision: 'skip', amount: 0, why: '네이버페이 리뷰' };
  const amount = rewardAmount(r);
  if (!amount) return { decision: 'skip', amount: 0, why: '10자 미만' };
  const code = String(r.order_id || '');
  const orderId = code.split(':')[0].split('-').slice(0, 2).join('-');
  if (!/^\d{8}-\d+$/.test(orderId)) return { decision: 'skip', amount, why: '주문번호 없음 (직원 확인)' };
  const d = await c24get(env, `/admin/orders/${orderId}/items`);
  const items = d.items || [];
  const it = items.find(x => x.order_item_code === code) || items.find(x => Number(x.product_no) === Number(r.product_no));
  if (!it) return { decision: 'skip', amount, why: '주문에서 상품을 못 찾음 (직원 확인)' };
  const st = String(it.order_status || '');
  if (/^[CRE]/.test(st)) return { decision: 'skip', amount, why: { C: '주문 취소', R: '반품', E: '교환' }[st[0]] + ' (' + st + ')' };
  const delivered = kstMs(it.delivered_date);
  if (!(delivered > 0)) return { decision: 'wait', amount, why: '배송완료 전' };
  const left = Math.ceil((delivered + WAIT_DAYS * DAY - Date.now()) / DAY);
  if (left > 0) return { decision: 'wait', amount, why: `반품 기간 (${left}일 남음)` };
  if (premiumCats.length && !cache.has(r.product_no)) cache.set(r.product_no, await productCategories(env, r.product_no));
  // 프리미엄 판단: 설정한 상품분류 번호가 있으면 그걸로, 없으면 상품명에 'Premium'이 들어간 상품
  const premium = premiumCats.length ? cache.get(r.product_no).some(c => premiumCats.includes(c)) : /premium/i.test(r.product_name || '');
  if (!cache.sample) cache.sample = { keys: Object.keys(it).sort().join(','), status: it.order_status, delivered: it.delivered_date, product_price: it.product_price, option_price: it.option_price, additional_discount_price: it.additional_discount_price, coupon_discount_price: it.coupon_discount_price, app_item_discount_amount: it.app_item_discount_amount };
  const rate = discountRate(it);
  const max = premium ? PREMIUM_MAX : OTHER_MAX;
  const label = `${premium ? '프리미엄' : '일반'} 할인 ${Math.round(rate * 100)}%`;
  if (rate > max + 1e-9) return { decision: 'skip', amount, why: `할인율 초과 (${label})` };
  return { decision: 'pay', amount, why: label, member_id: r.member_id, order_id: orderId };
}

// 매일 실행. dry=true 이면 무조건 목록만 (관리자 화면 시험용)
export async function runRewards(env, { dry = false, notify = true } = {}) {
  const mode = (await setting(env, 'reward_mode')) || 'preview';
  const pay = mode === 'auto' && !dry;
  const premiumCats = String((await setting(env, 'reward_premium_cats')) || '').split(',').map(Number).filter(Boolean);
  // 리뷰퀸으로 뽑힌 리뷰는 리뷰퀸 지급(50,000원)으로 따로 처리 → 일반 적립금 판단에서 뺌
  const rows = (await env.DB.prepare(`SELECT id, member_id, name, product_no, product_name, order_id, content, photo_count, is_naver, created_at
      FROM reviews INDEXED BY idx_rv_reward WHERE reward_status = 'pending' AND status = 'show' AND source = 'new' AND queen_month IS NULL ORDER BY id LIMIT 200`).all()).results;
  const cache = new Map();
  const out = { pay: [], wait: [], skip: [], fail: [] };
  for (const r of rows) {
    let j;
    try { j = await judge(env, r, premiumCats, cache); }
    catch (e) { out.fail.push({ id: r.id, product: r.product_name, why: e.message }); continue; }
    const row = { id: r.id, name: mask(r.name), product: r.product_name, amount: j.amount, why: j.why };
    if (j.decision === 'pay' && pay) {
      try {
        await c24post(env, '/admin/points', { shop_no: 1, request: { member_id: j.member_id, order_id: j.order_id, amount: String(j.amount), type: 'increase', reason: '리뷰 작성 적립금' } });
        await env.DB.batch([
          env.DB.prepare("UPDATE reviews SET reward = ?, reward_status = 'paid', reward_note = ?, updated_at = ? WHERE id = ?").bind(j.amount, '자동 지급 · ' + j.why, kstNow(), r.id),
          env.DB.prepare("INSERT INTO admin_log (at, who, review_id, action, detail) VALUES (?, '자동', ?, 'reward', ?)").bind(kstNow(), r.id, `paid ${j.amount} ${j.why}`),
        ]);
      } catch (e) { out.fail.push({ id: r.id, product: r.product_name, why: e.message }); continue; }
    } else if (j.decision === 'skip' && pay && !/직원 확인/.test(j.why)) {
      await env.DB.prepare("UPDATE reviews SET reward_status = 'skip', reward_note = ?, updated_at = ? WHERE id = ?").bind('자동 제외 · ' + j.why, kstNow(), r.id).run();
    } else {
      // 시험 기간·대기: 판단 결과만 적어 두면 관리자 화면에서 직원이 볼 수 있음
      const note = (j.decision === 'pay' ? '지급 예정 ' + won(j.amount) : j.decision === 'wait' ? '대기 · ' : '제외 예정 · ') + (j.decision === 'pay' ? ' · ' + j.why : j.why);
      await env.DB.prepare('UPDATE reviews SET reward_note = ? WHERE id = ?').bind(note, r.id).run();
    }
    out[j.decision].push(row);
  }
  const sum = out.pay.reduce((a, x) => a + x.amount, 0);
  const res = { mode: pay ? 'auto' : 'preview', checked: rows.length, pay: out.pay, wait: out.wait.length, skip: out.skip, fail: out.fail, sum };
  if (dry) res.sample_item = cache.sample || null;
  if (notify && (out.pay.length || out.skip.length || out.fail.length)) {
    // 슬랙 메시지: 한눈에 보이게 (상품명 앞 브랜드 표기는 뺌)
    const pn = t => String(t || '').replace(/^\s*\[[^\]]*\]\s*/, '').replace(/\s*\(\d+\s*colou?r\)\s*$/i, '');
    const kind = a => (a >= 3000 ? '포토+50자' : a >= 1000 ? '포토' : '글');
    const d = new Date(Date.now() + 9 * 3600e3);
    const day = `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${'일월화수목금토'[d.getUTCDay()]})`;
    const L = [pay ? `💰 *리뷰 적립금 지급 완료* · ${day}` : `💰 *리뷰 적립금 지급 예정* · ${day}`];
    if (!pay) L.push('_시험 기간이라 실제 지급은 하지 않아요_');
    L.push('', `✅ *${pay ? '지급' : '지급 예정'} ${out.pay.length}건 · ${won(sum)}*`);
    if (!out.pay.length) L.push('• 없음');
    for (const x of out.pay.slice(0, 30)) L.push(`• ${pn(x.product)} · ${x.name} · ${won(x.amount)} (${kind(x.amount)})`);
    if (out.pay.length > 30) L.push(`• 외 ${out.pay.length - 30}건`);
    if (out.skip.length) {
      L.push('', `🚫 *지급 제외 ${out.skip.length}건*`);
      for (const x of out.skip.slice(0, 20)) L.push(`• ${pn(x.product)} · ${x.name} — ${x.why}`);
    }
    if (out.fail.length) L.push('', `⚠️ *확인 못 함 ${out.fail.length}건* — ${out.fail[0].why}`);
    if (out.wait.length) {
      const ret = out.wait.filter(x => /반품 기간/.test(x.why)).length;
      const parts = [ret ? `반품 기간 ${ret}건` : '', out.wait.length - ret ? `배송 전 ${out.wait.length - ret}건` : ''].filter(Boolean).join(' · ');
      L.push('', `⏳ 대기 ${out.wait.length}건 (${parts}) — 기간이 지나면 자동으로 다시 확인해요`);
    }
    L.push('', '👉 <https://songsuyoun.github.io/thejsoo.github.io/review/admin.html|리뷰 관리자 페이지> → 적립금 대기 목록');
    await slack(env, L.join('\n'), env.SLACK_WEBHOOK_STAFF);  // 직원 채널 (#리뷰-적립금), 없으면 대표 DM
  }
  return res;
}

// 주간 리포트: 지난 월~일
export async function weeklyReport(env, { notify = true } = {}) {
  const today = new Date(Date.now() + 9 * 3600e3);           // KST 기준 날짜
  const dow = (today.getUTCDay() + 6) % 7;                    // 월=0
  const thisMon = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - dow));
  const from = new Date(thisMon - 7 * DAY).toISOString().slice(0, 10), to = thisMon.toISOString().slice(0, 10);
  const q = (sql, ...a) => env.DB.prepare(sql).bind(...a);
  const [stat, paid, low, good] = await Promise.all([
    q("SELECT COUNT(*) n, ROUND(AVG(rating), 2) avg, SUM(photo_count > 0) photos, SUM(is_naver) naver FROM reviews INDEXED BY idx_rv_created WHERE created_at >= ? AND created_at < ? AND status IN ('show','pending')", from, to).first(),
    q("SELECT COUNT(*) n, COALESCE(SUM(reward), 0) s FROM reviews WHERE reward_status = 'paid' AND id IN (SELECT review_id FROM admin_log WHERE at >= ? AND at < ? AND (detail LIKE 'paid %' OR detail LIKE '%reward_status=paid%'))", from, to).first(),
    q("SELECT id, name, product_name, rating, content FROM reviews INDEXED BY idx_rv_created WHERE created_at >= ? AND created_at < ? AND status IN ('show','pending') AND rating <= 3 ORDER BY rating, created_at", from, to).all(),
    q("SELECT id, name, product_name, rating, content, photo_count FROM reviews INDEXED BY idx_rv_created WHERE created_at >= ? AND created_at < ? AND status = 'show' AND rating = 5 ORDER BY (photo_count > 0) DESC, length(content) DESC LIMIT 5", from, to).all(),
  ]);
  const cut = t => { t = String(t || '').replace(/\s+/g, ' ').trim(); return t.length > 60 ? t.slice(0, 60) + '…' : t; };
  const end = new Date(thisMon - DAY).toISOString().slice(5, 10).replace('-', '.');
  const L = [`📊 *[리뷰 주간 리포트] ${from.slice(5).replace('-', '.')} ~ ${end}*`,
    `• 리뷰 ${stat.n || 0}건 (사진 ${stat.photos || 0} · 네이버페이 ${stat.naver || 0})`,
    `• 평균 별점 ${stat.avg == null ? '-' : stat.avg}`,
    `• 지급한 적립금 ${won(paid.s)} (${paid.n || 0}건)`];
  L.push(`\n👎 *낮은 별점 (3점 이하) ${low.results.length}건*`);
  if (!low.results.length) L.push('• 없음');
  for (const r of low.results.slice(0, 15)) L.push(`• ${'★'.repeat(r.rating)} ${r.product_name} / ${mask(r.name)} — ${cut(r.content)}`);
  L.push(`\n👍 *좋은 리뷰 (5점)*`);
  if (!good.results.length) L.push('• 없음');
  for (const r of good.results) L.push(`• ${r.product_name} / ${mask(r.name)}${r.photo_count ? ' 📷' : ''} — ${cut(r.content)}`);
  const text = L.join('\n');
  if (notify) await slack(env, text);
  return { from, to, text };
}

async function slack(env, text, hook) {
  hook = hook || env.SLACK_WEBHOOK;
  if (!hook) return;
  await fetch(hook, { method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify({ text }) });
}

// 개발 확인용: 최근 주문 품목의 항목 이름과 금액 칸만 돌려줌 (고객 정보 제외)
export async function orderSample(env) {
  const end = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  const start = new Date(Date.now() + 9 * 3600e3 - 20 * DAY).toISOString().slice(0, 10);
  const d = await c24get(env, `/admin/orders?start_date=${start}&end_date=${end}&limit=20&embed=items&order_status=N40,N50`);
  const out = [];
  for (const o of d.orders || []) for (const it of o.items || []) {
    const pick = {}; for (const k of Object.keys(it)) if (/price|discount|amount|status|date|quantity|claim|product_no|order_item_code/i.test(k)) pick[k] = it[k];
    out.push(pick); if (out.length >= 4) break;
  }
  return { keys: out[0] ? Object.keys(out[0]).sort() : [], items: out, rate: out.map(discountRate) };
}

// 시험 지급: 관리자만, 1,000원 이하
export async function pointsTest(env, memberId, amount) {
  amount = Number(amount);
  if (!/^[A-Za-z0-9_@.\-]{3,40}$/.test(memberId || '') || !(amount > 0 && amount <= 1000)) throw new Error('아이디나 금액(1,000원 이하)이 잘못됐어요');
  let r;
  try { r = await c24post(env, '/admin/points', { shop_no: 1, request: { member_id: memberId, amount: String(amount), type: 'increase', reason: '리뷰 적립금 시험 지급' } }); }
  catch (e) { return { ok: false, error: e.message }; }
  await env.DB.prepare("INSERT INTO admin_log (at, who, review_id, action, detail) VALUES (?, '시험', 0, 'reward', ?)").bind(kstNow(), `test ${memberId} ${amount}`).run();
  return { ok: true, result: r.point || r.points || r };
}

export async function pointsCheck(env, memberId) {
  const end = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  try { const d = await c24get(env, `/admin/points?member_id=${encodeURIComponent(memberId)}&start_date=${end}&end_date=${end}&limit=10`); return { ok: true, points: (d.points || []).map(p => ({ case: p.case, amount: p.amount || p.increase_amount, reason: p.reason, date: p.issue_date || p.created_date })) , raw_keys: d.points && d.points[0] ? Object.keys(d.points[0]) : [] }; }
  catch (e) { return { ok: false, error: e.message }; }
}
