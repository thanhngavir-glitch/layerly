# Bảng phủ tính năng

Mỗi tính năng ở mục 3 (nhóm 1–11 và 13) và mục 8 của báo cáo brainstorm (`plans/reports/brainstorm-261224-0815-figma-equivalent-web-app.md`) được gán vào một phase, hoặc ghi rõ là loại trừ. Phase nghiệm thu (P15) dùng bảng này làm checklist.

## A. Mục 3

| Nhóm | Tính năng | Phase |
|---|---|---|
| 1 Canvas | Zoom/pan vô hạn, nhiều page | P01 (render), P03 (UI) |
| 1 | Hàng chục nghìn layer vẫn mượt | P01 (đo sớm), P15 (nghiệm thu) |
| 1 | Pixel grid, ruler, guide, snapping, smart selection, đo khoảng cách | P05 |
| 2 Layer | Frame, group, section; khóa/ẩn, đổi tên, z-order | P03 |
| 2 | Mask | P04 |
| 2 | Boolean group | P06 |
| 3 Hình | Rect, ellipse, polygon, star, line, arrow | P03 |
| 3 | Pen + vector network; boolean, flatten, outline stroke; variable-width stroke, brush | P06 |
| 3 | Corner smoothing | P04 |
| 4 Style | Fill solid, stroke cơ bản | P03 |
| 4 | Nhiều fill, gradient linear/radial/angular/diamond; stroke align/dash/cap/từng cạnh; drop/inner shadow, layer/background blur, noise, texture; blend, opacity | P04 |
| 4 | Fill ảnh, fill video | P08 (video phát trong P14) |
| 4 | Shared styles | P11 |
| 5 Text | Shaping đa ngôn ngữ, OpenType, variable font, auto width/height, list, link, xuống dòng Unicode | P07 |
| 5 | Font local | P07 (Chromium qua `queryLocalFonts`; trình duyệt khác dùng font admin chép lên server) |
| 5 | "Google Fonts" | P07: font tự host. Mặc định Inter, Be Vietnam Pro, Noto Sans, Noto Color Emoji; font khác admin thêm qua thư mục `fonts`. Không gọi CDN |
| 5 | Text styles | P11 |
| 6 Layout | Constraints, layout grid | P05 |
| 6 | Auto layout (wrap, min/max, ignore auto layout), grid layout | P09 |
| 7 Components | Main, instance, override, variant, component property, nested instance | P10 |
| 7 | Thư viện chia sẻ, publish/update có review | P11 |
| 8 Variables | Kiểu, collection, mode, alias, scope | P11 |
| 8 | Dùng trong prototype | P14 |
| 9 Prototype | Flow, trigger, action, smart animate, overlay, scroll/fixed, interactive components, present | P14 |
| 9 | Mirror trên mobile | Loại trừ: người dùng chốt bỏ 2026-12-24 |
| 10 Cộng tác | Đồng bộ realtime | P02 |
| 10 | Cursor, selection, avatar | P03 |
| 10 | Observation, comment, annotation, version history, branching, spotlight (không audio) | P12 |
| 10 | Audio trong file (WebRTC, spotlight có audio) | Loại trừ: người dùng chốt bỏ 2026-12-24 |
| 11 Import/Export | PNG/JPG/SVG/PDF theo slice và scale; copy as CSS/SVG/PNG/text; import SVG/PDF/ảnh | P08 |
| 11 | `.fig` | Loại trừ (non-goal) |
| 13 Workspace | Team, project, trình duyệt file, tìm kiếm, quyền view/edit/admin, chia sẻ link, offline cache | P13 (P02 chặn quyền ghi ở socket) |
| 13 | Tài khoản app: tự đăng ký (Sign up), đăng nhập, đổi mật khẩu; trang Admin khóa/mở, đặt lại mật khẩu, cấp/thu quyền admin; `ALLOW_SIGNUP`. Đổi 2026-12-24 14:49, thay mô hình admin tạo kèm link mời (14:28), mô hình đó lại thay đăng nhập bằng mật khẩu mail | P03 |
| 13 | SSO/SCIM, billing | Loại trừ (non-goal) |
| 12 Mở rộng | Plugin API, widgets, REST API, MCP | Loại trừ. Plugin API đã chốt để sau. Seam: thư mục `features/*` và `DocumentStore.transact` |
| 14 AI | Toàn bộ | Loại trừ (non-goal) |

## B. Mục 8

| Khu vực | Mục | Phase |
|---|---|---|
| Quản lý file | Danh sách file tối thiểu (tạo, mở, đổi tên, xóa) | P03 |
| Quản lý file | Recents, Drafts, project, Trash, Starred, lưới/danh sách, Shared files/folders | P13 |
| Quản lý file | Community, Resources, tạo FigJam/Slides/Make/Spec, ô prompt AI | Loại trừ (non-goal hoặc kho công khai) |
| Thanh trái | File, Tools | P03 |
| Thanh trái | Assets | P10 |
| Thanh trái | Variables | P11 |
| Thanh trái | Agents | Loại trừ (AI) |
| Panel trái | Pages (tìm, thêm), Layers dạng cây có khóa/ẩn | P03 |
| Panel phải | Avatar multiplayer, tab Design, menu zoom | P03 |
| Panel phải | Present/Prototype view, tab Prototype | P14 |
| Panel phải | Share | P13 |
| Toolbar | Move V, Hand H, Scale K, Frame F, Section ⇧S, Rectangle R, Line L, Arrow ⇧L, Ellipse O, Polygon, Star, Actions ⌘K, toolbelt Design | P03 |
| Toolbar | Slice ⌃⇧S | P04 (tạo), P08 (export) |
| Toolbar | Image/video ⇧⌘K | P08 |
| Toolbar | Pen P, Pencil ⇧P, toolbelt Draw (pencil, brush, variable-width) | P06 |
| Toolbar | Text T, Text on path | P07 |
| Toolbar | Comment C, Sticky note S | P12 (sticky là node ghi chú trong file Design, không phải whiteboard; người dùng chốt giữ 2026-12-24) |
| Toolbar | Code B, Spec D, toolbelt Motion/Dev Mode | Loại trừ (Make, Dev Mode, Motion) |
| Panel Design | X/Y, rotation, xoay 90°, lật; W/H, khóa tỷ lệ, clip content; corner radius; fill và stroke cơ bản | P03 |
| Panel Design | Căn 6 hướng, layout guide | P05 |
| Panel Design | Preset frame, opacity, blend, bo từng góc, fill/stroke/effect đầy đủ, selection colors, màu nền page | P04 |
| Panel Design | Freeform/Vertical/Horizontal/Grid, Resize to fit | P09 |
| Panel Design | Create component | P10 |
| Panel Design | Áp style/variable, Styles khi không chọn gì | P11 |
| Panel Design | Export | P08 |
| Panel Design | Ready for dev, MCP connection | Loại trừ (Dev Mode, MCP) |
| Panel Prototype | Starting point, Add action, Scroll overflow, kéo nối frame, Play/Present | P14 |
| Menu chuột phải | Copy, paste, bring to front/send to back, group/frame selection/ungroup, rename, show/hide, lock/unlock, flip | P03 |
| Menu chuột phải | Paste to replace, Copy/Paste as | P08 |
| Menu chuột phải | Convert to section, use as mask | P04 |
| Menu chuột phải | Flatten, outline stroke | P06 |
| Menu chuột phải | Add auto layout, more layout options | P09 |
| Menu chuột phải | Create component | P10 |
| Menu chuột phải | Set as thumbnail | P13 |
| Menu chuột phải | Build this with code, Add motion, Plugins, Widgets | Loại trừ |
| File | New | P03 |
| File | Duplicate | P13 |
| File | Place image, Export, Export frames to PDF | P08 |
| File | Save local copy (định dạng riêng, không phải `.fig`) và mở lại | P08 |
| File | Save to/Show version history, Create branch | P12 |
| Edit | Undo/redo, copy/paste, duplicate, delete, select all | P03 |
| Edit | Copy as text/CSS/CSS all layers/SVG/PNG | P08 |
| Edit | Copy as animated SVG | Loại trừ (Motion) |
| View | Memory usage, ẩn UI, zoom in/out/100%/fit/selection, chuyển page/frame | P03 |
| View | Pixel grid, layout guides, rulers, outlines, pixel preview, mask/frame outlines | P05 |
| View | Slices | P08 |
| View | Comments, stickies, annotations, multiplayer cursors | P12 |
| Object | Khóa tỷ lệ | P03 |
| Object | Suggest auto layout (suy luận hình học, không AI), remove all auto layout, hug/fill, resize to fit | P09 |
| Text | Căn ngang và căn dọc | P07 |
| Arrange | Round to pixel, align ×6, tidy up, pack, distribute ×8 | P05 |
| Vector | Join, smooth join, delete and heal, split, simplify, offset | P06 |
| Libraries | — | P11 |
| Plugins, Widgets | — | Loại trừ |
| Preferences | Theme, keyboard layout, zoom và pan | P03 |
| Preferences | Color profile | P01 (renderer), P03 (lệnh) |
| Preferences | Snap to geometry/objects/pixel grid, nudge amount | P05 |
| Help | Bảng phím tắt | P03 |

Lệnh theo ngữ cảnh nằm ở phase tương ứng: vector edit mode (P06), text (P07), instance: go to main, reset overrides, detach, swap (P10).

## C. PSD (người dùng chốt thêm ngày 2026-12-24)

Thiết kế vẫn làm bằng Photoshop. App lưu PSD và mở PSD chỉ để xem và export.

| Tính năng | Phase |
|---|---|
| Tải lên PSD/PSB, xếp theo folder, trùng tên hỏi Thay thế / Giữ cả hai | P16 |
| Thumbnail và ảnh xem trước | P16 |
| Tải bản gốc | P16 |
| Xuất PNG @1x một layer hoặc một group từ kho | P16 |
| Xóa PSD (xóa mềm); Trash dùng chung với file thiết kế | P16, P13 (giao diện Trash) |
| Trang mở PSD chỉ đọc: cây layer, bật/tắt layer, chọn layer/group/vùng | P17 |
| Export PNG/JPG (WebP nếu trình duyệt hỗ trợ) @1x/@2x/@3x, trim, xuất hàng loạt, tên file theo tên layer | P17 |
| Text sửa được, chuyển PSD thành layer sửa được | Loại trừ: người dùng chốt chỉ xem và export |
| Tag, tìm theo tên layer, lịch sử phiên bản PSD, kéo PSD vào file thiết kế | Để sau, ngoài các phase của plan này |
| Xuất ngược ra PSD | Để sau, ngoài các phase của plan này |
| @2x/@3x nét từ nguồn smart object | Để sau (tùy chọn, 1,5–2 người-tuần) |

> Cập nhật 2026-12-25: theo quyết định 13 trong `plan.md`, kéo layer PSD vào file thiết kế, di chuyển layer trên trang PSD, kéo layer ra Desktop và "Open as design file" đã làm. Chỗ nào trong tài liệu này hoặc phase 16, 17 còn ghi các mục đó là ngoài phạm vi thì quyết định 13 thay thế.
