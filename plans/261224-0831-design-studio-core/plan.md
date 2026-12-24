---
title: "design-studio: lõi Design editor + multiplayer"
description: "Web app thiết kế realtime cho team nội bộ, tính năng tương đương Figma Design, TS/React + Loro + CanvasKit + Taffy, Docker Compose trên server công ty."
status: pending
priority: P1
effort: 167pw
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
| Đăng nhập | Email công ty + mật khẩu mail, kiểm bằng SMTP AUTH (587, STARTTLS), không lưu mật khẩu, giới hạn đăng nhập sai, fingerprint chứng chỉ mail trong `.env` |
| PSD | Kho PSD tối thiểu làm trước, rồi trang viewer chỉ đọc để export. Thiết kế vẫn làm bằng Photoshop. Không tạo file thiết kế CRDT từ PSD. Tag, tìm theo layer, lịch sử, kéo vào file thiết kế, xuất ngược PSD: để sau |
| Triển khai | Docker Compose (app + Postgres + volume) trên server công ty, HTTPS do app tự phục vụ, `backup.sh` |
| Giao diện | Người dùng đã duyệt ngày 2026-12-24. Chuẩn giao diện cho mọi phase có UI là `docs/design-guidelines.md`, tokens trong `design/prototype/assets/css/tokens.css` và prototype `design/prototype/` (bố cục, phím tắt, trạng thái panel, màu kiểu Figma, không neon) |

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Phase 01: Nền móng: repo, document model, renderer](./phase-01-foundation.md) | Pending |
| 2 | [Phase 02: Server, đăng nhập, sync realtime, triển khai](./phase-02-server-sync-deploy.md) | Pending |
| 3 | [Phase 03: Editor dùng được (bản đầu cho team)](./phase-03-editor-mvp.md) | Pending |
| 16 | [Phase 16: Kho PSD tối thiểu](./phase-16-psd-vault.md) | Pending |
| 17 | [Phase 17: Mở PSD để export](./phase-17-psd-export-viewer.md) | Pending |
| 4 | [Phase 04: Fill, stroke, effect, mask](./phase-04-appearance.md) | Pending |
| 5 | [Phase 05: Độ chính xác, constraints, sắp xếp](./phase-05-precision-arrange.md) | Pending |
| 6 | [Phase 06: Vector network, pen, boolean](./phase-06-vector-boolean.md) | Pending |
| 7 | [Phase 07: Text](./phase-07-text.md) | Pending |
| 8 | [Phase 08: Ảnh, video, import, export, clipboard](./phase-08-media-import-export.md) | Pending |
| 9 | [Phase 09: Auto layout và grid layout](./phase-09-auto-layout.md) | Pending |
| 10 | [Phase 10: Components, variants, instances](./phase-10-components.md) | Pending |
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

Ước lượng 167 người-tuần (155 cũ, trừ audio và mirror, cộng 7 cho P16 và 5 cho P17), tức khoảng 8–10 tháng với 4–5 kỹ sư nếu chạy song song hai nhánh. Mốc 1 khoảng 24 người-tuần, Mốc 2 (PSD) thêm 12. Con số này nằm ở mức lạc quan: báo cáo brainstorm ước 4–6 kỹ sư trong 12–18 tháng cho khoảng 70% Figma Design theo hướng tự viết, và hướng C rút ngắn 30–40%. Các phase dễ vượt nhất là P06, P07, P10, P14. Nên đánh giá lại ước lượng sau Mốc 1.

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
| Tích hợp server | Vitest + Postgres thật + SMTP giả | Đăng nhập (gồm các ca TLS và test mật khẩu không lộ), sync, ghi bền, quyền |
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
7. Ngưỡng đăng nhập sai giữ 5 lần mỗi 15 phút. Việc cần làm trước go-live: hỏi IT ngưỡng khóa của mail server.
8. PSD: làm kho PSD tối thiểu (P16) rồi trang mở PSD chỉ để xem và export (P17), ngay sau Mốc 1. Phần kho đầy đủ (tag, tìm theo tên layer, lịch sử phiên bản, kéo PSD vào file thiết kế) và xuất ngược ra PSD để sau.
9. PSD, người dùng xác nhận ngày 2026-12-24: thư mục `derived/` (PNG, preview, thumbnail sinh ra từ PSD) không nằm trong backup và được tạo lại bằng lệnh CLI sau khi restore; chỉ file gốc trong `blobs/` được backup. Mỗi file upload giới hạn 1 GB (cấu hình được trong `.env`).
