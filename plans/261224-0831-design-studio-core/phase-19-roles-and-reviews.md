---
title: "Phase 19: Vai trò và góp ý trên phiên bản PSD"
status: done
effort: 2pw
depends_on: [phase-12, phase-13, phase-18]
---

# Phase 19: Vai trò và góp ý trên phiên bản PSD

## Context

Người dùng yêu cầu ngày 2026-12-25: người phụ trách theo dõi được các bản chỉnh sửa PSD và góp ý trên đó "mà không ảnh hưởng đến file". Sau đó đổi công tắc "leader" thành vai trò của team: Admin, Boss, Lead, Dev, Art. Bổ sung cùng ngày: góp ý đã xong phải mờ đi để không làm rối góp ý chưa xong.

Phase này làm trước phần quyền của P13 và phần comment của P12 mà team cần ngay.

## Requirements

- [x] **Vai trò:** mỗi tài khoản một vai trò, admin đổi ở trang Accounts, có hiệu lực ngay. Server chặn mọi việc không được làm bằng 403 và một mã lý do. Bảng quyền: [docs/demo.md](../../docs/demo.md#vai-trò).
- [x] **Góp ý trên phiên bản:** ghim vào ảnh hoặc góp ý chung, trả lời, resolve, mở lại, sửa và xóa lời của mình, nhắc tên.
- [x] **Số góp ý chưa xong** ở thẻ PSD, trang xem PSD và từng phiên bản.
- [x] **Reviews:** các bản vừa lưu trong toàn kho, bản mới từ lần xem trước, lọc bản còn góp ý chưa xong.
- [x] **Thông báo** cho người lưu bản đó, người tham gia và người được nhắc tên.
- [x] **Không ảnh hưởng file:** hash, số phiên bản, thứ tự và máy đã nối không đổi.
- [x] **Dọn dẹp:** phiên bản còn góp ý chưa xong không bị dọn.
- [x] **Góp ý đã xong mờ đi** ở cả file thiết kế và PSD.
- [x] **Mất quyền lưu** thì file đã nối ngừng đồng bộ cả hai chiều.

## Quyết định thiết kế

- **Bảng riêng, chung cách làm.** `comment_threads` có `file_id`, `page_id`, `x`, `y` bắt buộc. Cho phép trống là đổi cấu trúc mà bản code cũ đang dựa vào, nên góp ý PSD có bảng riêng (`psd_comment_threads`, `psd_comments`, `psd_comment_notices`). Phần trả lời, sửa, xóa, nhắc tên, thông báo chỉ viết một lần trong `Discussions` và cả hai loại cùng dùng. Ở web, một góp ý, một pin và một dòng danh sách cũng là component chung.
- **Ghim theo tỷ lệ ảnh** (0 tới 1), nên đúng ở mọi mức zoom và không phụ thuộc kích thước ảnh xem trước.
- **Quyền kiểm hai lần khi lưu PSD:** trước khi nhận nội dung, và trong transaction tạo phiên bản với khóa trên dòng của người dùng. Bị đổi vai trò giữa lúc tải lên thì không lưu được.
- **`is_admin` giữ nguyên và thắng `role`,** để bản code cũ vẫn đọc đúng ai là admin.
- **Sự kiện góp ý tách khỏi sự kiện file** trên socket của kho, nên phần đồng bộ bỏ qua chúng.

## Files / modules sở hữu

- `apps/server/src/modules/permissions/**`: bảng quyền.
- `apps/server/src/modules/comments/discussions.ts`: phần chung của hai loại góp ý.
- `apps/server/src/modules/psd-library/{reviews,review-routes}.ts`.
- `apps/server/src/db/migrations/0005_roles_and_reviews.sql`.
- `apps/web/src/app/{roles,account}.ts`, `apps/web/src/features/psd-review/**`.
- `apps/web/src/editor/Comment{Item,Message,Pin}.tsx`: tách từ comment của editor để dùng chung.

## Verification

- **Server:** bảng mọi quyền × mọi vai trò; đổi vai trò không cần đăng nhập lại; hạ quyền giữa lúc tải lên; admin cuối cùng; góp ý đồng thời, dọn dẹp, thông báo. Chạy với ổ đĩa và S3.
- **Migration:** database có sẵn người dùng, và câu insert của bản code cũ.
- **E2E ba trình duyệt:** Lead góp ý, Art trả lời, resolve và lưu bản mới; Art không mở được góp ý; Dev không ghi được PSD; đổi vai trò thì màn hình người kia đổi theo; góp ý đã xong mờ và không che góp ý chưa xong.
- **E2E Chromium, file đã nối:** góp ý không gây một yêu cầu nào tới nội dung file; hạ quyền thì hai chiều đều dừng, có lại quyền thì hỏi chọn bản.

## Risks

| Rủi ro | Khả năng × tác động | Giảm thiểu |
|---|---|---|
| Nâng cấp xong mọi người là Art, người phụ trách chưa góp ý được | Chắc chắn × Thấp | Ghi trong `docs/share.md`; admin chọn vai trò một lần |
| Ảnh xem trước tối đa 2048 pixel, zoom sâu không thấy từng pixel | Chắc chắn × Thấp | Mở trang xem PSD để soi |
| Phiên bản có góp ý bị bỏ quên không bao giờ được dọn | Trung bình × Thấp | Tab "With unresolved comments" ở Reviews |

## Rollback

Migration chỉ thêm. Code cũ chạy được trên database đã migrate, nhưng khi đó: mọi tài khoản lại ghi được kho PSD và mở được góp ý, góp ý PSD không hiện, và lần dọn của code cũ xóa cả phiên bản còn góp ý chưa xong cùng các góp ý đó. Quay lui thì nên tăng `PSD_VERSIONS_KEEP` và `PSD_VERSIONS_DAYS` trước.
