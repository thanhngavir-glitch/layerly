---
title: "Phase 02: Server, đăng nhập, sync realtime, triển khai"
status: done
effort: 6pw
depends_on: [phase-01]
---

# Phase 02: Server, đăng nhập, sync realtime, triển khai

> **Ghi chú (2026-12-24 14:28):** phần đăng nhập SMTP đã được thay bằng tài khoản app, xem phase 03 (mục "Tài khoản app") và `architecture.md` mục 7. Checklist, verification và rủi ro về mail server bên dưới giữ nguyên như lúc hoàn thành, để lưu lịch sử. Phần sync, lưu bền, triển khai và backup vẫn có hiệu lực.

## Context

Phase này đưa tài liệu lên server: đăng nhập bằng email công ty, phòng sync realtime, lưu bền, và một file Docker Compose để cài lên server công ty. Có thể làm song song với phần renderer của phase 01 khi `packages/document` đã xong. Kiến trúc: `architecture.md` mục 6, 7, 8.

Thông tin mail server do người dùng cung cấp và kiểm chứng (ghi vào `infra/README.md`, không đưa vào code):

- SMTP submission cổng 587 (Postfix) mở, sau STARTTLS quảng bá `AUTH PLAIN LOGIN`. IMAP không truy cập được từ ngoài.
- Chứng chỉ hiện tại: CN=mail.example.com, issuer Let's Encrypt E5, hết hạn 2025-09-23. SHA-256 fingerprint `<SHA-256 fingerprint>`.
- Người dùng đã chốt: admin tin riêng chứng chỉ này bằng fingerprint, không chờ IT gia hạn.
- `MAIL_SMTP_HOST` phải là tên có trong chứng chỉ (`mail.example.com`), vì bước kiểm hostname vẫn chạy.

## Requirements

- [x] Fastify phục vụ HTTPS bằng `TLS_CERT_FILE`/`TLS_KEY_FILE`, phục vụ luôn bản build của `apps/web`.
- [x] Postgres + Drizzle: bảng `users` (email, tên, `disabled`), `sessions`, `files`, `doc_updates`, `doc_snapshots`.
- [x] Đăng nhập theo `architecture.md` mục 7, gói trong `apps/server/src/modules/auth/` (một bước nhỏ, không có adapter khác).
- [x] REST tối thiểu: đăng nhập, đăng xuất, `me`, tạo/liệt kê/đổi tên/xóa file, `GET /api/config` trả feature flag (`architecture.md` mục 2).
- [x] Migration `schemaVersion` của tài liệu chạy ở server khi mở phòng, trước `join` đầu tiên (`architecture.md` mục 4).
- [x] Phòng sync theo `architecture.md` mục 6: join, sync, update, ack sau khi ghi bền, presence, nén snapshot.
- [x] Hàm `roleFor(user, file)` trong `apps/server/src/modules/permissions/` là chỗ duy nhất quyết định quyền. Ở phase này mọi user đăng nhập là `editor`. P13 thay bằng mô hình quyền thật. Socket từ chối `update` nếu role là `viewer`.
- [x] Client sync trong `packages/document/sync/`: kết nối, gửi update gom theo frame, reconnect với backoff, gửi lại update chưa ack.
- [x] `infra/docker-compose.yml` (`app`, `postgres`), `Dockerfile`, `.env.example`, `backup.sh`, `infra/README.md` (cài đặt, cấu hình, backup, restore, nâng cấp, rollback).

## Files / modules sở hữu

- `apps/server/**` (gồm `src/modules/auth`, `src/modules/files`, `src/sync`, `src/db`).
- `packages/document/sync/**` (codec giao thức và client).
- `infra/docker-compose.yml` (thêm service `app` vào file P01 đã tạo), `infra/Dockerfile`, `infra/.env.example`, `infra/backup.sh`, `infra/README.md`.

## Implementation steps

1. Fastify + HTTPS + pino với `redact` cho `password` và cookie. Route đăng nhập không log body.
2. Probe SMTP trên `node:net` + `node:tls`: EHLO, STARTTLS, kiểm chứng chỉ, EHLO, `AUTH PLAIN` (hoặc `LOGIN`), `QUIT`. Timeout 10 s.
3. Kiểm chứng chỉ: không có `MAIL_TLS_FINGERPRINT` thì `rejectUnauthorized: true`. Có thì `rejectUnauthorized: false`, sau handshake gọi `tls.checkServerIdentity(MAIL_SMTP_HOST, cert)` và so `cert.fingerprint256` với giá trị đã chuẩn hóa. Sai thì đóng socket trước khi gửi mật khẩu, log mức `error` kèm fingerprint server đang trình ra.
4. Allowlist domain, bộ đếm đăng nhập sai theo email và IP, tạo user lần đầu, từ chối user `disabled`, tạo session cookie.
5. Phòng sync: nạp snapshot + update, kiểm quyền, `doc.import`, ghi `doc_updates` trong transaction, ack, broadcast, nén định kỳ. Snapshot ghi ra `DATA_DIR`.
6. Client sync và tích hợp vào `DocumentStore` (update remote đi qua `importRemote`).
7. Docker: image nhiều tầng (build web, build server, runtime Node 22), healthcheck `/healthz`. `backup.sh`: `pg_dump -Fc` + `tar` thư mục dữ liệu, giữ 14 bản.

## Verification

- Probe SMTP, test với server SMTP giả trong test (chứng chỉ tự sinh khi chạy test):
  - Đúng mật khẩu (235) thì đăng nhập được. Sai (535) thì báo sai mật khẩu.
  - Pin khớp, kể cả chứng chỉ đã hết hạn, thì cho qua.
  - Pin sai thì từ chối với lỗi TLS riêng, log có fingerprint server trình ra, server giả không nhận được lệnh AUTH.
  - Hostname không khớp chứng chỉ thì từ chối, kể cả khi pin khớp.
  - Không pin mà chứng chỉ hết hạn thì từ chối.
  - Server giả không bao giờ nhận `MAIL FROM`. Luôn nhận `QUIT`.
- Mật khẩu không lộ: chạy mọi nhánh (đúng, sai, lỗi TLS, timeout, bị chặn rate limit) với một mật khẩu đánh dấu, rồi tìm chuỗi đó trong toàn bộ log, response và dump DB. Không được thấy.
- Rate limit: lần sai thứ 6 của một email trong 15 phút bị chặn mà không chạm server SMTP giả. Domain ngoài allowlist bị chặn mà không chạm server.
- Cookie có `HttpOnly`, `Secure`, `SameSite=Lax`. Session hết hạn đúng `SESSION_TTL_DAYS`. User `disabled` bị từ chối.
- Sync: 5 client giả lập sửa ngẫu nhiên 10 phút qua server thật, sau đó mọi client và bản trên server cùng JSON. Kill server giữa chừng: mọi update đã ack vẫn còn sau khi khởi động lại.
- Viewer gửi `update` bị từ chối, tài liệu không đổi.
- Độ trễ: đo từ commit ở client A tới khi áp ở client B qua LAN, p95 dưới 150 ms.
- Triển khai: trên một VM sạch, làm theo `infra/README.md` từ đầu tới đăng nhập được. Chạy `backup.sh` trong lúc script 5 client đang sửa và đang nén snapshot, xóa volume, restore, mọi file mở được và mọi update đã ack trước lúc `pg_dump` còn đủ.

## Acceptance criteria

- Team cài được app trên server công ty bằng `docker compose up -d`, đăng nhập bằng email công ty (AC8).
- Hai trình duyệt mở cùng file thấy thay đổi của nhau trong dưới 150 ms p95 trong LAN, không mất dữ liệu khi server restart (AC2, AC4).

## Risks

| Rủi ro | Khả năng × tác động | Giảm thiểu |
|---|---|---|
| IT gia hạn chứng chỉ mail (Let's Encrypt thường tạo key mới), fingerprint không còn khớp, toàn bộ đăng nhập lỗi | Cao × Cao | Log lỗi ghi rõ fingerprint mới mà server trình ra. Người dùng thấy thông báo "báo admin", không thấy "sai mật khẩu". `infra/README.md` có các bước: lấy fingerprint từ log, sửa `.env`, restart |
| App nhận mật khẩu mail của nhân viên | Chắc chắn × Cao | Chỉ HTTPS, server không khởi động nếu thiếu chứng chỉ. Không lưu, không log, có test. Rate limit chống dò mật khẩu |
| Bộ đếm sai của app lỏng hơn chính sách khóa hộp thư của mail server, làm khóa hộp thư người khác | Thấp × Trung bình | Giữ 5 lần sai/15 phút mỗi email, cấu hình được. Việc cần làm trước go-live: hỏi IT ngưỡng khóa của mail server, chỉnh nếu ngưỡng đó thấp hơn |
| Chứng chỉ HTTPS cho app: dùng tự ký thì trình duyệt cảnh báo | Trung bình × Trung bình | Đã chốt: ưu tiên chứng chỉ IT cấp. Nếu không có thì dùng chứng chỉ tự ký và cài CA lên máy của team; `infra/README.md` có hướng dẫn |

## Rollback

- Trước khi có người dùng: revert commit.
- Sau khi đã cài: quay về tag image cũ (`docker compose up -d` với tag cũ). Nếu migration không tương thích ngược thì restore bản `backup.sh` mới nhất. Migration chỉ thêm, không xóa cột trong cùng một lần phát hành.
