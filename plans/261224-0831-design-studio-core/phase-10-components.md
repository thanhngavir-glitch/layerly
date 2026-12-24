---
title: "Phase 10: Components, variants, instances"
status: todo
effort: 14pw
depends_on: [phase-09]
---

# Phase 10: Components, variants, instances

## Context

Instance chỉ lưu tham chiếu tới component, override và giá trị property. Lớp con được scene expand lúc resolve, không ghi vào CRDT (`architecture.md` mục 4). Sửa main component vì vậy lan tới mọi instance mà không sinh op. Đây là phần lan truyền khó thứ ba trong báo cáo brainstorm (mục 5), cần test kỹ.

## Requirements

- [ ] Create component (⌥⌘K), tạo nhiều component một lúc, component set (variants) với property variant, đổi tên giá trị variant.
- [ ] Instance: kéo từ Assets panel, copy từ main. Override mọi property hiển thị, text, swap instance lồng nhau. Reset override (từng property hoặc toàn bộ), Detach, Go to main component, Push override về main.
- [ ] Component properties: boolean (ẩn/hiện lớp), text, instance swap (có danh sách gợi ý), slot.
- [ ] Nested instance, hiện property của instance lồng trong panel cha.
- [ ] Resize instance: con theo constraints (dùng `applyConstraints` của P05) hoặc auto layout (P09).
- [ ] Assets panel (thanh trái): component trong file, tìm kiếm, kéo vào canvas.
- [ ] Main component bị xóa: instance hiện placeholder có cảnh báo, lệnh "Khôi phục component" hoặc "Detach".

## Files / modules sở hữu

- `packages/engine/components/**`, `packages/engine/scene/instance-stage/**`.
- `apps/web/src/features/components/**`, `apps/web/src/features/assets/**`.

## Implementation steps

1. Instance stage trong scene: expand cây component, áp override theo đường dẫn id, áp component property, đệ quy cho nested instance, có chặn vòng lặp (component chứa instance của chính nó).
2. Bảng phụ thuộc ngược component -> instance. Đổi node trong component thì đánh dấu bẩn mọi instance dùng nó.
3. ID của lớp con trong instance là ID tổng hợp (id instance + đường dẫn), ổn định để selection, comment và prototype trỏ vào.
4. Override được lưu theo đường dẫn id, nên đổi tên hay đổi thứ tự lớp trong main không làm mất override. Xóa lớp trong main thì override của lớp đó bị bỏ qua (giữ dữ liệu, không hiện).
5. Swap variant: giữ override có cùng đường dẫn theo tên lớp khi chuyển variant (quy tắc giữ override theo tên).
6. Panel instance: hiện property, đánh dấu property bị override, nút reset.

## Verification

- Unit lan truyền: sửa fill của lớp trong main, 1.000 instance đổi theo, override của instance vẫn giữ.
- Unit nested: instance A chứa instance B, override text trong B từ A, đổi variant của B, override còn khi tên lớp khớp.
- Unit vòng lặp: component chứa instance của chính nó bị chặn khi tạo, nếu có từ merge thì scene dừng expand và cảnh báo.
- Hội tụ: A sửa main, B override instance cùng lúc, mọi client cùng kết quả.
- Hiệu năng: 2.000 instance của một component 50 lớp, sửa main, resolve lại dưới 50 ms.
- Playwright: tạo button có variant (default/hover/disabled) và property text, đặt 10 instance, đổi variant từng cái.

## Acceptance criteria

- Dựng được component và variant cho các nút, ô nhập, card của màn hình mẫu AC1.
- Mọi mục P10 trong bảng phủ tính năng hoạt động (AC6).

## Risks

| Rủi ro | Khả năng × tác động | Giảm thiểu |
|---|---|---|
| Quy tắc giữ override khi swap gây bất ngờ | Trung bình × Trung bình | Viết quy tắc thành bảng test, hiện thông báo khi override bị bỏ |
| Resolve chậm khi instance lồng sâu | Trung bình × Cao | Cache theo (component version, override hash), chỉ resolve instance trong vùng nhìn trước |

## Rollback

Không đổi định dạng (property instance có từ P01). Revert commit. Instance mở ở bản cũ hiện placeholder thay vì nội dung, dữ liệu không mất.
