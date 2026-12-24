---
title: "Phase 09: Auto layout và grid layout"
status: todo
effort: 10pw
depends_on: [phase-05, phase-07]
---

# Phase 09: Auto layout và grid layout

## Context

Auto layout chạy bằng Taffy 0.17.0 qua crate `crates/layout` (`architecture.md` mục 9). Kết quả layout là dữ liệu suy ra, tính ở client, không ghi vào CRDT, nên hai người sửa cùng frame không tranh nhau ghi vị trí con. Tính năng cần khớp: hướng vertical/horizontal/grid, wrap, hug/fill/fixed, min/max, gap số hoặc Auto (Between/Around/Evenly), padding, ignore auto layout, baseline (https://help.figma.com/hc/en-us/articles/360040451373).

## Requirements

- [ ] Panel Layout: Freeform, Vertical, Horizontal, Grid; wrap; gap (số hoặc Auto), gap hàng khi wrap; padding chung/theo trục/từng cạnh; căn 9 ô; baseline; canvas stacking; stroke tính vào layout hay không.
- [ ] Resizing của frame và con: hug, fill, fixed; min/max width/height.
- [ ] Ignore auto layout cho con (đặt tự do trong frame, theo constraints).
- [ ] Grid: số hàng/cột, kích thước track (fixed, fill/fr, hug), gap, con chiếm nhiều ô.
- [ ] Add auto layout (⇧A) suy ra hướng và gap từ vị trí con. Object > Suggest auto layout (cùng thuật toán suy luận cho các frame lồng nhau, không dùng AI). Remove all auto layout, Hug/Fill width/height, Resize to fit.
- [ ] Kéo thả đổi thứ tự con trong frame auto layout, có chỉ báo vị trí chèn.
- [ ] Text trong auto layout tự xuống dòng khi frame đổi kích thước.

## Files / modules sở hữu

- `crates/layout/**`, `packages/engine/layout/auto-layout/**`.
- `packages/engine/scene/layout-stage/**`.
- `apps/web/src/features/auto-layout/**`.

## Implementation steps

1. Crate `layout`: nhận cây style dạng mảng phẳng (một lần gọi từ JS), dựng `TaffyTree`, gọi `compute_layout_with_measure` với callback đo text, trả mảng vị trí/kích thước. Build bằng `wasm-pack`.
2. Ánh xạ property sang Taffy `Style` (tên kiểm trên docs.rs của taffy 0.17.0): hug = `auto`; fill theo trục chính = `flex_grow: 1` + `flex_basis: 0`, fill theo trục phụ = `align_self` Stretch; fixed = `length`; min/max = `min_size`/`max_size`; ignore auto layout = `Position::Absolute`; gap Auto = `justify_content` với keyword SpaceBetween/SpaceAround/SpaceEvenly; wrap = `flex_wrap`; grid = `Display::Grid` với `grid_template_columns`/`grid_template_rows`. Đo text qua `compute_layout_with_measure`.
3. Scene stage: chỉ layout lại subtree bẩn, cache kết quả theo version của node và kích thước text.
4. Stroke trong layout: cộng độ dày stroke vào padding trong lớp ánh xạ. Baseline: dùng `align_items` keyword Baseline của Taffy; nếu Taffy không lấy được baseline của text leaf từ hàm đo thì tự căn theo `getLineMetrics` sau khi layout.
5. Thuật toán suy luận hướng và gap cho Add/Suggest auto layout từ bounds của con.

## Verification

- Bảng test golden layout (khoảng 80 ca): mỗi tổ hợp hướng, wrap, hug/fill/fixed, min/max, gap Auto, padding, absolute, grid track. Kết quả so với giá trị mong đợi viết tay.
- Hiệu năng: frame auto layout lồng 5 cấp, 2.000 con, đổi một padding thì layout lại dưới 8 ms.
- Hai người: A đổi gap, B thêm con cùng lúc, kết quả hội tụ, không có op ghi vị trí con.
- Playwright: dựng danh sách card wrap, kéo rộng frame thấy card chảy sang hàng.

## Acceptance criteria

- Dựng được phần list, card, button của màn hình mẫu AC1 bằng auto layout, resize frame cha thì bố cục đúng.
- Mọi mục P09 trong bảng phủ tính năng hoạt động (AC6).

## Risks

| Rủi ro | Khả năng × tác động | Giảm thiểu |
|---|---|---|
| Ngữ nghĩa hug/fill/min/max lệch so với kỳ vọng của người dùng quen Figma | Trung bình × Trung bình | Bảng golden viết từ hành vi mô tả trong tài liệu trợ giúp. Phần lệch không bù được thì viết riêng bằng TS, giữ Taffy cho grid |
| Callback đo text qua biên WASM chậm | Trung bình × Trung bình | Đo trước theo lô, cache theo (nội dung, style, width) |

## Rollback

Không đổi định dạng. Revert commit. Lưu ý: kết quả layout không được lưu, nên nếu quay về bản trước phase này, frame đã bật auto layout sẽ hiện con ở vị trí lưu trong property, có thể lệch so với khi có auto layout. Dữ liệu không mất, nâng lại bản mới thì hiển thị đúng.
