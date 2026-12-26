---
title: "Phase 20: Lưu file thiết kế vào PSD"
status: done
effort: 3pw
depends_on: [phase-16, phase-17, phase-18, phase-19]
---

# Phase 20: Lưu file thiết kế vào PSD

## Context

Người dùng yêu cầu ngày 2026-12-26: bấm "Open as design file" thì vào file thiết kế, bấm Save thì lưu vào PSD trong kho và về tới file PSD trên máy của người đã lấy. Chữ phải vẫn là chữ.

Đã có: phần ghi PSD (`psd-io/save`, vẽ lại chữ và ảnh gộp trong `psd-render`), kho có phiên bản, xung đột, vai trò và đồng bộ với máy (phase 18, 19).

## Requirements

- [x] **Một PSD một file thiết kế,** cả team dùng chung. Hai người bấm cùng lúc vẫn ra một file. Cách cũ còn ở menu với tên "Copy to a new design file".
- [x] **Mỗi node nhớ layer Photoshop của nó.** Bản sao là layer mới. Undo, nhiều người cùng sửa và mở lại không làm sai.
- [x] **Chữ:** node hiện ảnh do server vẽ, người dùng sửa lời, server vẽ lại bằng đúng font và hiệu ứng. Chữ không sửa được thì nói lý do. Chữ mới lưu thành layer chữ thật.
- [x] **Font** lấy từ các thư mục trong cấu hình, không bao giờ gửi về trình duyệt.
- [x] **Save to PSD** bằng nút hoặc Cmd/Ctrl+S: biết còn gì chưa lưu, ai lưu lần cuối; liệt kê trước những gì thành ảnh hoặc không lưu được.
- [x] **Lưu trên server** từng việc một, có tiến độ, trong tiến trình riêng có giới hạn, đọc lại để kiểm tra trước khi thành phiên bản.
- [x] **PSD có bản mới:** chưa sửa gì thì tự chuyển sang; đang sửa thì hỏi: lấy bản mới, hoặc lưu bên cạnh thành bản xung đột.
- [x] **Quyền:** Admin, Boss, Lead, Art lưu được. Dev sửa được nhưng không lưu.
- [x] **Danh sách phiên bản** ghi rõ bản lưu từ web.

## Quyết định thiết kế

- **Liên kết nằm ở server, theo id của node.** Bảng `psd_designs` giữ file nào thuộc PSD nào, đang dựa trên nội dung nào, và mỗi node ứng với những layer nào cùng dáng vẻ của nó lúc đó. Id của node giữ nguyên qua undo và mở lại, còn bản sao luôn có id mới, nên không thể có hai node cùng trỏ vào một layer.
- **Lưu là danh sách khác biệt** giữa document và lần lưu trước. Cùng một hàm chạy ở trình duyệt (báo còn gì chưa lưu) và ở server (quyết định). Khác biệt nào không ghi được đều phải thành lời từ chối hoặc thông báo; thuộc tính lạ mặc định là từ chối.
- **Id của Photoshop đọc từ file gốc** lúc tạo file thiết kế, vì lúc đó server đằng nào cũng đọc file gốc để biết lời, font và giới hạn của từng layer. Nhờ vậy không phải tăng phiên bản manifest và xử lý lại cả kho.
- **Layer gộp:** một node có thể là nhiều layer (mask, clipping, blend mode). Ẩn, di chuyển, xóa áp dụng cho tất cả. Lời của các layer chữ bên trong vẫn sửa được.
- **Ảnh chữ do người sửa ghi vào document** như một bước undo. Lúc lưu, server vẽ lại từ lời, không dùng ảnh trình duyệt gửi.
- **Sau khi lưu** mốc so sánh là đúng trạng thái đã lưu, nên phần sửa trong lúc đang lưu vẫn còn là "chưa lưu".
- **Ghi dấu trước khi tạo phiên bản** (`pending`), để server tắt giữa chừng thì lần sau biết phiên bản đó là của chính file thiết kế.
- **Nội dung làm mốc không bị dọn** vì `psd_designs.base_hash` được tính là đang dùng. Lịch 3 ngày và 20/90 của danh sách phiên bản không đổi.
- **Lấy bản mới khi đang sửa:** phần sửa được giữ thành một file thiết kế riêng.
- **Group mới** thành group thật trong PSD. Bản sao của một layer là bản sao đúng của layer đó, kể cả chữ và hiệu ứng.
- **Bộ nhớ khi lưu:** pixel của các layer đang hiện được để tạm trên đĩa và vẽ từng cái một, nên RAM không tăng theo số layer. PSB 187 MB (6000 × 6000, 14 layer lớn và một chữ) lưu trong khoảng 22 giây, dùng nhiều nhất 1,4 GB. File 319 MB bị dừng ngay từ lúc xử lý sau khi tải lên, với giới hạn 2 GB mặc định; đó là giới hạn có sẵn của kho, tăng `PSD_MEMORY_MB` nếu cần.

## Files / modules sở hữu

- `packages/engine/psd-design/**`: mốc so sánh, tìm khác biệt, dựng node.
- `apps/server/src/modules/psd-designs/**`, `apps/server/src/db/migrations/0006_*.sql`.
- `apps/web/src/features/psd-design/**`.

## Implementation steps

1. Mở chung một file, lưu tên, ẩn/hiện, vị trí, thứ tự, xóa; đọc lại và tới được máy đã nối.
2. Chữ và font.
3. Bản mới hơn, xung đột, khôi phục sau khi bị tắt giữa chừng.
4. Layer mới: chữ và ảnh.
5. Chặn trước trong editor những gì PSD không nhận.

## Verification

- **Unit:** đổi từng thuộc tính của node, mỗi thay đổi phải ra một sửa đổi, thông báo hoặc từ chối.
- **Server:** mở cùng lúc, vai trò, từ chối trước khi ghi, xung đột, server tắt giữa chừng, dọn dẹp, nội dung mốc.
- **E2E ba trình duyệt:** cả đường đi từ upload tới bản đã lưu, đọc lại bằng thư viện độc lập, layer không đụng tới giữ nguyên từng byte; hai người; xung đột; vai trò; file trên máy nhận bản mới.

## Risks

| Rủi ro | Khả năng × tác động | Giảm thiểu |
|---|---|---|
| Ảnh server vẽ khác Photoshop một chút ở hiệu ứng chưa hỗ trợ | Trung bình × Thấp | Layer chữ vẫn là chữ; Photoshop vẽ lại khi mở |
| Máy chủ thiếu font của PSD | Trung bình × Trung bình | Nói rõ tên font; thêm thư mục vào cấu hình |
| File lớn cần nhiều bộ nhớ khi vẽ lại ảnh gộp | Trung bình × Trung bình | Tiến trình riêng, giới hạn như lúc xử lý PSD, từng việc một |

## Rollback

Migration chỉ thêm một bảng. Code cũ chạy được trên database đã migrate: file thiết kế vẫn mở và sửa được như file thường, bản lưu từ web hiện là "Uploaded". Code cũ không biết `psd_designs`, nên có thể dọn nội dung làm mốc của file còn sửa dở; khi nâng cấp lại, file đó chỉ còn lựa chọn lấy bản mới, và phần sửa được giữ thành file riêng.
