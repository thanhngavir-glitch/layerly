# Vận hành design-studio

## Cài đặt

Trên máy chủ có Docker Engine và Compose plugin, sao chép `.env.example` thành `.env`, đổi `POSTGRES_PASSWORD`, tạo chứng chỉ HTTPS cho app, rồi chạy `docker compose -f infra/docker-compose.yml up -d --build`. App phục vụ HTTPS ở cổng `APP_PORT` và kiểm tra `GET /healthz`.

`TLS_CERT_FILE` và `TLS_KEY_FILE` là đường dẫn trong container. Hai file được mount read-only qua service `app`. App từ chối khởi động ở production nếu thiếu chúng.

`MAIL_PROBE_TIMEOUT_MS` đặt deadline tổng của mỗi probe SMTP, `LOGIN_EMAIL_MAX`, `LOGIN_IP_MAX` và `LOGIN_WINDOW_MINUTES` đặt giới hạn đăng nhập. `SNAPSHOT_RETENTION_HOURS` mặc định là 24 giờ. Khi đặt `APP_ORIGIN`, websocket `/sync` chỉ nhận Origin khớp chính xác giá trị này.

## Đăng nhập và TLS mail

Đăng nhập dùng SMTP submission STARTTLS ở `MAIL_SMTP_HOST:587`, chỉ cho các miền trong `ALLOWED_EMAIL_DOMAINS`. Mật khẩu mail không được lưu. `MAIL_TLS_FINGERPRINT` để trống sẽ dùng CA và hạn chứng chỉ chuẩn. Khi pin fingerprint, app vẫn kiểm hostname và bỏ qua CA/hạn dùng để hỗ trợ chứng chỉ đã hết hạn. Không đặt chế độ tắt kiểm tra.

Thông tin máy chủ được kiểm chứng cho môi trường the company hiện tại là `mail.example.com:587`, chứng chỉ CN `mail.example.com`, fingerprint SHA-256 `<SHA-256 fingerprint>`. Đây là dữ liệu vận hành, không nằm trong mã nguồn. Lấy fingerprint mới sau khi chứng chỉ đổi bằng `openssl s_client -starttls smtp -connect mail.example.com:587 -servername mail.example.com </dev/null 2>/dev/null | openssl x509 -noout -fingerprint -sha256`. Log app ghi fingerprint server trình ra khi pin sai. Cập nhật `MAIL_TLS_FINGERPRINT` rồi restart app. Probe vận hành chỉ kiểm tra STARTTLS rồi QUIT, không gửi AUTH.

## Backup và restore

`backup.sh` chạy `pg_dump -Fc` trước rồi tar thư mục `DATA_DIR`. Mỗi thư mục backup giữ 14 bản gần nhất. PSD `derived/` được loại khỏi tar vì sinh lại được từ blob gốc.

```sh
DATABASE_URL='postgres://design_studio:...@localhost:5433/design_studio' DATA_DIR=/var/lib/design-studio BACKUP_DIR=/var/backups/design-studio ./infra/backup.sh
createdb design_studio_restore
pg_restore --clean --if-exists --dbname=design_studio_restore /var/backups/design-studio/<stamp>/database.dump
tar -xf /var/backups/design-studio/<stamp>/files.tar -C /var/lib/design-studio-restore
```

## Nâng cấp và rollback

Chạy backup trước mỗi nâng cấp, build image mới rồi `docker compose up -d`. Migration chạy khi app khởi động. Rollback là chạy lại tag image cũ. Nếu migration không tương thích ngược, restore dump gần nhất vào database mới trước khi trỏ app vào đó.

Chưa build image thật trong Phase 02 vì môi trường thực thi không có Docker. Dockerfile và Compose đã được đọc kiểm tra, service được giới hạn ở `app` và `postgres`, volume gồm `postgres-data` và `app-data`.
