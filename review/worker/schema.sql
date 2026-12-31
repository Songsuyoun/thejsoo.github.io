-- 더제이수 자체 리뷰 DB (Cloudflare D1)
CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY,            -- 스냅리뷰 번호 그대로 사용, 새 리뷰는 900000번부터
  source TEXT NOT NULL DEFAULT 'new',-- snap(옮겨온 리뷰) / new(새 리뷰)
  member_id TEXT,                    -- 카페24 회원 아이디 (화면에 절대 노출 안 함)
  member_grade TEXT,
  name TEXT,                         -- 실명 (화면에는 가려서 보여줌)
  is_naver INTEGER NOT NULL DEFAULT 0,
  product_no INTEGER,                -- 카페24 상품번호
  product_name TEXT,
  option_text TEXT,                  -- 예: 사이즈 : M / 색상 : 네이비
  opt_color TEXT, opt_size TEXT,     -- 옵션에서 뽑은 컬러·사이즈 (리뷰 거르기용)
  order_id TEXT,
  content TEXT NOT NULL,
  rating INTEGER NOT NULL DEFAULT 5,
  created_at TEXT NOT NULL,          -- 'YYYY-MM-DD HH:MM:SS' (한국시간)
  delivered_at TEXT,
  likes INTEGER NOT NULL DEFAULT 0,
  reward INTEGER NOT NULL DEFAULT 0, -- 지급한 적립금
  reward_status TEXT NOT NULL DEFAULT 'none', -- none / pending / paid / skip
  age TEXT, weight TEXT, height TEXT,-- 연령대·몸무게·키 (선택)
  size_eval TEXT,                    -- small / fit / large (새 리뷰부터)
  color_eval TEXT,                   -- dark / same / light (새 리뷰부터)
  status TEXT NOT NULL DEFAULT 'show', -- show / hide / pending
  queen_month TEXT,                  -- 리뷰퀸 선정 월 'YYYY-MM'
  pin INTEGER,                       -- 상품 화면 '맨 위에 고정' 순서 (NULL = 고정 안 함)
  reward_note TEXT,
  video_count INTEGER NOT NULL DEFAULT 0,   -- 영상 수 (추천순 정렬용, photo_count 에 포함)                  -- 적립금 자동 판단 결과 (지급 예정·대기·제외 이유)
  sink INTEGER NOT NULL DEFAULT 0,   -- 1이면 목록 맨 아래로 (직원이 내림, 낮은 별점순 정렬은 그대로)
  photo_count INTEGER NOT NULL DEFAULT 0,
  cafe24_article_no INTEGER,         -- 카페24 게시판에서 가져온 글 번호 (네이버페이 구매평)
  updated_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_rv_c24 ON reviews(cafe24_article_no);
CREATE INDEX IF NOT EXISTS idx_rv_product ON reviews(product_no, status, created_at);
CREATE INDEX IF NOT EXISTS idx_rv_status ON reviews(status, created_at);
CREATE INDEX IF NOT EXISTS idx_rv_queen ON reviews(queen_month);

CREATE TABLE IF NOT EXISTS photos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  review_id INTEGER NOT NULL,
  seq INTEGER NOT NULL,
  r2_key TEXT NOT NULL,              -- 사진 창고(R2) 안 파일 이름
  kind TEXT NOT NULL DEFAULT 'img'   -- img / video
);
CREATE INDEX IF NOT EXISTS idx_ph_review ON photos(review_id);

CREATE TABLE IF NOT EXISTS admin_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL, who TEXT, review_id INTEGER, action TEXT, detail TEXT
);

-- 카페24 연결 정보(토큰) 등 설정값
CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT);

-- 상품 묶음: 같은 group_id 상품끼리 리뷰를 함께 보여줌 (예: 더라인 자켓·슬랙스·세트)
CREATE TABLE IF NOT EXISTS product_groups (
  product_no INTEGER PRIMARY KEY,
  group_id INTEGER NOT NULL,
  name TEXT
);
CREATE INDEX IF NOT EXISTS idx_pg_group ON product_groups (group_id);

-- 읽는 양 줄이기용 목차(인덱스) — 무료 한도(하루 500만 줄) 안에서 돌도록
CREATE INDEX IF NOT EXISTS idx_rv_member ON reviews(member_id);
CREATE INDEX IF NOT EXISTS idx_rv_reward ON reviews(reward_status);
CREATE INDEX IF NOT EXISTS idx_rv_created ON reviews(created_at);
CREATE INDEX IF NOT EXISTS idx_rv_recent ON reviews(status, sink, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_rv_best ON reviews(status, sink, rating DESC, likes DESC, video_count DESC, (photo_count - video_count) DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_rv_rating ON reviews(status, sink, rating DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ph_review_seq ON photos(review_id, seq);

-- 자주 보는 결과를 저장해 두는 칸. scope 'w' = 리뷰가 바뀌면 지움, 't' = 시간이 지나면 새로 계산
CREATE TABLE IF NOT EXISTS api_cache (k TEXT PRIMARY KEY, body TEXT NOT NULL, exp INTEGER NOT NULL, scope TEXT NOT NULL DEFAULT 'w');

-- pin 칸이 없는 기존 DB에는 한 번만: ALTER TABLE reviews ADD COLUMN pin INTEGER;
-- reward_note 칸이 없는 기존 DB에는 한 번만: ALTER TABLE reviews ADD COLUMN reward_note TEXT;
-- video_count 칸이 없는 기존 DB에는 한 번만: ALTER TABLE reviews ADD COLUMN video_count INTEGER NOT NULL DEFAULT 0;

-- 직원 계정 (대표가 관리자 화면에서 등록) / 로그인 입장권
CREATE TABLE IF NOT EXISTS staff (name TEXT PRIMARY KEY, pw TEXT NOT NULL, salt TEXT NOT NULL, created_at TEXT, last_login TEXT);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL, exp INTEGER NOT NULL);

-- 상품 화면 '컬러'·'사이즈' 선택 상자 (구매 옵션 글자에서 뽑음, src/options.js)
-- ALTER TABLE reviews ADD COLUMN opt_color TEXT; ALTER TABLE reviews ADD COLUMN opt_size TEXT;
