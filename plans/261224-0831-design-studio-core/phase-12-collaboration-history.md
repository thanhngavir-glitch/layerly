---
title: "Phase 12: Comment, theo dõi, version history, branching"
status: todo
effort: 12pw
depends_on: [phase-03]
---

# Phase 12: Comment, theo dõi, version history, branching

## Context

Phần đồng bộ, cursor và selection đã có từ P02–P03. Phase này thêm các tính năng cộng tác còn lại của nhóm 10. Chạy song song được với nhánh thiết kế (P04–P11) vì sở hữu thư mục riêng. Version và branch dựa trên `forkAt` và `revertTo` của Loro (https://loro.dev/docs/tutorial/time_travel, https://loro.dev/docs/api/js). Comment lưu trong Postgres, không trong tài liệu, vì comment không cần merge và cần truy vấn theo người.

## Requirements

- [ ] Comment (C): ghim vào điểm trên canvas hoặc vào node (di chuyển theo node), thread, trả lời, sửa, xóa, resolve, reaction emoji, nhắc tên (@), lọc theo trạng thái/người. Người có quyền xem cũng comment được. View > Comments.
- [ ] Thông báo trong app khi được nhắc tên hoặc có trả lời (app không gửi mail).
- [ ] Annotation gắn vào node (ghi chú + property được chọn để hiện), View > Annotations.
- [ ] Sticky note (S) là node ghi chú trong file Design (không phải whiteboard), View > Stickies.
- [ ] Observation: click avatar để theo dõi viewport của người đó. Spotlight (không có audio): mời mọi người theo dõi mình. View > Multiplayer cursors.
- [ ] Version history: tự lưu checkpoint theo thời gian hoạt động, File > Save to version history (có tên, mô tả), Show version history: xem bản cũ (chỉ đọc), khôi phục, nhân bản thành file mới.
- [ ] Branching: File > Create branch, sửa trên branch, xem thay đổi so với main, giải quyết xung đột (cùng node, cùng property đổi ở cả hai bên), merge, lưu trữ branch.

## Files / modules sở hữu

- `apps/web/src/features/{comments,annotations,sticky,observation,versions,branches}/**`.
- `apps/server/src/modules/{comments,notifications,versions,branches}/**`.

## Implementation steps

1. Comment: bảng `comments` (file, thread, tác giả, nội dung, neo là node id + offset hoặc tọa độ page, resolved), `comment_reactions`, `notifications`. REST + `event` qua socket để cập nhật realtime. Pin vẽ qua `setOverlay`.
2. Annotation là property của node (có trong schema), nên đi theo tài liệu và version. Sticky là node `STICKY`.
3. Observation: đọc viewport của người được theo dõi từ presence, áp vào camera. Spotlight là `event` gửi cả phòng.
4. Version: bảng `versions` (file, frontiers, tên, mô tả, tác giả, thời điểm). Checkpoint tự động sau mỗi 30 phút có chỉnh sửa. Xem bản cũ: server trả snapshot, client `forkAt(frontiers)` vào một doc chỉ đọc. Khôi phục: `revertTo(frontiers)`, theo tài liệu API của Loro là sinh op nghịch đảo, nên người khác đang mở vẫn sync bình thường. Khôi phục là commit local nên kỳ vọng undo được; test bên dưới kiểm điều này.
5. Branch: bảng `branches` (file gốc, file branch, frontiers lúc tạo). Tạo: `forkAt` rồi lưu thành file mới. So sánh: liệt kê node và property đổi ở mỗi bên từ điểm fork, đánh dấu xung đột. Merge: import update của branch vào main (CRDT tự hợp nhất), rồi với mỗi xung đột người dùng chọn phía nào thì ghi lại giá trị phía đó bằng op mới.

## Verification

- Comment: Playwright hai người, A comment ghim vào node, B thấy ngay, A di chuyển node thì pin đi theo, B trả lời và nhắc tên A, A có thông báo.
- Version: tạo 3 version, khôi phục version 1 khi B đang sửa, B thấy tài liệu về version 1 mà không mất kết nối. Undo khôi phục thì về trạng thái trước đó.
- Branch: tạo branch, sửa cùng một fill ở cả main và branch, merge hiện đúng một xung đột, chọn phía branch thì kết quả là màu của branch. Thay đổi không xung đột ở hai bên đều còn.
- Observation: B theo dõi A, A pan, viewport của B đổi theo trong dưới 150 ms.
- Spotlight: A bật spotlight, B và C tự theo dõi viewport của A, bấm Esc thì thoát.

## Acceptance criteria

- Có version history và comment hoạt động đầy đủ (AC5, phần quyền ở P13).
- Mọi mục P12 trong bảng phủ tính năng hoạt động (AC6).

## Risks

| Rủi ro | Khả năng × tác động | Giảm thiểu |
|---|---|---|
| Lịch sử tài liệu lớn dần vì giữ đủ lịch sử để xem version | Trung bình × Trung bình | Theo dõi kích thước snapshot. Khi vượt ngưỡng: lưu snapshot đầy đủ ra thư mục lưu trữ, tiếp tục bằng shallow snapshot (Loro ghi rõ chỉ sync được với peer có version sau điểm shallow, nên chỉ làm khi không còn branch mở) |
| Neo comment vào node đã xóa | Trung bình × Thấp | Pin rơi về tọa độ cuối cùng, ghi chú "layer đã xóa" |

## Rollback

Bảng mới chỉ thêm. Revert commit. Branch đã tạo là file bình thường, vẫn mở được.
