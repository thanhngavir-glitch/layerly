---
title: "Phase 03: Editor dùng được (bản đầu cho team)"
status: todo
effort: 11pw
depends_on: [phase-01, phase-02]
---

# Phase 03: Editor dùng được (bản đầu cho team)

## Context

Kết thúc phase này team có bản dùng được sớm: đăng nhập, tạo file, vẽ frame và hình cơ bản, sửa cùng nhau realtime, thấy cursor và selection của nhau, undo riêng, file tự lưu. Các phase sau chỉ thêm tính năng vào khung này qua thư mục `apps/web/src/features/<tên>`.

## Requirements

- [x] Trang đăng nhập và danh sách file tối thiểu (tạo, mở, đổi tên, xóa).
- [x] Bố cục editor: thanh trái (File, Tools), panel Pages (tìm, thêm, đổi tên, xóa page) và Layers dạng cây (icon theo loại, khóa/ẩn từng dòng, kéo thả đổi thứ tự và cha), toolbar nổi ở đáy, panel phải có avatar, tab Design, menu zoom.
- [x] `packages/engine/editor`: tool state machine, selection (click, shift, marquee, chọn sâu bằng ⌘/Ctrl), handle transform (move, resize, rotate), command bus, phím tắt, camera.
- [x] Tool: Move V, Hand H, Scale K, Frame F, Section ⇧S, Rectangle R, Line L, Arrow ⇧L, Ellipse O, Polygon, Star.
- [x] Panel Design: X/Y, W/H, khóa tỷ lệ, rotation, xoay 90°, lật ngang/dọc, clip content, corner radius chung, một fill solid, một stroke solid có weight.
- [x] Lệnh: undo/redo, copy/paste/duplicate/delete/select all trong app, group/ungroup/frame selection, bring to front/send to back, rename, show/hide, lock/unlock, flip.
- [x] Menu chính (khung đủ các menu ở mục 8, mục chưa làm thì ẩn bằng feature flag), menu chuột phải, command palette ⌘K, bảng phím tắt (Help), Preferences (theme sáng/tối, keyboard layout, tùy chọn zoom/pan), color profile, View: memory usage, ẩn UI, zoom in/out/100%/fit/selection, chuyển page/frame.
- [ ] Presence: avatar người trong file, cursor có tên và màu, viền selection của người khác (qua `EphemeralStore`).
- [x] Trạng thái kết nối và lưu ("Đã lưu", "Đang đồng bộ", "Mất kết nối").
- [x] Tài khoản app, tự đăng ký (đổi 2026-12-24 14:49, thay mô hình link mời lúc 14:28 và đăng nhập SMTP của P02; chi tiết ở `architecture.md` mục 7):
  - Trang Sign up gồm tên, email bất kỳ (chỉ kiểm định dạng) và mật khẩu tối thiểu 8 ký tự. Đăng ký xong là vào luôn.
  - Đăng nhập bằng email + mật khẩu.
  - Người đăng ký đầu tiên trên một bản cài thành admin. Hai người đăng ký đồng thời trên DB trống không thể cùng thành admin.
  - `ALLOW_SIGNUP` (mặc định `true`) để tắt đăng ký mở. `ALLOWED_EMAIL_DOMAINS` tùy chọn, mặc định trống, nghĩa là mọi domain.
  - Người dùng tự đổi mật khẩu trong menu tài khoản.
  - Trang Admin tối thiểu theo `docs/design-guidelines.md`:
    - danh sách người dùng;
    - khóa/mở: khóa thì hủy session và đóng socket;
    - đặt lại mật khẩu: link dùng một lần, hết hạn sau 24 giờ, admin copy gửi qua chat;
    - cấp/thu quyền admin, không thu được quyền của admin cuối cùng.
  - CLI `pnpm admin:create <email>`: cấp quyền admin cho email đã có; nếu chưa có thì tạo user admin và in link đặt mật khẩu.
  - Mật khẩu băm bằng `crypto.scrypt` (N=2^17, r=8, p=1, `maxmem` 256 MiB, salt riêng), tối đa 4 phép băm đồng thời, so sánh bằng `timingSafeEqual`. Không thêm dependency native.
  - Giữ từ P02: session token 32 byte (DB chỉ lưu SHA-256), cookie `HttpOnly`/`Secure`/`Lax`, redact mật khẩu trong log.
  - Rate limit: đăng nhập theo email và IP (tính cả in-flight); đăng ký theo IP.
  - Demo, chỉ khi `NODE_ENV=development`: `pnpm demo` tạo 2–3 tài khoản demo và in mật khẩu ra terminal; giữ `DEMO_AUTO_LOGIN`.
  - Bỏ: module SMTP probe, mọi biến `MAIL_*`, phần fingerprint và chứng chỉ mail trong tài liệu triển khai và file cấu hình mẫu của `infra/`, chế độ `DEV_LOGIN`. Không làm link mời.

## Files / modules sở hữu

- `apps/web/src/{app,auth,files,editor}/**` (shell, panel, toolbar, menu, trang đăng nhập, trang Sign up, trang đặt lại mật khẩu, menu tài khoản).
- `apps/web/src/admin/**` (trang Admin).
- `apps/server/src/modules/auth/**` (viết lại: đăng ký, đăng nhập, link đặt lại, scrypt; xóa probe SMTP và `DEV_LOGIN`), `apps/server/src/config.ts` (biến mới, bỏ `MAIL_*` và `DEV_LOGIN`), `apps/server/src/modules/admin/**`, `apps/server/src/cli/**` (`admin:create`, `demo`).
- Tài liệu triển khai và file cấu hình mẫu trong `infra/`: chỉ sửa phần đăng nhập.
- `apps/web/src/features/{shapes-basic,presence}/**`.
- `packages/engine/editor/**`.
- `apps/web/src/ui/**`: component UI dùng chung của app (input số, color picker, menu, panel section). Không tách package riêng.

## Implementation steps

1. Shell React: layout, routing (login, files, editor), zustand cho state UI. Panel đọc dữ liệu đã resolve từ scene và giá trị gốc từ `DocumentStore`.
2. Cơ chế `features/*/index.ts` nạp bằng `import.meta.glob`: mỗi feature khai báo tool, command, menu item, mục panel, phím tắt.
3. Editor core: hit test bằng spatial index + path contains, selection, handle, snapping chưa có (P05).
4. Tool hình cơ bản, Frame và Section, panel Design tối thiểu.
5. Layers panel với cây ảo hóa (hàng nghìn dòng), kéo thả reparent bằng `move` của Loro tree.
6. Presence: cursor gửi tối đa 20 lần/giây, selection, viewport. Vẽ qua `setOverlay`.
7. Bộ icon riêng của app, không dùng icon của Figma.
8. Tài khoản app:
   - Migration: thêm vào `users` các cột `role`, `password_hash`, `password_set_at`; tạo bảng `auth_links` (chỉ dùng cho reset). Cột `disabled` đã có từ P02.
   - Viết lại `modules/auth` theo `architecture.md` mục 7, rồi xóa probe SMTP, cấu hình `MAIL_*` và `DEV_LOGIN`.
   - Route: đăng ký, đăng nhập, đăng xuất, đổi mật khẩu, đặt mật khẩu qua link reset. Route chỉ cho admin: liệt kê, khóa/mở, tạo link reset, cấp/thu admin. `GET /api/config` trả thêm `allowSignup`.
   - Đăng ký: kiểm `ALLOW_SIGNUP`, rate limit theo IP, định dạng email, domain nếu có `ALLOWED_EMAIL_DOMAINS`, trùng email. Rồi băm mật khẩu, và trong một transaction có `pg_advisory_xact_lock`: tạo user, gán `admin` nếu chưa có admin nào, tạo session.
   - Trang Sign up, trang đăng nhập (link sang Sign up khi `allowSignup`), menu tài khoản, trang Admin theo design guidelines. CLI `admin:create` và `demo`.
   - User đã tạo ở P02 (qua lần đăng nhập SMTP) chưa có mật khẩu và không đăng ký lại được bằng email cũ. Admin tạo link reset cho từng người. Không cho Sign up "nhận" tài khoản chưa có mật khẩu, vì như vậy ai cũng chiếm được tài khoản theo email.

## Verification

- Playwright (Chromium, Firefox, WebKit): đăng nhập bằng tài khoản app, tạo file, vẽ frame, rect, ellipse, line, arrow, polygon, star, đổi màu, resize, xoay, group, reload trang, mọi thứ còn nguyên.
- Playwright hai context: A vẽ, B thấy trong dưới 150 ms. A thấy cursor và selection của B. A undo chỉ mất thao tác của A.
- Unit: mỗi command có test áp lên `DocumentStore` và undo về trạng thái cũ.
- Phím tắt: bảng phím tắt khớp với registry (test sinh tự động từ registry).
- Layers panel 10.000 dòng cuộn mượt (đo p95 frame).
- Tài khoản app (tích hợp server với Postgres thật, cộng Playwright cho luồng UI):
  - Luồng chính: Sign up (tên, email, mật khẩu) → vào thẳng danh sách file → đăng xuất → đăng nhập lại được.
  - Người đăng ký đầu tiên trên DB trống là admin, người thứ hai là member. Hai request đăng ký đồng thời trên DB trống cho đúng một admin.
  - Email sai định dạng bị từ chối. Email đã có (khác hoa thường hoặc có khoảng trắng) bị từ chối. Mật khẩu dưới 8 ký tự bị từ chối.
  - `ALLOW_SIGNUP=false`: trang Sign up ẩn, route đăng ký trả 403, người đã có tài khoản vẫn đăng nhập được.
  - Rate limit đăng ký: request thứ 6 từ một IP trong một giờ bị chặn.
  - Reset: admin tạo link đặt lại, người dùng đặt mật khẩu mới. Mật khẩu cũ không dùng được nữa, session cũ bị hủy.
  - Link reset quá 24 giờ bị từ chối. Link dùng lần hai bị từ chối. Tạo link mới thì link cũ hết hiệu lực.
  - Cấp/thu quyền admin có hiệu lực ngay ở request kế tiếp. Thu quyền admin cuối cùng bị từ chối.
  - Đổi mật khẩu trong menu tài khoản: sai mật khẩu hiện tại thì bị từ chối. Đúng thì các session khác bị hủy, session hiện tại được giữ.
  - Khóa user đang mở file: request kế tiếp nhận 401, socket bị đóng, đăng nhập lại bị từ chối. Mở khóa thì đăng nhập lại được.
  - Member gọi API admin nhận 403.
  - `ALLOWED_EMAIL_DOMAINS` có đặt thì đăng ký bằng email ngoài domain bị từ chối. Để trống thì mọi domain đều được.
  - Mật khẩu không lộ: chạy mọi nhánh (đăng ký, đặt lại, đổi, đăng nhập đúng, sai, bị rate limit) với một mật khẩu đánh dấu, rồi tìm chuỗi đó trong toàn bộ log, response và dump DB. Không được thấy. Trong DB chỉ có chuỗi dạng `scrypt$...`.
  - Rate limit: lần sai thứ 6 của một email trong 15 phút bị chặn. 10 request sai gửi song song cho cùng email chỉ có tối đa 5 lần được kiểm mật khẩu.
  - Email không tồn tại và mật khẩu sai trả cùng một thông báo lỗi.
  - CLI: `pnpm admin:create a@example.com` trên DB trống in ra một link; mở link, đặt mật khẩu xong thì đăng nhập được với vai trò admin. Chạy với email của một member thì người đó thành admin.
  - Demo: `pnpm demo` và `DEMO_AUTO_LOGIN=1` từ chối chạy khi `NODE_ENV` khác `development`.
  - Không còn mã hay cấu hình SMTP, `DEV_LOGIN` hay link mời: tìm `MAIL_`, `smtp`, `DEV_LOGIN`, `INVITE_TTL` trong `apps/` (trừ `dist/`) và `infra/` không ra kết quả.

## Acceptance criteria

- Bản dùng được sớm: 2–5 người trong team cùng vẽ trên một file, thấy nhau, file tự lưu và mở lại được (AC2 phần cơ bản).
- Mỗi người trong team tự đăng ký và đăng nhập được. Người cài là admin, khóa/mở, đặt lại mật khẩu và cấp quyền admin được trên trang Admin (AC8).
- Mỗi tool, panel, menu ở bảng phủ tính năng gán cho P03 đều hoạt động (AC6).

## Risks

| Rủi ro | Khả năng × tác động | Giảm thiểu |
|---|---|---|
| React re-render panel làm tụt frame canvas | Trung bình × Trung bình | Canvas vẽ theo `requestAnimationFrame` độc lập React. Panel subscribe theo selector |
| Phím tắt xung đột giữa trình duyệt và hệ điều hành (⌘K, ⇧⌘K) | Trung bình × Thấp | Chặn mặc định khi canvas đang focus, ghi danh sách phím không chặn được |
| Kéo thả reparent đồng thời tạo trạng thái lạ | Thấp × Trung bình | Loro tree tự chặn chu trình. Có test hai người reparent chéo |
| Ai truy cập được server đều tự tạo được tài khoản | Chắc chắn × Thấp (mạng nội bộ) | Chấp nhận được vì app chạy trong mạng nội bộ. Nếu mở ra Internet thì đặt `ALLOW_SIGNUP=false`. Có thể giới hạn domain bằng `ALLOWED_EMAIL_DOMAINS`. Admin khóa tài khoản lạ trên trang Admin |
| Trên bản cài mới, người không mong muốn đăng ký trước và thành admin | Thấp × Trung bình | `infra/README.md` ghi: đăng ký tài khoản admin ngay sau khi cài. Sửa bằng `pnpm admin:create` rồi thu quyền trên trang Admin |
| Trang Sign up lộ email nào đã có tài khoản | Chắc chắn × Thấp | Chấp nhận trong mạng nội bộ. Rate limit đăng ký theo IP. Đăng nhập vẫn trả lỗi chung chung |
| Link đặt lại bị lộ trong kênh chat | Thấp × Trung bình | Dùng một lần, hết hạn sau 24 giờ, tạo link mới thì link cũ hết hiệu lực |
| Người dùng quên mật khẩu khi admin vắng mặt | Trung bình × Thấp | Nên có ít nhất hai admin. CLI `admin:create` chạy được trên server khi không còn admin nào |
| scrypt (khoảng 128 MiB mỗi phép) làm tăng RAM khi nhiều người đăng nhập cùng lúc | Thấp × Trung bình | Giới hạn 4 phép đồng thời. Rate limit chặn dò mật khẩu |

## Rollback

Phần lớn là code client. Revert commit và deploy lại image. Không đổi định dạng tài liệu, trừ khi có migration `schemaVersion` (khi đó giữ code đọc được version cũ).
