# Demo Design Studio

Chạy một lệnh từ thư mục gốc repository

```bash
pnpm demo
```

Mở người 1 tại `http://localhost:4322/` hoặc người 2 tại `http://localhost:4322/?as=2`. Chrome, Edge và Firefox không hiện cảnh báo chứng chỉ ở địa chỉ này. Hãy gõ đúng `http://localhost`; link `https://127.0.0.1:4322` của các bản trước không còn dùng được.

**Safari** không giữ phiên đăng nhập qua `http://localhost`, nên cần mở `https://localhost:4323/`. Safari sẽ cảnh báo chứng chỉ tự ký một lần: chọn **Show Details** rồi **visit this website**. Chứng chỉ chỉ dành cho máy dev và nằm trong `.dev-certs/` ngoài git.

Demo tự đăng nhập bằng tài khoản mẫu `demo1@example.com`, `demo2@example.com` hoặc `demo3@example.com`. Mở bất kỳ trang nào khi chưa đăng nhập, kể cả link của một file, thì vào thẳng trang đó; thêm `?as=2` để vào bằng người 2. Các trang `/login`, `/signup` và `/reset-password` không tự đăng nhập. Sau khi **Log out**, tab đó giữ trạng thái đã thoát cho tới khi bạn mở lại trang `/`.

Muốn thử trang đăng nhập, dùng một trong ba email trên với mật khẩu mà `pnpm demo` in ra terminal; mỗi lần khởi động có mật khẩu mới. Người 1 là admin và mở được trang **Accounts**. Đổi người nhanh bằng mục **Switch person** trong menu tài khoản. Hai tab trong cùng một trình duyệt dùng chung cookie, nên người thứ hai cần cửa sổ ẩn danh hoặc trình duyệt khác.

Đã có:

- **File:** tạo, mở, đổi tên, xóa (xóa là vĩnh viễn, chưa có thùng rác), ảnh thu nhỏ thật, nội dung mẫu trong file mới.
- **Làm việc cùng nhau:** thay đổi, cursor và vùng chọn của người khác hiện ngay; trạng thái Saved/Saving/Offline.
- **Vẽ và sắp xếp:** Move/Hand/Scale, Frame/Section, Rectangle/Line/Arrow/Ellipse/Polygon/Star, resize, xoay, lật, căn lề, fill/stroke, khung cắt nội dung, group, Layers dạng cây có kéo thả, nhiều page, undo/redo, copy/paste.
- **Ảnh:** `⇧⌘K`, kéo thả hoặc dán PNG, JPG, WebP, GIF; chế độ Fill, Fit, Crop, Tile trong color picker.
- **Chữ:** phím `T`, gõ tiếng Việt, định dạng từng đoạn; font Inter, Be Vietnam Pro, Noto Sans và Noto Color Emoji được phục vụ từ chính app.
- **Pen và Pencil:** phím `P` và `⇧P`; `Enter` hoặc double-click vào hình để sửa từng điểm.
- **Comment:** phím `C` để ghim, trả lời, nhắc tên bằng `@`, resolve; `⇧C` để ẩn hoặc hiện.
- **Export:** PNG, JPG, SVG, PDF trong panel Export hoặc `⇧⌘E`; `⇧⌘C` để copy thành PNG.
- **Giao diện:** bảng lệnh `⌘K`, bảng phím tắt, menu chuột phải, giao diện sáng và tối.

Chưa có: auto layout, boolean, prototype và Present, components, variables, import SVG/PDF, video, lịch sử phiên bản và phân quyền theo file. Ai có tài khoản và có link đều mở và sửa được file.

Demo chỉ mở được trên chính máy này. Muốn đồng nghiệp cùng dùng, xem [share.md](share.md).

Kiểm thử tự động: khi demo đang chạy, `pnpm test:e2e` chạy trên Chromium, Firefox và WebKit.

Dừng sạch bằng `Ctrl+C`. Nếu còn sót tiến trình, chạy

```bash
pnpm demo:stop
```
