---
title: "Phase 13: Team, project, trình duyệt file, quyền, chia sẻ"
status: todo
effort: 8pw
depends_on: [phase-03]
---

# Phase 13: Team, project, trình duyệt file, quyền, chia sẻ

## Context

P02 cho mọi user đăng nhập quyền `editor` qua một hàm duy nhất `roleFor(user, file)`. Phase này thay hàm đó bằng mô hình quyền thật và làm trình duyệt file đầy đủ. Chạy song song được với P12 và nhánh thiết kế. Người dùng tự đăng ký tài khoản (P03, đổi 2026-12-24 14:49). Khóa/mở, đặt lại mật khẩu và cấp quyền admin nằm ở trang Admin của P03. Lịch sử: trước đó là tài khoản do admin tạo kèm link mời (14:28), và trước nữa là khóa trực tiếp trong DB.

## Requirements

- [ ] Team (một team mặc định tạo sẵn, user mới tự vào), project trong team, file trong project hoặc trong Drafts cá nhân. Bảng `projects` (folder) đã có từ P16. Phase này thêm team và quyền vào chính bảng đó, và cho file thiết kế nằm cùng folder với PSD.
- [ ] Trash và trình duyệt file hiện cả PSD (P16) lẫn file thiết kế. `roleFor` áp cho cả hai.
- [ ] Quyền: team có thành viên và admin. Project và file có `viewer`, `editor`, `owner`. Quyền file kế thừa từ project, cấp riêng được ghi đè.
- [ ] Share: mời người dùng đã có tài khoản theo email. Người chưa có tài khoản thì tự đăng ký trước (P03); nếu `ALLOW_SIGNUP=false` thì admin tạo bằng `pnpm admin:create`. Link chia sẻ với quyền xem hoặc sửa cho mọi người đã đăng nhập, thu hồi link.
- [ ] Trình duyệt file: Recents, Drafts, project (All folders), Starred, Trash (khôi phục, xóa hẳn), tab Recently viewed / Shared files / Shared folders, xem lưới hoặc danh sách, sắp xếp, tìm theo tên file và project.
- [ ] Thumbnail file (frame được chọn qua Set as thumbnail, mặc định frame đầu tiên).
- [ ] File > Duplicate (nhân bản file trên server). Save local copy và mở `.dstudio` thuộc P08.
- [ ] Offline cache: file đã mở được lưu trong IndexedDB, mở và sửa được khi mất mạng, đồng bộ khi có mạng lại. Chỉ báo trạng thái offline.
- [ ] Viewer: editor ở chế độ chỉ đọc (vẫn comment, xem prototype, export).

## Files / modules sở hữu

- `apps/server/src/modules/{teams,permissions,share-links,search}/**`, mở rộng `apps/server/src/modules/projects/**` (P16 tạo), thay thân hàm `roleFor` trong `apps/server/src/modules/permissions/`.
- `apps/web/src/files/**` (thay danh sách tối thiểu của P03), `apps/web/src/features/{share,offline}/**`.
- `packages/document/sync/offline/**`.

## Implementation steps

1. Bảng `teams`, `team_members`, `projects`, `file_access`, `project_access`, `share_links`, `stars`, `file_views`; thêm cột `deleted_at`, `thumbnail_blob`, `project_id` vào `files` (migration chỉ thêm).
2. `roleFor`: quyền riêng của file > quyền project > link chia sẻ > không có quyền. Kết quả cache theo phòng, thay đổi quyền phát `event` để client đổi chế độ ngay và socket chặn ghi ngay.
3. REST cho trình duyệt file, tìm bằng `ILIKE` trên tên (đủ cho quy mô một team).
4. Thumbnail: client chụp bằng `Renderer.snapshot` khi đóng file hoặc mỗi 10 phút có sửa, upload blob.
5. Offline: lưu snapshot, update chưa ack và peer ID cùng nhau trong IndexedDB (`idb` 8.0.4, ISC). Khi mở lại, nạp dữ liệu local trước rồi mới nhận update từ server, đúng cảnh báo về dùng lại peer ID trong tài liệu Loro. Hết phiên đăng nhập thì xóa cache.

## Verification

- Bảng test `roleFor` cho mọi tổ hợp quyền team/project/file/link.
- Viewer mở file: UI chỉ đọc, gửi `update` thủ công qua socket bị từ chối, comment được.
- Thu hồi quyền khi người đó đang mở file: trong 1 giây chuyển sang chỉ đọc hoặc bị đóng.
- Offline: Playwright tắt mạng, sửa 20 thao tác, bật mạng, người khác thấy đủ thay đổi, không trùng op.
- Trash: xóa, khôi phục, xóa hẳn (snapshot và update của file bị xóa khỏi DB và volume).

## Acceptance criteria

- Chia sẻ theo quyền xem/sửa hoạt động và được chặn ở server (AC5).
- Mọi mục P13 trong bảng phủ tính năng hoạt động (AC6).

## Risks

| Rủi ro | Khả năng × tác động | Giảm thiểu |
|---|---|---|
| Offline dùng lại peer ID sai cách làm trùng op | Thấp × Cao | Peer ID chỉ dùng lại khi đã nạp dữ liệu local đi kèm. Không có dữ liệu local thì peer ID mới. Có test |
| Kế thừa quyền khó hiểu với người dùng | Trung bình × Thấp | Dialog Share hiện rõ quyền đến từ đâu |

## Rollback

Migration chỉ thêm. Quay về bản cũ thì `roleFor` trả `editor` cho mọi người như P02, dữ liệu quyền giữ nguyên để dùng khi nâng lại.
