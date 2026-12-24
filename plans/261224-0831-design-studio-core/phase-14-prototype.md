---
title: "Phase 14: Prototype và trình chiếu"
status: todo
effort: 13pw
depends_on: [phase-08, phase-09, phase-10, phase-11]
---

# Phase 14: Prototype và trình chiếu

## Context

Interaction lưu trên node (property `reactions`, có trong schema). Player dùng cùng scene và renderer với editor, thêm trạng thái runtime (frame hiện tại, overlay đang mở, giá trị variable, vị trí cuộn), nên prototype luôn khớp với thiết kế. Cần video fill (P08), auto layout (P09), variant cho interactive components (P10) và variables (P11).

## Requirements

- [ ] Tab Prototype: kéo nút tròn từ layer sang frame để nối, Add action, flow starting point (nhiều flow mỗi page, có tên), thiết bị và kích thước khung xem.
- [ ] Trigger: on click/tap, on drag, while hovering, while pressing, mouse enter/leave/down/up, key/gamepad, after delay.
- [ ] Action: navigate to, change to (variant), back, scroll to, open link, open overlay, swap overlay, close overlay, set variable, conditional (if/else theo biểu thức trên variable).
- [ ] Animation: instant, dissolve, smart animate, move in/out, push, slide in/out. Easing có sẵn, cubic-bezier tùy chỉnh, spring. Thời lượng.
- [ ] Overlay: vị trí (giữa, các góc, thủ công), đóng khi click ngoài, nền mờ.
- [ ] Scroll overflow (ngang, dọc, cả hai) và vị trí fixed/sticky khi cuộn.
- [ ] Interactive components: interaction đặt trên variant, mọi instance tự có.
- [ ] Video fill phát trong player.
- [ ] Present/Play: mở player ở tab mới, phím tắt chuyển flow, restart, hiện vùng bấm được khi click sai chỗ. Xem trong editor (preview nhỏ).

## Files / modules sở hữu

- `packages/engine/prototype/**`.
- `apps/web/src/present/**`, `apps/web/src/features/prototype/**`.

## Implementation steps

1. Mô hình interaction và hàm kiểm tính hợp lệ (đích bị xóa thì đánh dấu lỗi trong panel).
2. Runtime: máy trạng thái của player, xử lý trigger từ sự kiện chuột/phím, hàng đợi action, trạng thái variable cục bộ của phiên xem.
3. Transition: dựng hai scene (nguồn, đích) và nội suy. Smart animate: ghép lớp theo tên và đường dẫn tên giữa hai frame, nội suy transform, kích thước, opacity, fill, corner radius. Lớp không ghép được thì mờ dần vào/ra.
4. Scroll và fixed: viewport con trong player có cuộn, lớp fixed vẽ sau cùng theo vị trí khung xem.
5. Biểu thức conditional: bộ phân tích nhỏ hỗ trợ so sánh, `and`/`or`/`not`, cộng trừ nhân chia, nối chuỗi. Không dùng `eval`.

## Verification

- Unit smart animate: ghép lớp đúng theo tên, nội suy tại t=0, 0,5, 1 cho đúng giá trị.
- Unit biểu thức: bảng test cho toán tử, ưu tiên, lỗi cú pháp không làm sập player.
- Playwright: prototype 5 màn của màn hình mẫu AC1 có click-through, hover đổi variant, overlay, scroll. Chạy hết flow không lỗi trên bốn trình duyệt.
- Hiệu năng: smart animate giữa hai frame 300 lớp giữ p95 frame ≤ 16,7 ms.

## Acceptance criteria

- Click-through prototype có chuyển động (tiêu chí pha 4 trong báo cáo brainstorm).
- Mọi mục P14 trong bảng phủ tính năng hoạt động (AC6, AC7).

## Risks

| Rủi ro | Khả năng × tác động | Giảm thiểu |
|---|---|---|
| Smart animate ghép sai lớp khi tên trùng | Trung bình × Trung bình | Ưu tiên đường dẫn tên đầy đủ, sau đó thứ tự. Tài liệu hóa quy tắc |

## Rollback

Không đổi định dạng. Revert commit. Interaction đã tạo vẫn nằm trong tài liệu.
