---
title: "Phase 06: Vector network, pen, boolean"
status: todo
effort: 14pw
depends_on: [phase-04]
---

# Phase 06: Vector network, pen, boolean

## Context

Vector network khác path SVG: một điểm nối được nhiều cạnh, vùng tô được suy ra từ các vòng khép kín (mô tả công khai: https://www.figma.com/blog/introducing-vector-networks/). Phải tự viết mô hình và thuật toán. Boolean, outline stroke, flatten dùng path ops của Skia qua `GeometryKernel` (`architecture.md` mục 5, 9). Chạy song song được với P07.

## Requirements

- [ ] Mô hình vector network: vertex, segment (bezier bậc ba với tangent hai đầu), region (danh sách vòng + fill rule, fill riêng từng region). Lưu nguyên khối trong property `vectorNetwork`.
- [ ] Pen P: thêm điểm, kéo tạo tangent, nối vào điểm có sẵn để tạo nhánh, khép vòng. Pencil ⇧P: vẽ tay rồi làm mượt thành bezier.
- [ ] Vector edit mode (Enter/double-click): chọn điểm/cạnh/vùng, kéo, đổi kiểu góc (thẳng, đối xứng, tự do), paint bucket tô/bỏ tô region, bend tool.
- [ ] Menu Vector: join, smooth join, delete and heal, split, simplify, offset.
- [ ] Boolean union/subtract/intersect/exclude tạo node `BOOLEAN_OPERATION` sống (sửa con thì kết quả cập nhật). Flatten, outline stroke.
- [ ] Toolbelt Draw: pencil, brush (bộ brush dựng sẵn dạng kéo giãn và rải mẫu), variable-width stroke (profile độ rộng theo chiều dài path).
- [ ] Chuyển rect/ellipse/polygon/star sang vector khi vào edit mode.

## Files / modules sở hữu

- `packages/engine/geometry/vector-network/**`, `packages/engine/geometry/stroke-profile/**`.
- `packages/renderer/canvaskit/kernel/**` (cài đặt `GeometryKernel`).
- `apps/web/src/features/vector/**`, `apps/web/src/features/draw/**`.

## Implementation steps

1. Mô hình và thuật toán vector network trong TS: tìm region từ đồ thị phẳng (duyệt mặt theo góc), chuyển network sang path để vẽ và hit test.
2. `GeometryKernel` trên CanvasKit: `Path.MakeFromOp`/`makeCombined` cho boolean, `makeStroked` cho outline stroke, `makeSimplified`. Offset = `makeStroked` với độ rộng gấp đôi rồi union (offset dương) hoặc subtract (offset âm).
3. Boolean sống: scene tính kết quả từ con khi con đổi, cache theo version của con.
4. Pencil: lọc điểm, khớp bezier theo thuật toán của Schneider ("An Algorithm for Automatically Fitting Digitized Curves", Graphics Gems 1990).
5. Variable-width: lấy mẫu path, tính pháp tuyến, dựng đường bao theo profile, ra một path tô. Brush kéo giãn: ánh xạ hình brush dọc path. Brush rải mẫu: đặt mẫu theo khoảng cách.
6. Các lệnh menu Vector là hàm thuần trên network, mỗi lệnh một transaction.

## Verification

- Unit vector network: tìm region đúng với hình chữ 8, hai vòng lồng nhau, nhánh hở, điểm bậc 3+.
- Unit từng lệnh menu Vector với network mẫu, kiểm số vertex/segment và hình dạng.
- Golden: boolean bốn phép trên các ca hình tròn chồng, cạnh trùng, điểm tiếp xúc, hình có lỗ. Kết quả vẫn là đường cong (đếm lệnh cubic trong path).
- Fuzz (fast-check): boolean trên đa giác ngẫu nhiên không lỗi, diện tích union ≥ max diện tích hai hình.
- Playwright: vẽ ngôi sao bằng pen có nhánh, tô một region, undo từng điểm.

## Acceptance criteria

- Vẽ lại được icon và hình minh họa vector của màn hình mẫu AC1.
- Mọi mục P06 trong bảng phủ tính năng hoạt động (AC6).

## Risks

| Rủi ro | Khả năng × tác động | Giảm thiểu |
|---|---|---|
| Ca suy biến của path ops (cạnh trùng, tự cắt) | Trung bình × Trung bình | Tiền xử lý `makeSimplified`. Lùi: `clipper2-wasm` trên polygon cho riêng ca đó |
| Tìm region sai với network phức tạp | Trung bình × Trung bình | Fuzz test, giới hạn sai số số thực bằng epsilon cố định |
| Brush và variable-width tốn công hơn dự kiến | Trung bình × Thấp | Làm sau cùng trong phase, không chặn các mục khác |

## Rollback

Không đổi định dạng (vector network có trong schema từ P01). Revert commit.
