---
title: "Phase 11: Styles, variables, thư viện dùng chung"
status: todo
effort: 12pw
depends_on: [phase-10, phase-13]
---

# Phase 11: Styles, variables, thư viện dùng chung

## Context

Styles và variables sống trong container `styles`, `variables` của tài liệu. Giá trị theo mode được resolve ở scene, không ghi vào CRDT. Thư viện: file nguồn publish một phiên bản bất biến lên server. File dùng thư viện giữ bản sao item trong `libraryImports`, nên render không bao giờ cần mở file khác (`architecture.md` mục 4). Cần team và project của P13 để biết thư viện được bật cho ai.

## Requirements

- [ ] Style: paint (màu, gradient, ảnh), text, effect, layout grid. Tạo từ selection, áp, detach, sửa, nhóm theo thư mục bằng tên có `/`. Danh sách Styles khi không chọn gì.
- [ ] Variables panel: collection, mode (light/dark…), variable kiểu color, number, string, boolean, alias tới variable khác, scope (giới hạn property được bind), mô tả.
- [ ] Bind variable vào property (fill, stroke, corner radius, gap, padding, size, opacity, text, visible…). Chọn mode cho frame/page, con kế thừa.
- [ ] Publish thư viện: chọn item (component, style, variable), xem danh sách thay đổi so với phiên bản trước, ghi mô tả, publish.
- [ ] Dùng thư viện: bật thư viện cho file, Assets panel hiện item của thư viện, chèn instance hoặc áp style/variable.
- [ ] Cập nhật: thông báo khi thư viện có bản mới, xem thay đổi, chấp nhận tất cả hoặc từng item. Menu Libraries.

## Files / modules sở hữu

- `packages/engine/tokens/**`, `packages/engine/scene/tokens-stage/**`.
- `apps/web/src/features/{styles,variables,libraries}/**`.
- `apps/server/src/modules/libraries/**` (bảng `library_versions`, file blob của phiên bản).

## Implementation steps

1. Tokens stage trong scene: resolve alias (chặn vòng), chọn giá trị theo mode kế thừa từ cha, áp style và variable lên property trước instance/layout stage cần dùng.
2. Bảng phụ thuộc ngược style/variable -> node để đổi một variable chỉ resolve lại node liên quan.
3. Publish: client gom item theo `key`, tạo gói JSON (kèm ảnh theo hash), gửi lên `apps/server/src/modules/libraries`. Server lưu phiên bản bất biến, phát `event` cho các file đang bật thư viện.
4. Import vào file: copy item vào `libraryImports` theo (key, version). Instance thư viện trỏ vào bản copy. Accept update thay bản copy bằng phiên bản mới trong một transaction.
5. Diff phiên bản: so item theo key, liệt kê thêm/sửa/xóa, hiện hình trước/sau bằng `Renderer.snapshot`.

## Verification

- Unit resolve: alias nhiều tầng, vòng alias bị phát hiện, mode kế thừa đúng qua frame lồng, đổi mode của frame đổi màu toàn bộ con.
- Unit publish/import: file B dùng button từ thư viện A, A sửa và publish, B nhận thông báo, accept thì instance đổi, override của B còn.
- Playwright: tạo collection có light/dark, bind vào màn hình, chuyển mode, chụp hai ảnh khác nhau đúng như mong đợi.
- Hiệu năng: đổi một variable màu dùng ở 5.000 node, resolve lại dưới 30 ms.

## Acceptance criteria

- Dựng được design system có light/dark dùng chung giữa hai file (tiêu chí pha 2 trong báo cáo brainstorm, hỗ trợ AC1).
- Mọi mục P11 trong bảng phủ tính năng hoạt động (AC6).

## Risks

| Rủi ro | Khả năng × tác động | Giảm thiểu |
|---|---|---|
| Accept update ghi đè override hoặc làm vỡ instance | Trung bình × Cao | Override lưu theo đường dẫn id, bản copy theo version. Có test trước/sau |
| Gói thư viện lớn (nhiều ảnh) | Thấp × Thấp | Ảnh theo hash, dùng lại blob có sẵn |

## Rollback

Bảng `library_versions` chỉ thêm. Revert commit. File đã import item thư viện vẫn render bằng bản copy trong `libraryImports`.
