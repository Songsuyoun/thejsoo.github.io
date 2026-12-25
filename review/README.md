# 더제이수 자체 리뷰 (스냅리뷰 대체)

스냅리뷰(연 132만 원) 대신 쓰는 우리 리뷰 시스템이에요.

| 구분 | 하는 일 | 위치 |
|---|---|---|
| 리뷰 화면 | 상품 상세 리뷰·사진 모아보기, 전체 리뷰 게시판, 리뷰 작성 (JSOO 톤 시안 A) | `widget/jsoo-review.js` |
| 직원 관리 화면 | 확인 후 노출, 숨기기(반품 후 악성 리뷰), 적립금 지급 체크, 리뷰퀸 선정 | `admin.html` |
| 리뷰 서버 | 리뷰 글·사진을 저장하고 화면에 보내줌 | `worker/` (Cloudflare) |
| 옮기기 도구 | 스냅리뷰 엑셀 → 리뷰 DB, 사진 → 사진 창고 | `tools/` |

> ⚠ 고객 실명이 들어 있는 엑셀·변환 파일(`*.csv`, `*.sql`)은 이 저장소에 절대 올리지 않아요. (`.gitignore` 로 막아 둠)

## 현재 상태 (2026-12-26)
- ✅ 코드 완성, 내 작업 공간에서 실제 리뷰 41,858건으로 테스트 완료
- ✅ 스냅리뷰 전체 리뷰 엑셀 9개, 사진 9,745개 백업 완료 (대표 PC `다운로드/스냅리뷰_사진백업`)
- ⏳ Cloudflare 가입 후: 서버 올리기 → 리뷰·사진 넣기 → 카페24 테스트 스킨에 연결
- ⏳ 나중에 정하기: 카페24 적립금 자동 지급, 주간·월간 리포트, 구매 확인(카페24 API) 연결

## Cloudflare 가입 후 순서
1. `npx wrangler login`
2. `npx wrangler d1 create jsoo-review` → 나온 database_id 를 `worker/wrangler.toml` 에 넣기
3. `npx wrangler r2 bucket create jsoo-review-photos`
4. `npx wrangler d1 execute jsoo-review --remote --file worker/schema.sql`
5. `python3 tools/migrate_snapreview.py 스냅리뷰엑셀*.csv` → `npx wrangler d1 execute jsoo-review --remote --file snap_import.sql`
6. `python3 tools/upload_photos.py --keys photo_keys.csv --src <사진백업 폴더>`
7. `npx wrangler secret put ADMIN_TOKEN` (직원 관리 화면 비밀번호)
8. `npx wrangler deploy` → 나온 주소를 카페24 스킨 `data-api` 와 `admin.html` 의 `API` 에 넣기

## 카페24에 넣는 코드
```html
<!-- 상품 상세 (리뷰 영역) -->
<div id="jsoo-review" data-mode="product" data-product="{$product_no}"></div>
<!-- 전체 리뷰 게시판 -->
<div id="jsoo-review" data-mode="total"></div>
<!-- 리뷰 작성 (로그인 회원) -->
<div module="Layout_statelogon"><div id="jsoo-review" data-mode="write" data-member="{$id}" data-name="{$name}"></div></div>

<script src="https://songsuyoun.github.io/thejsoo.github.io/review/widget/jsoo-review.js" data-api="https://jsoo-review.<계정>.workers.dev" defer></script>
```

## 운영 규칙 (대표 확정)
- 작성 적립금: 착용 사진 + 50자 이상 3,000원 / 50자 미만 1,000원 / 글 10자 이상 500원, 네이버페이 리뷰 0원
- 리뷰퀸: 매달 1일 3명, 50,000원
- 체형 정보: 연령대·몸무게·키 (선택 입력, 스냅리뷰와 같은 구간)
- 새 리뷰는 구매 확인 연결 전까지 **직원 확인 후 노출**
- 삭제는 실제로 지우지 않고 숨김 처리 (실수 복구용), 직원 작업은 기록에 남음
