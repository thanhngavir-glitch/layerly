# Nơi để file: ổ đĩa hoặc S3

App lưu dữ liệu ở hai chỗ. PostgreSQL giữ tài khoản, danh sách file, comment và những thay đổi mới nhất của tài liệu. Phần còn lại là file: ảnh và PSD gốc, gồm cả các phiên bản cũ của PSD (`blobs/`), file gốc của hiệu ứng động đặt trên PSD (`effects/`), snapshot tài liệu (`snapshots/`), ảnh layer và ảnh xem trước (`derived/psd/`), ảnh thu nhỏ (`derived/thumbnails/`).

`STORAGE_DRIVER` chọn nơi để file:

- `local` (mặc định của server): trong `DATA_DIR`.
- `s3`: trong một bucket của AWS S3, MinIO hoặc dịch vụ tương thích. Trên máy chỉ còn file tạm và bản sao để mở lại nhanh.

Bucket luôn để private. Trình duyệt không bao giờ nhận link tới bucket: mọi lượt tải đi qua server để kiểm quyền.

## Thử trên máy bằng MinIO

```bash
brew install minio
pnpm demo
```

`pnpm demo` tự bật MinIO và lưu file vào đó, giống cách bản deploy lưu vào S3 của công ty; tắt demo thì MinIO nó đã bật cũng tắt. File của demo cũ trong `data/` được chép sang tự động. Muốn lưu ra ổ đĩa thì chạy `STORAGE_DRIVER=local pnpm demo`. Nếu cấu hình đang trỏ tới S3 khác, demo dừng lại và yêu cầu đặt rõ `STORAGE_DRIVER`, để dữ liệu thử không lẫn vào kho thật.

`pnpm minio` chạy MinIO ở nền tại `127.0.0.1:9100` (trang quản lý ở cổng 9101), tự tạo khóa ngẫu nhiên vào `.env`, và tạo bucket nếu chưa có. Dữ liệu nằm trong `.minio/`, ngoài git. Tắt bằng `pnpm minio:stop`, dữ liệu vẫn còn. Khi MinIO đang chạy, `pnpm test` chạy thêm các test với S3; nếu không, chúng được bỏ qua kèm thông báo.

MinIO ở đây **chỉ để phát triển và test**. Dự án gốc đã lưu trữ, và Homebrew sẽ tắt công thức `minio` vào 2027-02-17. App chỉ dùng API S3 thông thường, nên khi đó thay bằng dịch vụ tương thích khác là được.

## Chuẩn bị bucket thật

App không tự tạo bucket. Khi khởi động, app kiểm bucket có truy cập được không và dừng với lý do rõ ràng nếu không được.

1. Tạo bucket, chặn mọi truy cập công khai.
2. **Bật versioning.** Khi lỡ xóa hoặc ghi đè, bản cũ vẫn lấy lại được. Bản sao lưu của app không chứa ảnh, PSD gốc và file hiệu ứng, nên versioning là lớp bảo vệ duy nhất cho chúng.
3. Đặt lifecycle rule: xóa phiên bản cũ sau 30 ngày, và hủy multipart upload dở sau 7 ngày. App cũng tự hủy upload dở của nó sau 24 giờ.
4. Tạo khóa chỉ dùng được với bucket này:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:ListBucket", "s3:ListBucketMultipartUploads"],
      "Resource": "arn:aws:s3:::TEN-BUCKET"
    },
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject", "s3:AbortMultipartUpload"],
      "Resource": "arn:aws:s3:::TEN-BUCKET/*"
    }
  ]
}
```

Thiếu `s3:ListBucket` thì S3 trả 403 thay cho 404 với file không có, nên app coi đó là lỗi và không khởi động.

## Cấu hình

| Biến | Bắt buộc | Ý nghĩa |
|---|---|---|
| `STORAGE_DRIVER` | khi dùng S3 | `local` hoặc `s3` |
| `S3_BUCKET` | khi dùng S3 | Tên bucket, phải có sẵn |
| `S3_ENDPOINT` | khi không phải AWS | Ví dụ `https://s3.example.com` |
| `S3_REGION` | nên đặt với AWS | Mặc định `us-east-1` |
| `S3_PREFIX` | không | Thư mục trong bucket, khi nhiều app dùng chung |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | trừ khi máy có sẵn credential | Đặt cả hai hoặc để trống cả hai. Để trống thì dùng credential mặc định của AWS SDK, ví dụ IAM role |
| `S3_FORCE_PATH_STYLE` | với MinIO | `true` cho dịch vụ không có tên miền riêng cho từng bucket |
| `S3_CACHE_MB` | không | Dung lượng đĩa tối đa cho bản sao, mặc định 2048. `0` là không giữ |

Các biến nằm trong `.env`: ở gốc repository cho demo và lệnh trên máy dev, ở `~/.design-studio/share/.env` cho `pnpm share`, ở `infra/.env` cho Docker Compose. `pnpm share` không đọc `.env` ở gốc, nên đổi cấu hình demo không ảnh hưởng bản cả team đang dùng. Biến môi trường thật luôn thắng giá trị trong file.

## Chuyển bản đang có người dùng sang S3

Lệnh chép không xóa gì ở nguồn, chạy lại được bất cứ lúc nào và bỏ qua file đã chép. Mỗi file được đọc lại và so SHA-256 sau khi chép. Vì vậy có thể chép phần lớn dữ liệu khi app vẫn chạy, rồi chỉ dừng app ngắn ở lần chép cuối.

1. **Sao lưu:** `pnpm share:backup`.
2. **Điền cấu hình** `S3_*` vào `~/.design-studio/share/.env`, giữ nguyên `STORAGE_DRIVER=local`. Nếu chưa có file này, lệnh ở bước 3 sẽ tạo mẫu.
3. **Chép lần đầu khi app vẫn chạy:**

   ```bash
   pnpm storage:migrate --to s3 --share --dry-run
   pnpm storage:migrate --to s3 --share
   ```

4. **Dừng app:** `pnpm share:stop`.
5. **Chép phần còn lại:** chạy lại `pnpm storage:migrate --to s3 --share`.
6. **Đổi cấu hình:** đặt `STORAGE_DRIVER=s3` trong file trên.
7. **Chạy lại** `pnpm share`, rồi mở thử một file thiết kế, một ảnh và một PSD.

Giữ nguyên thư mục `data/` cũ cho tới khi chắc chắn mọi thứ ổn.

**Quay lại ổ đĩa:** dừng app, chạy `pnpm storage:migrate --to local --share`, đặt `STORAGE_DRIVER=local`, rồi chạy lại. Đừng bỏ bước chép, vì file tạo ra trong thời gian dùng S3 chỉ có ở S3. Nếu snapshot mới nhất không có ở nơi được chọn, app từ chối khởi động và nhắc chạy lệnh chép.

Với demo hoặc bản chạy tay, bỏ `--share`; lệnh dùng `DATA_DIR`. Với Docker Compose:

```bash
docker compose -f infra/docker-compose.yml run --rm app node apps/server/dist/storage-admin.js migrate --to s3
```

## Sao lưu và khôi phục khi dùng S3

`pnpm share:backup` và `infra/backup.sh` lưu database vào máy, đồng thời đẩy lên `backups/<thời điểm>/` trong cùng bucket và giữ 14 bản. Bản trên bucket có kèm snapshot tài liệu của lúc đó, vì app xóa snapshot cũ sau 24 giờ. Ảnh, PSD gốc và file hiệu ứng không được chép thêm lần nữa vì đã ở trong bucket.

Bản sao lưu nằm cùng bucket với dữ liệu, nên không bảo vệ được khi mất cả bucket hoặc lộ khóa. Hãy bật versioning, và thỉnh thoảng chép thư mục `backups/` trên máy sang nơi khác.

```bash
pnpm storage:backups --share                         # liệt kê
pnpm storage:restore latest database.dump --share    # lấy database về, trả snapshot lại chỗ cũ
```

Sau đó đưa `database.dump` vào PostgreSQL. Với bản `pnpm share`, sao lưu trạng thái hiện tại rồi dừng app trước:

```bash
PG="$(brew --prefix postgresql@17)/bin"; SHARE=~/.design-studio/share
export PGPASSWORD="$(cat "$SHARE/postgres-password")" PGHOST=127.0.0.1 PGPORT=5533 PGUSER=design_studio
"$PG/pg_ctl" -D "$SHARE/postgres" -o "-p 5533 -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$SHARE/postgres.log" -w start
"$PG/dropdb" design_studio && "$PG/createdb" design_studio
"$PG/pg_restore" --no-owner -d design_studio database.dump
"$PG/pg_ctl" -D "$SHARE/postgres" -m fast -w stop
pnpm share
```

`database.dump` có email và mật khẩu đã băm. Xóa file này sau khi dùng xong.

## Khi S3 gặp sự cố

- **Đang vẽ:** vẽ và lưu tiếp bình thường. Mỗi thay đổi được ghi vào PostgreSQL rồi mới báo đã lưu, không chờ S3. Snapshot được thử lại sau 2 giây, tăng dần tới 1 phút. Thay đổi chỉ bị dọn khỏi PostgreSQL sau khi snapshot đã ghi xong, được đọc lại và khớp.
- **Mở file:** file đang có người mở vẫn mở được. File khác phải chờ S3 trở lại, và trình duyệt tự nối lại. App không bao giờ mở tài liệu rỗng hay bản cũ chỉ vì mạng lỗi.
- **Ảnh và PSD:** bản có trong cache vẫn xem được, còn lại trả lỗi 503. Upload lớn giữ các phần đã nhận, nên thử lại không phải gửi từ đầu. PSD đang chờ xử lý tự chạy tiếp.
- **Khởi động:** app không khởi động khi chưa tới được bucket.

## Kiến trúc trong code

Mọi module dùng interface `ObjectStorage` trong `apps/server/src/storage/`, có hai bản cài là `local.ts` và `s3.ts`. Cả hai chạy chung một bộ test trong `storage.test.ts`. SDK mặc định gửi loại checksum mới mà vài dịch vụ tương thích không nhận, nên app tắt nó và gửi `Content-MD5` thay thế.

File hiệu ứng để riêng trong `effects/`, vì app xóa chúng sau 24 giờ khi không hiệu ứng nào còn dùng. Ảnh trong `blobs/` có thể thuộc về một file thiết kế nên không bao giờ bị xóa. Khi lưu trên ổ đĩa, bản sao lưu gồm toàn bộ `DATA_DIR` trừ `derived/`, nên có cả `effects/`.

Đã kiểm với MinIO `2025-10-15`. Chưa kiểm với AWS S3 thật và các dịch vụ khác.
