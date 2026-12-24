---
title: "Phase 04: Fill, stroke, effect, mask"
status: todo
effort: 10pw
depends_on: [phase-03]
---

# Phase 04: Fill, stroke, effect, mask

## Context

Mở rộng phần hình của bản đầu lên đủ các thuộc tính hiển thị ở nhóm 4 (mục 3) và panel Design (mục 8). Mọi paint và effect đi qua `RenderNode` (`architecture.md` mục 5) để export ở P08 dùng lại.

## Requirements

- [ ] Nhiều fill trên một node, kéo đổi thứ tự, ẩn từng fill. Kiểu: solid, gradient linear, radial, angular, diamond. Editor gradient trên canvas (kéo điểm đầu/cuối, thêm/xóa stop).
- [ ] Stroke: nhiều stroke, align inside/center/outside, weight, weight từng cạnh cho rect/frame, dash, cap (gồm mũi tên cho line), join, miter.
- [ ] Effect: drop shadow, inner shadow (offset, blur, spread, màu, "show behind transparent areas"), layer blur, background blur, noise, texture.
- [ ] Opacity, blend mode (đủ các mode Skia hỗ trợ), corner radius từng góc, corner smoothing.
- [ ] Mask (Use as mask: alpha và vector), Convert to section, preset kích thước frame, màu nền page, Selection colors (liệt kê và đổi màu hàng loạt).
- [ ] Tool Slice ⌃⇧S tạo vùng slice (export ở P08).
- [ ] Color picker của app: HEX, RGB, HSL, HSB, eyedropper (`EyeDropper` API nếu trình duyệt có, nếu không thì lấy mẫu từ canvas).

## Files / modules sở hữu

- `apps/web/src/features/appearance/**`, `apps/web/src/features/slice/**`.
- `packages/engine/scene/paint/**`, `packages/renderer/canvaskit/paint/**`.

## Implementation steps

1. Ánh xạ paint sang CanvasKit: linear (`MakeLinearGradient`), radial (`MakeRadialGradient`), angular (`MakeSweepGradient`), diamond (SkSL qua `RuntimeEffect`, kiểm cờ `CanvasKit.rt_effect` lúc khởi động), noise (`MakeFractalNoise`/`MakeTurbulence`), texture (shader ảnh lặp).
2. Stroke align: inside = clip theo path rồi vẽ stroke gấp đôi; outside = vẽ stroke gấp đôi rồi trừ vùng fill. Stroke từng cạnh dựng thành path riêng.
3. Effect: `ImageFilter.MakeDropShadow`, inner shadow bằng ghép filter, layer blur `ImageFilter.MakeBlur`, background blur bằng `saveLayer` với backdrop filter.
4. Corner smoothing: dựng path theo thuật toán công khai trong `figma-squircle` (MIT, npm 1.1.0). Tham khảo cách tính, viết lại trong `engine/geometry`.
5. Mask: node mask cắt các sibling phía trên trong cùng cha. Scene sinh nhóm clip trong render tree.
6. Panel Design các mục tương ứng, mỗi mục là một section trong feature `appearance`.

## Verification

- Golden image cho từng loại paint, stroke align, effect, blend mode, mask, corner smoothing (so bằng pixelmatch, sai số nhỏ cố định).
- Unit: stroke từng cạnh và corner smoothing sinh path có bounds đúng.
- Playwright: thêm 3 fill, đổi thứ tự, undo từng bước. Hai người cùng đổi fill của một node: kết quả hội tụ, một giá trị thắng.
- Hiệu năng: 1.000 node có drop shadow và background blur vẫn pan/zoom p95 ≤ 16,7 ms (nhờ cache picture).

## Acceptance criteria

- Mọi mục P04 trong bảng phủ tính năng hoạt động trên bốn trình duyệt (AC6, AC7).
- Dựng được phần màu sắc, bóng, bo góc của màn hình mẫu dùng cho AC1.

## Risks

| Rủi ro | Khả năng × tác động | Giảm thiểu |
|---|---|---|
| Background blur nhiều lớp tốn GPU | Trung bình × Trung bình | Cache theo node, giảm chất lượng khi đang pan/zoom, vẽ lại khi dừng |
| `RuntimeEffect` không có trên một trình duyệt | Thấp × Thấp | Lùi: diamond gradient dựng bằng 4 gradient tuyến tính cắt theo phần tư |

## Rollback

Property đã có trong schema từ P01 với giá trị mặc định, nên phase này không đổi định dạng tài liệu. Revert commit là đủ. Tài liệu đã dùng các property này vẫn mở được ở bản cũ: bản cũ bỏ qua khi vẽ nhưng không xóa giá trị.
