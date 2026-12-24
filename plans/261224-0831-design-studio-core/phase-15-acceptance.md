---
title: "Phase 15: Nghiệm thu"
status: todo
effort: 6pw
depends_on: [phase-01, phase-02, phase-03, phase-04, phase-05, phase-06, phase-07, phase-08, phase-09, phase-10, phase-11, phase-12, phase-13, phase-14, phase-16, phase-17]
---

# Phase 15: Nghiệm thu

## Context

Kiểm toàn bộ acceptance criteria của báo cáo brainstorm (mục 10) trên bản cài thật ở server công ty, sửa phần không đạt, và hoàn thiện tài liệu vận hành. Các phase trước đã có test riêng. Phase này đo trên hệ thống thật với người thật.

## Requirements

- [ ] Chạy checklist `feature-coverage.md`: mỗi dòng có người kiểm và kết quả.
- [ ] Đo hiệu năng và độ trễ trên bản cài thật và máy tham chiếu ghi ở P01.
- [ ] Buổi thử 5 người cùng sửa một file.
- [ ] Dựng lại màn hình thật của team.
- [ ] Kiểm export trên bộ mẫu và trên màn hình thật.
- [ ] Diễn tập backup/restore và nâng cấp/rollback trên server công ty.
- [ ] Diễn tập tài khoản trên bản cài thật:
  - người cài đăng ký đầu tiên và thành admin;
  - cả team tự đăng ký;
  - admin đặt lại mật khẩu cho một người, khóa rồi mở một người, cấp rồi thu quyền admin của một người;
  - bật `ALLOW_SIGNUP=false` thì đăng ký bị chặn, người đã có tài khoản vẫn vào được;
  - quyết định giữ hay tắt đăng ký mở cho bản chạy thật.
- [ ] Hoàn thiện `infra/README.md` và `docs/` (hướng dẫn người dùng ngắn, phím tắt, giới hạn đã biết).

## Files / modules sở hữu

- `tests/acceptance/**` (script đo và kịch bản Playwright nhiều người).
- `docs/**`, `infra/README.md` (chỉ cập nhật nội dung).
- Sửa lỗi phát sinh: theo thư mục của phase gốc, mỗi lỗi một commit.

## Implementation steps

1. Tạo file thử 10.000 node từ màn hình thật nhân bản (frame, text, ảnh, instance, auto layout).
2. Script đo frame time trong trình duyệt (p50, p95, p99) khi pan/zoom/chọn/kéo, trên Chrome, Edge, Safari, Firefox.
3. Script 5 client (Playwright, 5 context ở 5 máy trong LAN nếu có) sửa ngẫu nhiên 30 phút, đo độ trễ đồng bộ, so trạng thái cuối.
4. Buổi thử thật: 5 thành viên cùng dựng một màn hình trong 1 giờ, mỗi người undo vài lần, ghi lại mọi bất thường.
5. Dựng lại một màn hình thật: một file UI game hiện có của team bằng frame, shape, vector, text, ảnh, auto layout, component/variant. Export PNG/SVG/PDF và so với canvas.
6. Diễn tập: `backup.sh`, xóa volume trên máy thử, restore, mở file. Nâng cấp lên bản mới rồi rollback về tag cũ.

## Verification (ứng với acceptance criteria của báo cáo)

| AC | Đo bằng | Đạt khi |
|---|---|---|
| AC1 Dựng lại màn hình thật | Bước 5, so ảnh export với ảnh gốc của team | Người trong team xác nhận giống bản gốc. Dùng đủ frame, shape, vector, text, ảnh, auto layout, component/variant |
| AC2 5 người không mất dữ liệu, thấy nhau, undo riêng | Bước 3 và 4 | Trạng thái cuối của 5 client và server giống hệt. Không thao tác nào bị mất. Mỗi lần undo chỉ hoàn tác thao tác của người bấm |
| AC3 Export đúng canvas | Bộ 30 frame mẫu của P08 và màn hình thật | Đạt ngưỡng pixel lệch của P08 |
| AC4 60fps với 10.000 node; sync dưới 150 ms trong LAN | Bước 2 và 3 | p95 frame time ≤ 16,7 ms trên máy tham chiếu ở bốn trình duyệt; p95 độ trễ đồng bộ < 150 ms |
| AC5 Version history, comment, chia sẻ xem/sửa | Kịch bản Playwright của P12, P13 chạy trên bản cài thật | Tất cả xanh |
| AC6 Đủ tính năng | Checklist `feature-coverage.md` | Mọi dòng không bị loại trừ đều đạt |
| AC7 Bốn trình duyệt desktop | Toàn bộ Playwright trên Chromium, Firefox, WebKit, cộng kiểm tay trên Edge và Safari thật | Tất cả xanh |
| AC8 Cài trên server công ty | Bước 6 | Cài mới, backup/restore, nâng cấp/rollback đều thành công theo `infra/README.md` |
| AC9 Kho PSD và mở PSD để export | Kịch bản P16, P17 trên bản cài thật với 8 file đại diện F01, F03, F23, F33, F36, F42, F43, F48 | Mọi tiêu chí của P16 và P17 đạt, artist chấp nhận ảnh xuất |

## Acceptance criteria

Tất cả dòng trong bảng trên đạt. Dòng không đạt có ticket sửa và được đo lại.

## Risks

| Rủi ro | Khả năng × tác động | Giảm thiểu |
|---|---|---|
| Không đạt 60fps trên Safari hoặc Firefox | Trung bình × Cao | Đã đo từ P01 và mỗi phase nặng về render. Lùi: renderer trong Worker, giảm chi tiết khi tương tác |
| Kết quả đo phụ thuộc máy | Trung bình × Trung bình | Dùng đúng máy tham chiếu đã ghi trong `docs/benchmarks.md` ở P01 (loại laptop team dùng nhiều nhất) |

## Rollback

Phase chủ yếu đo và sửa lỗi. Mỗi bản sửa là commit riêng, revert được. Bản cài thật luôn được backup trước khi nâng cấp.
