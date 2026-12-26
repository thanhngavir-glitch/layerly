---
title: "design-studio: lõi Design editor + multiplayer"
description: "Web app thiết kế realtime cho team nội bộ, tính năng tương đương Figma Design, TS/React + Loro + CanvasKit + Taffy, Docker Compose trên server công ty."
status: pending
priority: P1
effort: 168pw
branch: main
tags: [design-editor, multiplayer, crdt, canvaskit, self-host, psd]
created: 2026-12-24
---

# design-studio: lõi Design editor + multiplayer

## Overview

Web app thiết kế cho team dùng nội bộ: vẽ, sửa cùng nhau realtime, lưu file, với đủ tính năng Figma Design đã chốt trong báo cáo brainstorm (`plans/reports/brainstorm-261224-0815-figma-equivalent-web-app.md`, mục 3, 8, 10). Theo KISS: một tiến trình Node, một Postgres, một volume file, bốn package. Bản dùng được sớm xong sau P03. Ngay sau đó là kho PSD tối thiểu (P16) và trang mở PSD để export (P17), vì người dùng ưu tiên. Các tính năng thiết kế còn lại thêm dần theo thứ tự.

- Kiến trúc, giao thức sync, đăng nhập, vận hành, lựa chọn kỹ thuật kèm nguồn: [architecture.md](./architecture.md)
- Tính năng nào nằm ở phase nào, cái gì bị loại trừ: [feature-coverage.md](./feature-coverage.md)

## Quyết định đã chốt

| Mục | Chốt |
|---|---|
| Phạm vi | Chỉ Figma Design. Không Dev Mode, FigJam, Slides, Sites, Buzz, Make, Motion, AI, `.fig`, billing/SSO |
| Stack | TypeScript/React, Rust/WASM cho layout. Loro (CRDT) + server tự viết, CanvasKit sau interface Renderer, Taffy, path ops của Skia, Postgres + volume file |
| Plugin API | Để sau, ngoài plan này. Seam rẻ: thư mục `features/*` và `DocumentStore.transact` |
| Đăng nhập | Tự đăng ký tài khoản của app (đổi 2026-12-24 14:49): Sign up bằng tên, email bất kỳ, mật khẩu tối thiểu 8 ký tự, vào luôn. Người đăng ký đầu tiên là admin. Trang Admin khóa/mở, đặt lại mật khẩu (link 24 giờ), cấp/thu admin. `ALLOW_SIGNUP` (mặc định `true`) để tắt đăng ký. Mật khẩu băm bằng scrypt. App không gửi mail. Chi tiết ở `architecture.md` mục 7, làm ở P03 |
| Đăng nhập (đã thay thế lúc 14:49) | ~~Tài khoản riêng của app (2026-12-24 14:28): admin tạo người dùng và gửi link mời dùng một lần qua chat, người dùng tự đặt mật khẩu, admin reset và khóa/mở trên trang Admin~~. Chưa triển khai. Được thay bằng tự đăng ký |
| Đăng nhập (đã thay thế) | ~~Email công ty + mật khẩu mail, kiểm bằng SMTP AUTH (587, STARTTLS), không lưu mật khẩu, giới hạn đăng nhập sai, fingerprint chứng chỉ mail trong `.env`~~. Đã làm ở P02, được thay bằng tài khoản app lúc 2026-12-24 14:28 |
| PSD | Kho PSD tối thiểu làm trước, rồi trang viewer chỉ đọc để export. Thiết kế vẫn làm bằng Photoshop. Không tạo file thiết kế CRDT từ PSD. Tag, tìm theo layer, lịch sử, kéo vào file thiết kế, xuất ngược PSD: để sau |
| Triển khai | Docker Compose (app + Postgres + volume) trên server công ty, HTTPS do app tự phục vụ, `backup.sh` |
| Giao diện | Người dùng đã duyệt ngày 2026-12-24. Chuẩn giao diện cho mọi phase có UI là `docs/design-guidelines.md`, tokens trong `design/prototype/assets/css/tokens.css` và prototype `design/prototype/` (bố cục, phím tắt, trạng thái panel, màu kiểu Figma, không neon) |

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Phase 01: Nền móng: repo, document model, renderer](./phase-01-foundation.md) | Done |
| 2 | [Phase 02: Server, đăng nhập, sync realtime, triển khai](./phase-02-server-sync-deploy.md) | Done |
| 3 | [Phase 03: Editor dùng được (bản đầu cho team)](./phase-03-editor-mvp.md) | Pending |
| 16 | [Phase 16: Kho PSD tối thiểu](./phase-16-psd-vault.md) | Pending |
| 17 | [Phase 17: Mở PSD để export](./phase-17-psd-export-viewer.md) | Pending |
| 18 | [Phase 18: PSD tự đồng bộ giữa kho và máy mọi người](./phase-18-psd-two-way-sync.md) | Done |
| 19 | [Phase 19: Vai trò, góp ý và chọn phiên bản PSD](./phase-19-roles-and-reviews.md) | Done |
| 20 | [Phase 20: Lưu file thiết kế vào PSD](./phase-20-save-design-to-psd.md) | In progress |
| 4 | [Phase 04: Fill, stroke, effect, mask](./phase-04-appearance.md) | Pending |
| 5 | [Phase 05: Độ chính xác, constraints, sắp xếp](./phase-05-precision-arrange.md) | Pending |
| 6 | [Phase 06: Vector network, pen, boolean](./phase-06-vector-boolean.md) | Pending |
| 7 | [Phase 07: Text](./phase-07-text.md) | Pending |
| 8 | [Phase 08: Ảnh, video, import, export, clipboard](./phase-08-media-import-export.md) | Pending |
| 9 | [Phase 09: Auto layout và grid layout](./phase-09-auto-layout.md) | Pending |
| 10 | [Phase 10: Components, variants, instances](./phase-10-components.md) | In progress |
| 11 | [Phase 11: Styles, variables, thư viện dùng chung](./phase-11-styles-variables-libraries.md) | Pending |
| 12 | [Phase 12: Comment, theo dõi, version history, branching](./phase-12-collaboration-history.md) | Pending |
| 13 | [Phase 13: Team, project, trình duyệt file, quyền, chia sẻ](./phase-13-workspace-sharing.md) | Pending |
| 14 | [Phase 14: Prototype và trình chiếu](./phase-14-prototype.md) | Pending |
| 15 | [Phase 15: Nghiệm thu](./phase-15-acceptance.md) | Pending |

## Thứ tự và phụ thuộc

```
Mốc 1 (bản dùng được sớm):  P01 -> P02 -> P03
Mốc 2 (PSD, ưu tiên):        P03 -> P16 -> P17
Nhánh thiết kế:              P03 -> P04 -> {P06, P07} -> P08
                             P03 -> P05
                             {P05, P07} -> P09 -> P10 -> P11 -> P14 (P14 cũng cần P08)
Nhánh cộng tác:              P03 -> P12
                             P03 -> P13 -> P11
Kết thúc:                    tất cả -> P15
```

| Phase | Cần xong trước | Chạy song song được với |
|---|---|---|
| P01 | — | P02 bắt đầu khi `packages/document` xong |
| P02 | P01 (`packages/document`) | Phần renderer của P01 |
| P03 | P01, P02 | — |
| P16 | P02, P03 (tự làm bảng `projects` tối thiểu và endpoint blob; P13 và P08 dùng lại) | Ưu tiên chạy ngay sau P03; song song được với P04, P05 |
| P17 | P01, P03, P16 | P04–P07 |
| P04, P05 | P03 | Nhau, P12, P13, P16 |
| P06, P07 | P04 | Nhau, P05, P12, P13 |
| P08 | P06, P07, P16 (blob), P17 (component export) | P09 |
| P09 | P05, P07 | P08 |
| P10 | P09 | P12, P13 |
| P11 | P10, P13 | P12 |
| P12 | P03 | Nhánh thiết kế, P13 |
| P13 | P03, P16 (bảng `projects`) | Nhánh thiết kế, P12 |
| P14 | P08, P09, P10, P11 | — |
| P15 | Tất cả | — |

Quy tắc sở hữu file: mỗi phase ghi rõ thư mục nó sở hữu. Tính năng mới đặt trong `apps/web/src/features/<tên>` và `apps/server/src/modules/<tên>`, nên phase song song không sửa cùng file. Migration DB sinh theo thứ tự merge; phase merge sau rebase rồi sinh lại (`architecture.md` mục 2).

Ước lượng 168 người-tuần (155 cũ, trừ audio và mirror, cộng 7 cho P16 và 5 cho P17, cộng 1 cho tài khoản app tự đăng ký ở P03). Phần 1 gồm đăng ký, đăng nhập và link đặt lại khoảng 0,4, trang Admin và menu tài khoản khoảng 0,3, CLI, test và gỡ mã SMTP/`DEV_LOGIN` khoảng 0,3. Mô hình link mời (14:28) từng ước 1,5; tự đăng ký bỏ được luồng mời nên giảm 0,5. Bỏ SMTP không làm giảm ước lượng, vì P02 đã xong và công sức đó đã bỏ ra. Tổng này tương đương khoảng 8–10 tháng với 4–5 kỹ sư nếu chạy song song hai nhánh. Mốc 1 khoảng 25 người-tuần, Mốc 2 (PSD) thêm 12. Con số này nằm ở mức lạc quan: báo cáo brainstorm ước 4–6 kỹ sư trong 12–18 tháng cho khoảng 70% Figma Design theo hướng tự viết, và hướng C rút ngắn 30–40%. Các phase dễ vượt nhất là P06, P07, P10, P14. Nên đánh giá lại ước lượng sau Mốc 1.

## Acceptance criteria

AC1–AC5 lấy nguyên từ acceptance criteria ở mục 10 của báo cáo brainstorm. AC6–AC8 suy ra từ Outcome và Constraints của cùng mục 10. AC9 từ quyết định thêm PSD ngày 2026-12-24. P15 đo tất cả trên bản cài thật.

| AC | Nội dung | Phase chính |
|---|---|---|
| AC1 | Dựng lại được một màn hình thật của team (một file UI game hiện có) bằng frame, shape, vector, text, ảnh, auto layout, component/variant | P03–P11, đo ở P15 |
| AC2 | 5 người sửa cùng file không mất dữ liệu, thấy cursor và selection của nhau, undo chỉ hoàn tác thao tác của mình | P01 (undo), P02 (sync), P03 (presence), P15 |
| AC3 | Export PNG/JPG/SVG/PDF đúng với canvas (ngưỡng pixel lệch ở P08) | P08 |
| AC4 | 60fps (p95 frame ≤ 16,7 ms) với 10.000 node; độ trễ đồng bộ p95 < 150 ms trong LAN | P01 (đo sớm), P02, P15 |
| AC5 | Version history, comment, chia sẻ theo quyền xem/sửa | P12, P13 |
| AC6 | Đủ tính năng trong `feature-coverage.md` (mục 3 nhóm 1–11, 13 và mục 8, trừ phần loại trừ) | Mọi phase |
| AC7 | Chạy trên Chrome, Edge, Safari, Firefox desktop | Mọi phase (Playwright 3 engine), P15 |
| AC8 | Cài được trên server công ty bằng Docker Compose, không phụ thuộc dịch vụ ngoài | P02, P15 |
| AC9 | Kho PSD: tải lên theo folder, xem trước, tải bản gốc, xuất PNG layer/group; mở PSD để export PNG/JPG @1x/@2x/@3x, trim, xuất hàng loạt theo tên layer. Ghép lại lệch ≤ 0,5% so với ảnh ghép Photoshop, artist chấp nhận ảnh xuất mẫu | P16, P17, P15 |

## Ma trận test

| Loại | Công cụ | Phủ gì |
|---|---|---|
| Unit | Vitest | Schema, command, geometry, vector network, constraints, layout, resolve component/variable, biểu thức prototype, `roleFor` |
| Hội tụ (fuzz) | fast-check | Nhiều bản `DocumentStore` trao đổi update ngẫu nhiên phải cho cùng kết quả; boolean trên hình ngẫu nhiên |
| Golden image | CanvasKit + pixelmatch | Paint, stroke, effect, text, vector, export |
| Tích hợp server | Vitest + Postgres thật | Tài khoản app (đăng ký, admin đầu tiên, `ALLOW_SIGNUP`, đổi mật khẩu, link đặt lại, khóa, cấp/thu admin, rate limit, test mật khẩu không lộ), sync, ghi bền, quyền |
| PSD | Vitest + 8 file đại diện từ thư mục file PSD thật của team (đường dẫn do phiên điều phối giữ, không đưa vào repo) + 10–20 ảnh xuất chuẩn do artist cung cấp | Độ khớp ghép, ảnh xuất từng layer, file độc/hỏng, RAM tiến trình con |
| E2E | Playwright (Chromium, Firefox, WebKit) | Luồng người dùng của từng phase, nhiều context cho cộng tác |
| Hiệu năng | Trang benchmark + script đo | 10.000 node, độ trễ sync, layout, resolve instance |

## Rollback chung

- Trước khi team dùng thật: revert commit.
- Sau khi đã cài: mỗi lần nâng cấp chạy `backup.sh` trước. Rollback là quay về tag image cũ. Migration DB chỉ thêm trong cùng một lần phát hành. Tài liệu có `schemaVersion`; bản cũ bỏ qua property lạ nhưng không xóa.
- Tính năng chưa xong ẩn bằng feature flag, không chặn deploy.

## Quyết định bổ sung (2026-12-24)

1. Bỏ audio trong file (WebRTC, spotlight có audio) và bỏ mirror trên mobile. Spotlight không audio (mời mọi người theo dõi mình) vẫn giữ ở P12.
2. Giữ sticky note, làm như node ghi chú trong file Design (P12).
3. Máy đo 60fps: loại laptop team dùng nhiều nhất. Cấu hình cụ thể ghi lại khi chạy đo ở P01 (`docs/benchmarks.md`).
4. HTTPS cho app: ưu tiên chứng chỉ IT cấp. Nếu không có thì dùng chứng chỉ tự ký và cài CA lên máy của team.
5. Font mặc định: Inter, Be Vietnam Pro, Noto Sans, Noto Color Emoji. Font khác admin thêm qua thư mục `fonts`.
6. Màn hình nghiệm thu AC1: một file UI game hiện có của team.
7. Ngưỡng đăng nhập sai giữ 5 lần mỗi 15 phút. ~~Việc cần làm trước go-live: hỏi IT ngưỡng khóa của mail server.~~ Việc này không còn cần, vì app không còn kiểm mật khẩu mail (xem điểm 10).
8. PSD: làm kho PSD tối thiểu (P16) rồi trang mở PSD chỉ để xem và export (P17), ngay sau Mốc 1. Phần kho đầy đủ (tag, tìm theo tên layer, lịch sử phiên bản, kéo PSD vào file thiết kế) và xuất ngược ra PSD để sau.
9. PSD, người dùng xác nhận ngày 2026-12-24: thư mục `derived/` (PNG, preview, thumbnail sinh ra từ PSD) không nằm trong backup và được tạo lại bằng lệnh CLI sau khi restore; chỉ file gốc trong `blobs/` được backup. Mỗi file upload giới hạn 1 GB (cấu hình được trong `.env`).
10. (Đã thay bằng điểm 11 lúc 14:49; giữ để lưu lịch sử.) Đổi quyết định đăng nhập (2026-12-24 14:28): bỏ kiểm mật khẩu mail qua SMTP AUTH, chuyển sang tài khoản riêng của app. Lý do: đơn giản hơn, không phụ thuộc mail server, chứng chỉ mail hay IT.
    - Mô hình: admin tạo người dùng, gửi link mời dùng một lần (7 ngày) qua chat, người dùng tự đặt mật khẩu (tối thiểu 8 ký tự), băm bằng scrypt. Admin reset và khóa/mở trên trang Admin. Đầu tiên chạy `pnpm admin:create <email>`. `ALLOWED_EMAIL_DOMAINS` thành tùy chọn.
    - Thay thế: quyết định đăng nhập bằng mail công ty, pin fingerprint chứng chỉ mail, và việc hỏi IT ngưỡng khóa hộp thư ở điểm 7.
    - Bỏ: module SMTP probe, biến `MAIL_*`, phần chứng chỉ mail trong tài liệu triển khai, chế độ `DEV_LOGIN`. Demo dùng `pnpm demo` (chỉ trong development).
    - Làm ở P03. P02 giữ nguyên checklist đã đánh, có ghi chú trỏ sang P03.
11. Đổi quyết định đăng nhập lần nữa (2026-12-24 14:49): người dùng tự đăng ký tài khoản, không cần email công ty, không cần link mời. Lý do: cho nhanh.
    - Mô hình:
      - Sign up bằng tên, email bất kỳ (chỉ kiểm định dạng) và mật khẩu tối thiểu 8 ký tự, xong là vào luôn.
      - Người đăng ký đầu tiên trên một bản cài là admin.
      - Trang Admin: danh sách, khóa/mở, đặt lại mật khẩu bằng link dùng một lần 24 giờ, cấp/thu quyền admin.
      - Người dùng tự đổi mật khẩu.
      - `pnpm admin:create <email>` vẫn giữ.
      - `ALLOW_SIGNUP` mặc định `true`. `ALLOWED_EMAIL_DOMAINS` mặc định trống, nghĩa là mọi domain.
    - Giữ: scrypt, session, rate limit cho đăng nhập và đăng ký (theo IP), redact log, `DEMO_AUTO_LOGIN` (chỉ development).
    - Bỏ: link mời bắt buộc của điểm 10, SMTP, `DEV_LOGIN`.
    - Rủi ro chấp nhận: ai truy cập được server đều tự tạo được tài khoản. Chấp nhận được vì app chạy trong mạng nội bộ. Nếu mở ra Internet thì đặt `ALLOW_SIGNUP=false`.
    - Effort P03 giảm từ 11,5 xuống 11 người-tuần, vì đơn giản hơn link mời một chút.
12. Người dùng yêu cầu ngày 2026-12-24 21:52: làm trước phần dùng hằng ngày của Pen, Text, Comment, chèn ảnh và export (trích từ P06, P07, P08, P12), rồi mới tới kho PSD (P16, P17). Endpoint blob làm luôn trong lượt này và P16 dùng lại. Phần nâng cao của các phase đó giữ nguyên vị trí cũ.
13. PSD, người dùng đổi ý ngày 2026-12-24 23:38 sau khi dùng thử, thay phần "kéo PSD vào file thiết kế để sau" ở điểm 8: làm cả bốn kiểu kéo thả. (a) Kéo layer/group từ kho vào file thiết kế. (b) Di chuyển layer tạm thời trên trang PSD, không ghi vào .psd. (c) Kéo layer ra Desktop thành PNG. (d) "Open as design file": cả PSD thành file thiết kế, mỗi layer là một ảnh. Xuất ngược ra PSD vẫn để sau.

## Quyết định bổ sung (2026-12-25)

1. Chia quyền theo vai trò: Admin, Boss, Lead, Dev, Art; mỗi tài khoản một vai trò. Bảng quyền nằm ở `apps/server/src/modules/permissions` và là nơi duy nhất quyết định. Tài khoản cũ và người mới là Art cho tới khi admin đổi. Thay ý "chế độ leader" chỉ có một công tắc.
2. Góp ý gắn vào từng phiên bản PSD, tách khỏi file: không tạo phiên bản, không đổi hash, không làm máy ai tải lại. Phiên bản còn góp ý chưa xong thì không bị dọn theo giới hạn 20 bản/90 ngày.
3. Góp ý đã xong mờ đi và xếp sau, ở cả file thiết kế và PSD. Bộ lọc mặc định hiện cả hai loại.
4. Máy đã nối của người không còn quyền lưu thì ngừng đồng bộ ở cả hai chiều. Không bao giờ ghi đè phần việc trên máy mà không gửi lên được.
5. Admin, Boss, Lead chọn một phiên bản để giữ. Các phiên bản khác có lúc đó bị xóa hẳn sau 3 ngày (`PSD_PICK_DAYS`), kể cả bản còn góp ý chưa xong. File chưa ai chọn vẫn giữ giới hạn 20 bản/90 ngày; người dùng đã xác nhận.
6. Chưa làm: duyệt hoặc từ chối phiên bản, vẽ tay lên ảnh, quyền theo folder.
