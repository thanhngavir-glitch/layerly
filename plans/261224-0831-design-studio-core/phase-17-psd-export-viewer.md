---
title: "Phase 17: Mở PSD để export"
status: todo
effort: 5pw
depends_on: [phase-01, phase-03, phase-16]
---

# Phase 17: Mở PSD để export

## Context

Người dùng chốt ngày 2026-12-24: mở PSD trong app chỉ để xem và export. Không cần text sửa được, không cần chuyển đổi để chỉnh sửa.

Phiên điều phối chốt cách làm: một trang viewer chỉ đọc, dùng lại shell giao diện của editor.

- Panel Layers bên trái, canvas ở giữa, panel Export bên phải.
- Theo `design/prototype/` và `docs/design-guidelines.md` (cây Layers thụt 16 px, row 32 px, section Export có tiêu đề và nút `+`).
- Không tạo file thiết kế CRDT.

Lý do chọn trang viewer chỉ đọc:

- Không phụ thuộc P04, P06, P07, P08.
- Không thêm dữ liệu: dùng manifest và PNG layer mà P16 đã render ở server.
- Đúng nhu cầu chỉ export.

Trình duyệt chỉ ghép các PNG đã render, bằng blend, opacity, ẩn/hiện, group mask và clipping. Mã ghép dùng chung với P16 (`packages/renderer/canvaskit/psd`).

Ngoài phạm vi (để sau): kéo PSD vào file thiết kế, xuất ngược ra PSD, xuất @2x/@3x nét từ nguồn smart object.

## Requirements

- [ ] Mở từ kho: hiện ngay ảnh ghép Photoshop, rồi nạp dần PNG layer theo viewport. Có pan và zoom.
- [ ] Cây layer bật/tắt từng layer. Khác trạng thái gốc thì hiện nhãn "Đã đổi ẩn/hiện". Không lưu thay đổi vào kho.
- [ ] Chọn layer/group:
  - click trên canvas (theo alpha của layer);
  - chọn trong cây, nhiều lựa chọn bằng Shift/⌘;
  - kéo một vùng chữ nhật.
- [ ] Panel Export: nhiều cấu hình mỗi lần. Mỗi cấu hình có scale @1x/@2x/@3x, định dạng PNG hoặc JPG (màu nền, chất lượng), và hậu tố.
- [ ] WebP chỉ hiện khi trình duyệt mã hóa được.
- [ ] Tùy chọn "Cắt vùng trong suốt" (trim), mặc định bật, cắt theo pixel gồm cả effect. Tắt thì giữ khung layer, nới thêm phần effect.
- [ ] Xuất hàng loạt thành một file zip.
  - Tên file theo tên layer: bỏ ký tự không hợp lệ, giữ tiếng Việt, thêm hậu tố scale, trùng tên thì đánh số.
  - Tùy chọn giữ cây thư mục theo group.
- [ ] Panel ghi rõ ảnh @2x/@3x là phóng to từ pixel 1x.

## Files / modules sở hữu

- `apps/web/src/features/psd-viewer/**`: trang, cây, chọn, zip.
- `apps/web/src/ui/export-settings/**`: component cấu hình export. P08 dùng lại và mở rộng cho SVG/PDF.
- Dùng lại, không sửa nếu không cần: `packages/renderer/canvaskit/psd/**`, `packages/engine/io/psd/**` (sở hữu bởi P16).

## Implementation steps

1. Trang viewer dùng khung editor của P03 (thanh trên, panel trái/phải, canvas), ẩn mọi tool thiết kế.
2. Nạp manifest. Hiện preview WebP trước, rồi nạp PNG layer trong viewport bằng `MakeImageFromCanvasImageSource` và ghép bằng mã chung.
3. Hit test theo alpha: đọc pixel của PNG layer tại điểm click, chọn layer trên cùng có alpha > 0.
4. Xuất:
   - @1x dùng PNG nguồn, đã trim sẵn.
   - @2x/@3x phóng bằng nội suy cubic (Catmull-Rom) trên surface offscreen.
   - JPG trải lên màu nền đã chọn.
   - WebP: thử `encodeToBytes` của CanvasKit, lùi về `OffscreenCanvas.convertToBlob`. Cả hai đều không được thì ẩn lựa chọn.
5. Zip bằng `fflate` 0.8.4 (MIT), tạo trong trình duyệt rồi tải xuống.
6. Chọn vùng: ghép các layer đang hiện trong vùng rồi cắt theo vùng.

## Verification

- **Mở F42 (408 layer) qua LAN:** ảnh xem trước hiện trong vòng 2 giây, cây có đủ 408 layer và 15 group.
- **Bật/tắt một layer:** canvas cập nhật dưới 200 ms.
- **Xuất hàng loạt:** chọn 20 layer của F42, xuất PNG @1x và @2x có trim.
  - Nhận một zip 40 file, tên theo tên layer kèm `@2x`, tên trùng được đánh số.
  - Ảnh @2x có kích thước gấp đôi ảnh @1x (±1 px).
- **JPG và WebP:** JPG có nền đúng màu đã chọn. WebP xuất được, hoặc bị ẩn trên trình duyệt không hỗ trợ (Playwright trên Chromium, Firefox, WebKit).
- **Chọn vùng:** kéo vùng 300×200 rồi xuất @3x, nhận ảnh 900×600.
- **Cùng nguồn với P16:** ảnh @1x của một layer trùng byte với ảnh xuất cùng layer ở P16.
- **Quyền:** người có quyền xem xuất được, nhưng không thay đổi được PSD trong kho.
- **Tên file:** unit test cho tên tiếng Việt, ký tự `/ \ : * ? " < > |`, tên rỗng, tên trùng.

## Acceptance criteria

- Mở một PSD của team, chọn layer/group, xuất PNG/JPG @1x/@2x/@3x có trim và xuất hàng loạt với tên theo layer, không cần Photoshop (AC9).
- Mọi mục P17 trong bảng phủ tính năng (mục PSD) hoạt động trên bốn trình duyệt (AC7).

## Risks

| Rủi ro | Khả năng × tác động | Giảm thiểu |
|---|---|---|
| @2x/@3x mờ vì phóng từ 1x. Canvas gốc chỉ 750×1833 hoặc 1332×2012. Text không render lại được | Chắc chắn × Trung bình | Ghi rõ trong panel. Tùy chọn sau: xuất từ nguồn smart object (khoảng 10% smart object có nguồn lớn hơn), 1,5–2 người-tuần, ngoài plan này |
| Stroke chữ nhỏ dày hơn Photoshop (thừa kế từ PNG đã render ở P16) | Chắc chắn × Thấp–Trung bình | Xem rủi ro tương ứng ở P16 |
| Codec WebP của CanvasKit tùy bản build. `convertToBlob` chưa được thử trên bốn trình duyệt | Trung bình × Thấp | Kiểm lúc chạy, ẩn WebP nếu không mã hóa được |
| Zip lớn tốn RAM trình duyệt | Thấp × Thấp | Nén từng file theo stream của `fflate`, cảnh báo khi vượt 500 MB |

## Rollback

Không thêm bảng, không đổi dữ liệu. Revert commit. Kho P16 vẫn hoạt động.
