# Prototype Design Studio (HTML/CSS/JS tĩnh)

Prototype click được cho ba màn hình: đăng nhập, quản lý file và editor. Quy chuẩn thiết kế đầy đủ nằm ở `../../docs/design-guidelines.md`.

## Chạy

```bash
cd design/prototype
python3 -m http.server 4317 --bind 127.0.0.1
# mở http://127.0.0.1:4317/
```

Mở thẳng bằng `file://` cũng chạy được: icon nằm inline trong JS, font dùng đường dẫn tương đối, và không có request mạng. Đã thử trên Chrome.

- Đăng nhập: email `bất-kỳ@example.com`, mật khẩu `design`. Mật khẩu khác bị tính là một lần sai; sai 5 lần thì tài khoản bị khóa.
- Panel "Prototype states" (viền vàng, góc dưới bên phải vùng nội dung) là chú thích cho người review, không thuộc UI sản phẩm. Mặc định panel thu gọn thành một nút nhỏ; bấm để mở (trạng thái được nhớ). `#dock=1` mở sẵn, `#dock=0` ẩn hẳn.

## Cấu trúc

| File | Vai trò |
|---|---|
| `index.html`, `files.html`, `editor.html` | Ba màn hình |
| `assets/css/tokens.css` | **Design tokens** (CSS variables, dark/light, @font-face). Dùng lại nguyên vẹn khi code React |
| `assets/css/components.css` | Component dùng chung: button, field, menu, dialog, avatar, share… |
| `assets/css/pages.css`, `assets/css/editor.css` | Bố cục trang đăng nhập/file và editor |
| `assets/js/common.js` | Theme, deep link hash, menu nhiều cấp, dialog, tooltip, toast, scrub và biểu thức trong ô số |
| `assets/js/editor-data.js` | Dữ liệu mẫu: cây layer, người dùng, comment, version, variables, bảng phím tắt |
| `assets/js/editor.js`, `files.js`, `login.js`, `share-dialog.js` | Hành vi của từng màn |
| `assets/js/icons.js` | Sprite icon Lucide (ISC), sinh tự động |
| `assets/fonts/` | Inter woff2 (latin, latin-ext, vietnamese; 400–700) + `OFL-Inter.txt` |
| `screenshots/` | Ảnh chụp mọi trạng thái (1440×900, mobile 390×844) |

## Deep link (hash)

Các khóa ghép với nhau bằng `&`. Thêm `theme=light` để xem theme sáng.

- **Đăng nhập:** `index.html#state=error`, `#state=locked`, `#state=domain`
- **Trang file:**
  - `files.html#view=recents|drafts|folders|trash`, `#view=folder&id=mobile`
  - `&layout=list`, `&tab=shared`, `&q=kit`
  - `&menu=file` (menu chuột phải), `&dialog=folder|share`
- **Editor, panel Design:** `editor.html#sel=none|frame|text|component|instance|variant|shape|vector|multi|sticky`
- **Editor, Prototype:** `#tab=prototype&sel=frame`, `#tab=prototype&pop=interaction`, `#mode=present`
- **Editor, popover:** `#pop=color|gradient|image|libraries`, `#mode=comment&thread=1`
- **Editor, menu:** `#menu=main|mainview|context|zoom|file|move|region|shape|creation|text|comment`
- **Editor, dialog và panel:** `#dialog=share|variables|libraries|palette|shortcuts`, `#mode=history|assets|observe`
- **Editor, canvas:** `#rulers=1`, `#zoom=800&sel=instance` (pixel grid), `#measure=1` (đo bằng Alt), `#guides=1` (smart guides), `#layoutguides=1`, `#outline=1`
- **Editor, tên file:** `#file=Tên file` (trang file truyền sang khi mở file)

## Giới hạn

- Canvas là mock HTML/SVG, không có engine vẽ.
- Các tool vẽ (Frame, Rectangle, Pen…) chỉ đổi trạng thái toolbar và con trỏ.
- Kéo để di chuyển chỉ áp dụng cho frame cấp trên cùng (để minh họa smart guides).
- Dữ liệu mẫu hoàn toàn trung tính, không chứa nội dung file thật của team.
