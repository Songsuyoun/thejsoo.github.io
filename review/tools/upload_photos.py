"""스냅리뷰 사진 → 화면용으로 줄여서 사진 창고(Cloudflare R2)에 올리기

준비:
  pip install pillow boto3
  환경변수: R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY  (Cloudflare R2 > API 토큰에서 발급)
사용법:
  python3 upload_photos.py --keys photo_keys.csv --src "다운로드/스냅리뷰_사진백업" [--bucket jsoo-review-photos]
  - photo_keys.csv 는 migrate_snapreview.py 가 만들어 줘요.
  - 이미 올라간 사진은 건너뛰어서, 중간에 끊겨도 다시 실행하면 이어서 올라가요.
  - 원본은 건드리지 않아요. (원본 백업은 구글 드라이브에 따로 보관)
"""
import argparse, csv, io, os, sys, time, zlib, concurrent.futures as cf

MAX_W, MAX_H, QUALITY = 1200, 1600, 82


def load_bytes(path):
    d = open(path, 'rb').read()
    if d[:1] == b'\x78':  # 스냅리뷰 서버가 한 번 더 압축해 보낸 파일
        try:
            d = zlib.decompress(d)
        except zlib.error:
            pass
    return d


def shrink(data):
    from PIL import Image, ImageOps, ImageFile
    ImageFile.LOAD_TRUNCATED_IMAGES = True  # 끝이 조금 잘린 원본도 보이는 만큼 올림
    im = Image.open(io.BytesIO(data))
    im = ImageOps.exif_transpose(im).convert('RGB')
    im.thumbnail((MAX_W, MAX_H))
    out = io.BytesIO()
    im.save(out, 'JPEG', quality=QUALITY, progressive=True)
    return out.getvalue()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--keys', required=True)
    ap.add_argument('--src', required=True)
    ap.add_argument('--bucket', default='jsoo-review-photos')
    ap.add_argument('--workers', type=int, default=8)
    ap.add_argument('--max-seconds', type=int, default=0, help='이 시간(초)이 지나면 멈춤. 다시 실행하면 이어서 올라감')
    a = ap.parse_args()
    import boto3
    s3 = boto3.client('s3', endpoint_url=f"https://{os.environ['R2_ACCOUNT_ID']}.r2.cloudflarestorage.com",
                      aws_access_key_id=os.environ['R2_ACCESS_KEY_ID'], aws_secret_access_key=os.environ['R2_SECRET_ACCESS_KEY'],
                      region_name='auto')
    have = set()
    for page in s3.get_paginator('list_objects_v2').paginate(Bucket=a.bucket, Prefix='snap/'):
        for o in page.get('Contents', []):
            have.add(o['Key'])
    rows = [r for r in csv.DictReader(open(a.keys, encoding='utf-8-sig')) if r['r2_key'] not in have]
    print(f'올릴 사진 {len(rows):,}개 (이미 있는 {len(have):,}개는 건너뜀)')
    fails = []
    t0 = time.time()

    def one(r):
        if a.max_seconds and time.time() - t0 > a.max_seconds:
            return 'skip'
        p = os.path.join(a.src, r['local_file'])
        if not os.path.exists(p):
            return f"없음 {r['local_file']}"
        d = load_bytes(p)
        if r['kind'] == 'video':
            body, ctype = d, 'video/mp4'
        else:
            body, ctype = shrink(d), 'image/jpeg'
        s3.put_object(Bucket=a.bucket, Key=r['r2_key'], Body=body, ContentType=ctype, CacheControl='public, max-age=31536000, immutable')
        return None

    done = 0
    with cf.ThreadPoolExecutor(a.workers) as ex:
        for res in ex.map(lambda r: _safe(one, r), rows):
            done += 1
            if res == 'skip':
                continue
            if res:
                fails.append(res)
            if done % 500 == 0:
                print(f'{done:,} / {len(rows):,}  실패 {len(fails)}', flush=True)
    print(f'끝: {done:,}개 처리, 실패 {len(fails)}개')
    if fails:
        open('upload_fail.txt', 'w', encoding='utf-8').write('\n'.join(fails))
        print('실패 목록: upload_fail.txt (다시 실행하면 이어서 올려요)')


def _safe(fn, r):
    try:
        return fn(r)
    except Exception as e:  # noqa
        return f"오류 {r['local_file']} {e}"


if __name__ == '__main__':
    main()
