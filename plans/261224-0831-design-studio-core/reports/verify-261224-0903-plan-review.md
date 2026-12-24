# Kiểm tra plan design-studio-core

Ngày: 2026-12-24. Người kiểm tra: phiên điều phối. Plan do một agent planner riêng viết.

## Kết luận

Plan đạt và có thể dùng để bắt đầu Phase 01. Mọi khẳng định kỹ thuật đã kiểm lại độc lập đều đúng. Plan khớp các quyết định đã chốt: chỉ làm Design, có multiplayer, đăng nhập bằng mật khẩu mail qua SMTP AUTH kèm pin chứng chỉ, chạy Docker Compose trên server công ty, không làm plugin.

## Đã kiểm độc lập

| Khẳng định trong plan | Cách kiểm | Kết quả |
|---|---|---|
| Phiên bản: loro-crdt 1.21.2, canvaskit-wasm 0.42.0, taffy 0.17.0, yoga-layout 3.2.1 (12/2024), pdfkit 0.21.0, pdfjs-dist 6.5.438 | npm registry, crates.io | Đúng |
| Phiên bản stack: pnpm 12.30.1, turbo 2.11.17, fastify 5.12.10, drizzle-orm 0.45.4, react 19.3.1, vite 8.4.5, vitest 5.1.2, playwright 1.66.1 | npm registry | Đúng |
| Repo `minio/minio` và `AngusJohnson/Clipper2` đã bị archive | GitHub API | Đúng (cả hai `archived: true`) |
| Loro và Taffy có license MIT, còn hoạt động | GitHub API | Đúng |
| CanvasKit 0.42 có `PathBuilder`, `makeCombined`, `makeStroked`, `makeSimplified`, `MakeFromOp`, `unresolvedCodepoints`; file wasm khoảng 7,3 MB | Đọc `types/index.d.ts` và `bin/canvaskit.wasm` trong tarball npm | Đúng (7.317.345 byte) |
| Node bỏ qua `checkServerIdentity` khi chứng chỉ đã lỗi, nên phải tự kiểm hostname sau handshake | `lib/internal/tls/wrap.js` nhánh v22.x, hàm `onConnectSecure` | Đúng: chỉ gọi khi `!verifyError` |
| Mail server: cổng 587, STARTTLS, `AUTH PLAIN LOGIN`, chứng chỉ hết hạn 2025-09-23, fingerprint | Phiên điều phối tự kiểm trước đó | Khớp với phase 02 |

## Vấn đề cần lưu ý

1. Agent planner đã ghi memory riêng vào `design-studio/.claude/agent-memory/planner/`. Thư mục này nằm ngoài phạm vi được giao. Nội dung vô hại, nhưng nên đưa vào `.gitignore` hoặc xóa trước commit đầu tiên.
2. Ước lượng 158 người-tuần là con số lạc quan, và chính plan cũng tự ghi nhận điều này. Nên ước lượng lại sau Mốc 1 (P03).
3. Giả định 60fps với 10.000 node chưa có nguồn công khai nào chứng minh. P01 có cổng đo bắt buộc, cách làm này hợp lý.
4. Một số tính năng làm plan nặng thêm và đã được đưa vào câu hỏi mở: audio WebRTC, sticky note, mirror trên mobile. Người dùng muốn KISS, nên đề xuất mặc định là bỏ audio và mirror mobile, giữ sticky note.

## Câu hỏi còn mở (rút gọn từ 8 câu trong plan.md)

Đề xuất mặc định để người dùng chỉ cần xác nhận:

1. Audio trong file và mirror trên mobile: bỏ. Sticky note: giữ.
2. Máy đo 60fps: laptop phổ biến nhất của team.
3. HTTPS cho app: ưu tiên chứng chỉ IT cấp, nếu không có thì dùng tự ký và cài CA lên máy của team.
4. Font: Inter, Be Vietnam Pro, Noto Sans; thêm font sau qua thư mục `fonts`.
5. Màn hình nghiệm thu: một file UI game hiện có của team.
6. Ngưỡng khóa đăng nhập: 5 lần sai mỗi 15 phút. Cần hỏi IT ngưỡng khóa của mail server.
