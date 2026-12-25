"""스냅리뷰 엑셀(csv) → 자체 리뷰 DB(SQL) 변환기

사용법:
  python3 migrate_snapreview.py 리뷰1.csv 리뷰2.csv ... --out snap_import.sql
  - 스냅리뷰 '엑셀 추출'로 받은 csv 여러 개를 한 번에 넣으면 리뷰 번호로 중복을 빼고 합쳐요.
  - 결과 SQL 은 `wrangler d1 execute jsoo-review --file snap_import.sql` 로 넣어요.
  - 같은 리뷰를 다시 넣어도 INSERT OR REPLACE 라서 최신 내용으로 덮어써요 (해지 직전 추가분 넣을 때 사용).

※ 결과 파일에는 고객 실명이 들어 있으니 GitHub 에 올리지 마세요.
"""
import csv, sys, argparse, re

MEDIA_COLS = ['컨텐츠1', '컨텐츠2', '컨텐츠3', '컨텐츠4']


def q(v):
    if v is None or v == '':
        return 'NULL'
    if isinstance(v, int):
        return str(v)
    return "'" + str(v).replace("'", "''") + "'"


def photo_key(review_id, seq, created, url):
    ext = url.rsplit('.', 1)[-1].lower().split('?')[0]
    kind = 'video' if ext in ('mp4', 'mov') else 'img'
    # 사진은 화면용으로 줄여서 jpg 로 올리므로 확장자를 jpg 로 통일, 영상은 그대로
    ext = 'mp4' if kind == 'video' else 'jpg'
    return f"snap/{created[:4]}/{review_id}_{seq}.{ext}", kind


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('csv', nargs='+')
    ap.add_argument('--out', default='snap_import.sql')
    ap.add_argument('--photos-out', default='photo_keys.csv', help='사진 주소 ↔ 창고 파일 이름 목록')
    a = ap.parse_args()

    rows = {}
    for f in a.csv:
        for r in csv.DictReader(open(f, encoding='utf-8-sig')):
            rows[r['리뷰 번호']] = r
    rows = sorted(rows.values(), key=lambda r: int(r['리뷰 번호']))

    out = open(a.out, 'w', encoding='utf-8')
    pk = csv.writer(open(a.photos_out, 'w', encoding='utf-8-sig', newline=''))
    pk.writerow(['review_id', 'seq', 'r2_key', 'kind', 'source_url', 'local_file'])
    n_rev = n_ph = 0
    batch = []
    for r in rows:
        rid = int(r['리뷰 번호'])
        is_naver = 1 if (r['유저 계정'] == '비회원' or r['유저명'] == '네이버 페이 구매자') else 0
        content = r['리뷰 내용']
        if is_naver:  # 끝에 붙는 "(… 에 등록된 네이버 페이 구매평)" 문구 정리
            content = re.sub(r'\s*\(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} 에 등록된 네이버 페이 구매평\)\s*$', '', content)
        content = content.strip().strip("'").strip()
        media = []
        for i, c in enumerate(MEDIA_COLS, 1):
            u = (r.get(c) or '').strip()
            if u:
                if u.startswith('//'):
                    u = 'https:' + u
                media.append((i, u))
        reward = int(re.sub(r'\D', '', r.get('적립금') or '0') or 0)
        vals = [
            rid, 'snap', None if is_naver else r['유저 계정'], r['유저 등급'] if r['유저 등급'] != '없음' else None,
            None if is_naver else r['유저명'], is_naver,
            int(r['상품 번호']) if r['상품 번호'].strip() else None, r['상품명'] or None,
            r.get('구매한 상품의 옵션') or None, r.get('주문 번호') or None, content,
            int(float(r['총점'] or 5)), r['작성일'], r.get('배송 완료일') or None,
            int(r['추천수'] or 0), reward, 'paid' if reward else 'none',
            r.get('추가 작성 정보-연령대') or None, r.get('추가 작성 정보-몸무게') or None, r.get('추가 작성 정보-키') or None,
            r['작성일'][:7] if reward >= 50000 else None,  # 적립금 5만원 = 리뷰퀸 (작성 월로 표시)
            len(media),
        ]
        cols = ('id,source,member_id,member_grade,name,is_naver,product_no,product_name,option_text,order_id,content,'
                'rating,created_at,delivered_at,likes,reward,reward_status,age,weight,height,queen_month,photo_count')
        batch.append(f"INSERT OR REPLACE INTO reviews ({cols},status) VALUES ({','.join(("'" + v.replace("'", "''") + "'") if i == 10 else q(v) for i, v in enumerate(vals))},'show');")
        batch.append(f"DELETE FROM photos WHERE review_id = {rid};")
        for seq, u in media:
            key, kind = photo_key(rid, seq, r['작성일'], u)
            batch.append(f"INSERT INTO photos (review_id,seq,r2_key,kind) VALUES ({rid},{seq},{q(key)},{q(kind)});")
            ext = u.rsplit('.', 1)[-1].lower().split('?')[0]
            pk.writerow([rid, seq, key, kind, u, f"{r['작성일'][:4]}/{rid}_{seq}.{ext}"])
            n_ph += 1
        n_rev += 1
    out.write('\n'.join(batch) + '\n')
    out.close()
    print(f'리뷰 {n_rev:,}건, 사진·영상 {n_ph:,}개 → {a.out}, {a.photos_out}')


if __name__ == '__main__':
    main()
