# Kiểm thử thủ công bản demo Phase 03

Ngày: 2026-12-24, 14:47. Người dùng báo "lỗi nhiều lắm". Phiên điều phối tự test bằng Playwright (Chromium, `ignoreHTTPSErrors`) trên `pnpm demo`, qua hai context: A là `demo1`, B là `/?as=2`. Script nằm ở `/tmp/ds-qa/qa.mjs`, ảnh chụp ở `/tmp/ds-qa/shots/`, ngoài repo.

## Kết luận

**Chưa dùng được.** Lint, typecheck, test và build đều qua, nhưng thao tác thật cho thấy nhiều lỗi chặn. Hai lỗi nặng nhất là sai dữ liệu giữa hai người và chọn sai đối tượng. Các test Playwright hiện có không bắt được những lỗi này.

## Lỗi chặn

1. **Hai người thấy hai tài liệu khác nhau (sync không hội tụ trên UI).** Sau cùng một chuỗi thao tác:
   - Frame đỏ ở A nằm tại (536, 228), ở B nằm tại (616, 288).
   - Tên file ở A là "Untitled design", ở B là "Untitled".
   - A vẽ thêm một hình chữ nhật sau khi B vào file: số layer của cả A và B đều không đổi (vẫn 9).

   Ảnh: 10, 11, 13.
2. **Chọn sai đối tượng.** Click vào hình chữ nhật nằm trên thì lại chọn frame "Welcome frame" phía dưới. Kéo để di chuyển thì frame bị dời và đổi cỡ thành 520×320. Đổi màu fill áp nhầm vào frame (frame thành đỏ). Hit test phải theo thứ tự hiển thị (trên cùng trước) và theo hình dạng thật. Ảnh: 04, 05, 06.
3. **Presence sai.**
   - Avatar "Y" và "A" bị gán cứng, hiện cả khi chỉ có một người.
   - A không thấy cursor của B.
   - B lại thấy cursor của chính mình với nhãn "You".

   Ảnh: 11, 13.
4. **Phím tắt bỏ qua phím bổ trợ.**
   - ⌘K không mở bảng lệnh mà lại chuyển sang tool Scale (K).
   - ⌘A rồi ⌘G không tạo group: số layer vẫn 9, cây không đổi.
   - Esc không đóng menu.

   Ảnh: 08.
5. **Menu chuột phải sai.** Chuột phải lên hình hiện Main menu ở góc trái trên (Back to files, File, Edit…), không phải menu ngữ cảnh của đối tượng tại vị trí con trỏ (Copy, Paste, Group, Bring to front… như mục 8 của báo cáo brainstorm). Ảnh: 07.
6. **Line và Arrow vẽ sai.** Vẽ ra một khung chữ nhật kèm đường chéo. Arrow không có đầu mũi tên, và trong Layers cả hai đều tên "Line". Ảnh: 13.
7. **Clip content không có tác dụng.** "Welcome frame" bật clip, nhưng hình tròn tím vẫn tràn ra ngoài frame (hoặc hình tròn chưa phải con của frame). Hình vẽ bên trong một frame cũng không trở thành con của frame đó.
8. **Frame mới vẽ khó thấy.** Fill mặc định là #212933, gần trùng màu nền canvas. Trên canvas không hiện tên frame. Figma dùng fill trắng và hiện tên frame phía trên.
9. **Giao diện lệch khỏi prototype đã duyệt.**
   - Toolbar dùng ký tự emoji hoặc unicode (✋ § #), không dùng icon Lucide. Icon ngôi sao xuất hiện hai lần. Không có nhóm và dropdown kèm phím tắt.
   - Có thêm thanh trên cùng trùng lặp tiêu đề, Share, ⌘K, avatar so với prototype.
   - Panel Design thiếu nhiều mục: căn lề, khóa tỷ lệ, xoay 90°, lật, màu và vị trí của stroke.
   - Trang file dùng thumbnail cố định giả (cùng một hình cho mọi file) thay vì thumbnail thật hoặc placeholder trung tính. Ô "New file name" không có trong prototype. Nút chuyển lưới/danh sách hiển thị ký tự lạ.
10. **Canvas dùng Canvas 2D, không dùng CanvasKit renderer của Phase 01.** Điều này trái với architecture mục 5, và phần đo hiệu năng ở Phase 01 không còn áp dụng cho editor.
11. **Request 401 `/api/auth/me` ở lần tải đầu** gây lỗi trong console. Lỗi nhỏ, nhưng nên tránh: kiểm tra session mà không sinh lỗi console.

## Yêu cầu theo plan đã cập nhật

Phase 03 giờ có thêm mục "Tài khoản app": link mời, đặt mật khẩu bằng scrypt, trang Admin, `pnpm admin:create`, và gỡ bỏ mã SMTP cùng `DEV_LOGIN`. `DEMO_AUTO_LOGIN` được giữ lại cho demo.

## Kiểm tra lại (20:07, 2026-12-24)

**Các lỗi chặn ở trên đã hết.** Code do Claude Opus 5.6 sửa. Phiên điều phối tự chạy lại trên code cuối:

- `lint`, `typecheck`, `build` qua. `test` qua 247 test.
- E2e của repo: 63/63 (21 test mỗi trình duyệt trên Chromium, Firefox, WebKit).
- Bộ QA độc lập trên Chromium: 97/97, dùng bản sao đã sửa ở `/tmp/ds-takeover/qa-patched`. Bản gốc fail 33 case do lỗi của suite (đọc `width`/`height` trong khi hàm đo trả `w`/`h`, truyền `modifiers` cho `mouse.click`…). Đã đọc toàn bộ diff: không điều kiện kiểm tra nào bị nới lỏng. Kết quả trên Firefox và WebKit là do Opus báo, chưa chạy lại.
- Vòng dùng thử riêng, hai người: vẽ, đổi cha, undo, xoay, group, duplicate, zoom, vẽ đồng thời, reload. Sau khi hai bên sửa cùng lúc, 17 layer và mọi thông số trong panel giống hệt nhau. Không có lỗi console.

**Còn lại, không chặn:**
- Presence đi qua thông điệp sync, không dùng `EphemeralStore` như kiến trúc ghi. Cơ chế tự nạp `features/*` chưa làm.
- Xóa file là vĩnh viễn; thùng rác thuộc phase 13.
- Present, Prototype, Assets, Variables mới báo "not available yet".
- Docker image chưa build thử.
