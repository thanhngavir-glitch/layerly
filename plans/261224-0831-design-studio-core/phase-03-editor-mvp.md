---
title: "Phase 03: Editor dùng được (bản đầu cho team)"
status: todo
effort: 10pw
depends_on: [phase-01, phase-02]
---

# Phase 03: Editor dùng được (bản đầu cho team)

## Context

Kết thúc phase này team có bản dùng được sớm: đăng nhập, tạo file, vẽ frame và hình cơ bản, sửa cùng nhau realtime, thấy cursor và selection của nhau, undo riêng, file tự lưu. Các phase sau chỉ thêm tính năng vào khung này qua thư mục `apps/web/src/features/<tên>`.

## Requirements

- [ ] Trang đăng nhập và danh sách file tối thiểu (tạo, mở, đổi tên, xóa).
- [ ] Bố cục editor: thanh trái (File, Tools), panel Pages (tìm, thêm, đổi tên, xóa page) và Layers dạng cây (icon theo loại, khóa/ẩn từng dòng, kéo thả đổi thứ tự và cha), toolbar nổi ở đáy, panel phải có avatar, tab Design, menu zoom.
- [ ] `packages/engine/editor`: tool state machine, selection (click, shift, marquee, chọn sâu bằng ⌘/Ctrl), handle transform (move, resize, rotate), command bus, phím tắt, camera.
- [ ] Tool: Move V, Hand H, Scale K, Frame F, Section ⇧S, Rectangle R, Line L, Arrow ⇧L, Ellipse O, Polygon, Star.
- [ ] Panel Design: X/Y, W/H, khóa tỷ lệ, rotation, xoay 90°, lật ngang/dọc, clip content, corner radius chung, một fill solid, một stroke solid có weight.
- [ ] Lệnh: undo/redo, copy/paste/duplicate/delete/select all trong app, group/ungroup/frame selection, bring to front/send to back, rename, show/hide, lock/unlock, flip.
- [ ] Menu chính (khung đủ các menu ở mục 8, mục chưa làm thì ẩn bằng feature flag), menu chuột phải, command palette ⌘K, bảng phím tắt (Help), Preferences (theme sáng/tối, keyboard layout, tùy chọn zoom/pan), color profile, View: memory usage, ẩn UI, zoom in/out/100%/fit/selection, chuyển page/frame.
- [ ] Presence: avatar người trong file, cursor có tên và màu, viền selection của người khác (qua `EphemeralStore`).
- [ ] Trạng thái kết nối và lưu ("Đã lưu", "Đang đồng bộ", "Mất kết nối").

## Files / modules sở hữu

- `apps/web/src/{app,auth,files,editor}/**` (shell, panel, toolbar, menu).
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

## Verification

- Playwright (Chromium, Firefox, WebKit): đăng nhập bằng SMTP giả, tạo file, vẽ frame, rect, ellipse, line, arrow, polygon, star, đổi màu, resize, xoay, group, reload trang, mọi thứ còn nguyên.
- Playwright hai context: A vẽ, B thấy trong dưới 150 ms. A thấy cursor và selection của B. A undo chỉ mất thao tác của A.
- Unit: mỗi command có test áp lên `DocumentStore` và undo về trạng thái cũ.
- Phím tắt: bảng phím tắt khớp với registry (test sinh tự động từ registry).
- Layers panel 10.000 dòng cuộn mượt (đo p95 frame).

## Acceptance criteria

- Bản dùng được sớm: 2–5 người trong team cùng vẽ trên một file, thấy nhau, file tự lưu và mở lại được (AC2 phần cơ bản).
- Mỗi tool, panel, menu ở bảng phủ tính năng gán cho P03 đều hoạt động (AC6).

## Risks

| Rủi ro | Khả năng × tác động | Giảm thiểu |
|---|---|---|
| React re-render panel làm tụt frame canvas | Trung bình × Trung bình | Canvas vẽ theo `requestAnimationFrame` độc lập React. Panel subscribe theo selector |
| Phím tắt xung đột giữa trình duyệt và hệ điều hành (⌘K, ⇧⌘K) | Trung bình × Thấp | Chặn mặc định khi canvas đang focus, ghi danh sách phím không chặn được |
| Kéo thả reparent đồng thời tạo trạng thái lạ | Thấp × Trung bình | Loro tree tự chặn chu trình. Có test hai người reparent chéo |

## Rollback

Phần lớn là code client. Revert commit và deploy lại image. Không đổi định dạng tài liệu, trừ khi có migration `schemaVersion` (khi đó giữ code đọc được version cũ).
