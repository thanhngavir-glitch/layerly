---
title: "Phase 05: Độ chính xác, constraints, sắp xếp"
status: todo
effort: 8pw
depends_on: [phase-03]
---

# Phase 05: Độ chính xác, constraints, sắp xếp

## Context

Các công cụ giúp đặt layer chính xác: ruler, guide, snapping, đo khoảng cách, constraints, layout grid, và menu Arrange. Chạy song song được với P04 vì sở hữu thư mục khác. Guide, đường snap, số đo được vẽ qua `setOverlay`, không vào render tree.

## Requirements

- [ ] Ruler (bật/tắt ⇧R), kéo guide từ ruler, guide theo page và theo frame, xóa/khóa guide.
- [ ] Pixel grid khi zoom lớn, pixel preview, outlines view, mask/frame outlines.
- [ ] Snapping: theo hình học (cạnh, tâm, điểm path), theo object (khoảng cách đều giữa các object), theo pixel grid. Preferences: bật/tắt từng loại, nudge amount nhỏ/lớn.
- [ ] Đo khoảng cách khi giữ ⌥/Alt và hover.
- [ ] Smart selection: chọn nhóm object cách đều, kéo handle đổi khoảng cách, kéo đổi chỗ.
- [ ] Constraints (left/right/left-right/center/scale và tương ứng chiều dọc), áp khi resize frame cha. Hàm `applyConstraints` dùng chung cho editor và cho instance resize ở P10.
- [ ] Layout grid (columns, rows, grid; stretch/left/center/right; gutter, margin, count), Layout guide trong panel, View > Layout guides.
- [ ] Panel Position: căn 6 hướng. Arrange: round to pixel, align ×6, tidy up, pack, distribute ×8.

## Files / modules sở hữu

- `apps/web/src/features/precision/**`, `apps/web/src/features/arrange/**`.
- `packages/engine/editor/snapping/**`, `packages/engine/layout/constraints/**`, `packages/engine/layout/grid-guides/**`.

## Implementation steps

1. Snapping trong `engine/editor/snapping`: lấy ứng viên từ spatial index trong vùng nhìn, tính điểm gần nhất theo ngưỡng pixel màn hình, trả đường snap cho overlay.
2. Ruler và guide: guide lưu trong property của page/frame (đã có trong schema).
3. Constraints: hàm thuần trong `engine/layout/constraints`, test bằng bảng.
4. Layout grid: tính vạch grid trong scene để snapping và overlay dùng chung.
5. Arrange: lệnh thuần trên danh sách bounds, mỗi lệnh một transaction.

## Verification

- Unit bảng cho constraints: mỗi tổ hợp ngang/dọc với resize cha tăng, giảm, đổi tỷ lệ.
- Unit cho tidy up, pack, distribute, align với bounds đã xoay.
- Unit snapping: điểm gần ngưỡng hút đúng, ngoài ngưỡng không hút, tắt snap thì không hút.
- Playwright: kéo rect sát rect khác thấy đường snap và số đo. Kéo guide từ ruler, reload, guide còn.

## Acceptance criteria

- Mọi mục P05 trong bảng phủ tính năng hoạt động (AC6).
- Đặt layer theo layout grid 12 cột của màn hình mẫu AC1 với sai số 0 px.

## Risks

| Rủi ro | Khả năng × tác động | Giảm thiểu |
|---|---|---|
| Snapping chậm khi nhiều node | Trung bình × Trung bình | Chỉ xét ứng viên trong vùng nhìn từ spatial index, giới hạn số ứng viên |
| Constraints khác kỳ vọng ở node đã xoay | Trung bình × Thấp | Tính trong hệ tọa độ của cha, có test node xoay |

## Rollback

Không đổi định dạng tài liệu. Revert commit.
