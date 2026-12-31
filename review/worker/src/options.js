// 리뷰의 구매 옵션 글자에서 컬러·사이즈를 뽑아냄 (상품 화면 '컬러'·'사이즈' 선택 상자용)
// 예) '색상 : 블랙 / 사이즈 : M' → { color: '블랙', size: 'M' }, 'S / 블랙' → { color: '블랙', size: 'S' }
//     세트 상품에서 컬러나 사이즈가 서로 다르면(자켓 블랙 + 스커트 아이보리) 그 칸은 비워 둠
const SIZE_RE = /^(XXS|XS|S|M|L|XL|XXL|2XL|3XL|FREE|F|\d{2,3})$/i;

function cleanValue(v) {
  return String(v || '')
    .replace(/\[[^\]]*\]/g, '')            // [163모델착용]
    .replace(/\([^)]*\)/g, '')             // (+2000), (5/20 이후 발송 예정)
    .split('/')[0]                         // '중청/세일상품', '블랙/★필수 동의★…' → 앞부분만
    .replace(/^\s*\d+차\s*오픈\s*-\s*/, '') // '3차오픈 - 소라'
    .replace(/^[*★\s]+/, '')
    .trim();
}
function normSize(s) { return /^(FREE|F)$/i.test(s) ? 'Free' : s.toUpperCase(); }

export function parseOption(text) {
  const out = { color: null, size: null };
  if (!text) return out;
  const colors = new Set(), sizes = new Set();
  for (const part of String(text).split(/\s+\/\s+/)) {
    const m = part.match(/^(.*?)(색상|컬러|사이즈|color|size)\s*:\s*(.+)$/i);
    let kind, val;
    if (!m && /:/.test(part)) continue;   // '(1+1) 할인 : 구매안함' 같은 다른 옵션은 건너뜀
    if (m) { kind = /사이즈|size/i.test(m[2]) ? 'size' : 'color'; val = cleanValue(m[3]); }
    else {
      val = cleanValue(part);
      const last = val.split(/\s+/).pop();
      if (SIZE_RE.test(val)) kind = 'size';
      else if (val.split(/\s+/).length > 1 && SIZE_RE.test(last)) { kind = 'size'; val = last; }  // '슬랙스 L'
      else { kind = 'color'; val = val.replace(/^(자켓|재킷|슬랙스|스커트|팬츠|바지|원피스|블라우스|니트|가디건|셔츠|코트|상의|하의|조끼|베스트)\s+/, ''); }
    }
    if (!val || val.length > 20) continue;
    if (kind === 'size') { if (SIZE_RE.test(val)) sizes.add(normSize(val)); }
    else colors.add(val);
  }
  if (colors.size === 1) out.color = [...colors][0];
  if (sizes.size === 1) out.size = [...sizes][0];
  return out;
}
