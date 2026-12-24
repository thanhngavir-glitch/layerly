---
title: "Phase 08: Ảnh, video, import, export, clipboard"
status: todo
effort: 10pw
depends_on: [phase-06, phase-07]
---

# Phase 08: Ảnh, video, import, export, clipboard

## Context

Export dùng chung render tree với canvas, chạy trong trình duyệt. PNG/JPG lấy từ `Renderer.snapshot`. SVG và PDF được viết từ render tree vì CanvasKit npm không có backend PDF/SVG (`architecture.md` mục 5, 9). Cần P06 (vector) và P07 (text) để export đủ loại node.

## Requirements

- [ ] Ảnh: tool Image/video ⇧⌘K, File > Place image, kéo thả file, dán ảnh. Fill ảnh với chế độ fill, fit, crop, tile, chỉnh exposure/contrast/saturation cơ bản.
- [ ] Video fill (mp4, webm): editor hiện frame đầu, phát trong present (P14).
- [x] Upload lên server theo SHA-256, trùng thì không lưu lại, giới hạn kích thước cấu hình được.
- [ ] Export panel: nhiều cấu hình mỗi node (scale 0.5x–4x hoặc theo width/height, PNG, JPG chất lượng, SVG, PDF, suffix). Export slice. File > Export, Export frames to PDF (nhiều trang). View > Slices.
- [ ] Copy as text, CSS, CSS all layers, SVG, PNG. Paste to replace. Copy/paste trong app và giữa hai tab/hai file (giữ đầy đủ property).
- [ ] Import SVG (dán hoặc kéo thả) thành node có thể sửa. Import PDF thành vector, text, ảnh. Import ảnh.
- [ ] Định dạng local copy của app (`.dstudio`: zip bằng `fflate` 0.8.4, MIT, chứa snapshot Loro + ảnh/video). File > Save local copy tải file này. Mở `.dstudio` (kéo thả vào danh sách file) tạo file mới.

## Files / modules sở hữu

- `packages/engine/io/**`.
- `apps/web/src/features/{media,export,clipboard,import}/**`.
- Dùng lại `apps/server/src/modules/blobs/**` (P16 tạo) và `apps/web/src/ui/export-settings/**` (P17 tạo), mở rộng cho SVG/PDF và slice.

## Implementation steps

1. Blob: dùng endpoint P16 đã làm (upload stream, kiểm hash, `GET` có cache dài hạn). Client giải mã ảnh bằng `createImageBitmap` rồi `MakeImageFromCanvasImageSource`. Video dùng `<video>` ẩn, lấy frame qua cùng API.
2. Export raster: `Renderer.snapshot` trên surface offscreen ở scale yêu cầu.
3. Writer SVG: duyệt render tree, path ra `<path>`, gradient ra `<linearGradient>`/`<radialGradient>` (angular và diamond raster hóa), effect ra `<filter>`, mask ra `<mask>`, text ra path qua `TextShaper.glyphOutlines` (tùy chọn giữ `<text>`).
4. Writer PDF với PDFKit 0.21.0: path, fill rule, dash, cap/join, opacity, gradient linear/radial, clip, transform, ảnh, text nhúng font. Blend mode, blur, angular/diamond gradient, noise được raster hóa ở DPI export, panel hiện cảnh báo.
5. Clipboard: ghi `text/html` có dữ liệu node đã serialize, `text/plain`, `image/png`. Dán: ưu tiên dữ liệu của app, rồi SVG, rồi ảnh, rồi text. Copy giữa file khác nhau thì đổi ID và mang theo ảnh.
6. Import SVG: `DOMParser`, chuyển path/shape/gradient/transform/text thành node. Import PDF: `pdfjs-dist` 6.5.438, `getOperatorList` thành path, text, ảnh. Trang có toán tử không hỗ trợ thì raster hóa.
7. CSS: sinh từ giá trị đã resolve (kích thước, màu, gradient, border, radius, shadow, blur, typography, flex của auto layout khi P09 xong).

## Verification

- Độ khớp export (bộ 30 frame mẫu phủ mọi loại paint, stroke, effect, text, vector, mask):
  - PNG export so với ảnh chụp canvas cùng scale: tỷ lệ pixel lệch (pixelmatch, ngưỡng 0,1) dưới 0,5%.
  - SVG raster hóa bằng resvg-js so với PNG: dưới 1% pixel lệch.
  - PDF raster hóa bằng pdf.js trong Playwright so với PNG: dưới 1% pixel lệch. Phần raster hóa có cảnh báo được loại khỏi so sánh.
- Round-trip: export SVG rồi import lại, cấu trúc và hình dạng giữ (so bằng golden).
- Clipboard: copy từ file A, dán vào file B ở tab khác, mọi property và ảnh còn.
- Upload: cùng ảnh upload hai lần chỉ lưu một bản. Hash sai bị từ chối.

## Acceptance criteria

- Export PNG/JPG/SVG/PDF đạt ngưỡng khớp ở trên (AC3).
- Mọi mục P08 trong bảng phủ tính năng hoạt động (AC6).

## Risks

| Rủi ro | Khả năng × tác động | Giảm thiểu |
|---|---|---|
| SVG/PDF không biểu diễn được hiệu ứng của canvas | Chắc chắn × Trung bình | Raster hóa phần đó, cảnh báo trong panel, tài liệu hóa danh sách |
| PDF import gặp tệp lạ | Cao × Thấp | Raster hóa trang, báo số phần tử bị bỏ |
| Clipboard API khác nhau giữa trình duyệt (Firefox hạn chế đọc clipboard) | Trung bình × Trung bình | Dùng sự kiện `paste` của trình duyệt làm đường chính, async Clipboard API làm phụ |

## Rollback

Blob đã upload giữ nguyên, bản cũ bỏ qua. Revert commit.
