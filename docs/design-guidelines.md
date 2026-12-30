# Design guidelines: Layerly

Cập nhật: 2026-12-24. Áp dụng cho web app `design-studio`, công cụ thiết kế UI cộng tác realtime dùng nội bộ.

Nguồn sự thật cho giá trị token là `design/prototype/assets/css/tokens.css`. Tài liệu này giải thích token, quy tắc dùng và hành vi. Khi hai bên lệch nhau thì file CSS đúng, và tài liệu cần được sửa lại.

Prototype tham chiếu: `design/prototype/` (mở `index.html`). Cách chạy và deep link xem `design/prototype/README.md`.

## 1. Nguyên tắc

1. **Bám sát Figma Design (UI3) về bố cục, luồng thao tác, phím tắt, thứ tự panel và mật độ thông tin.** Designer quen Figma phải dùng được ngay. Khi phân vân, chọn cách Figma đang làm.
2. **Màu theo kiểu Figma, nhận diện riêng.** Bảng màu theo tinh thần Figma UI3: neutral xám trung tính không pha màu, accent xanh dương, component tím, guide đỏ cam, không có màu neon hay huỳnh quang. Mỗi hex được chọn trong dải tương ứng nhưng không trùng mã của Figma. Không dùng tên, logo, icon, font độc quyền hay asset của Figma, và không dùng bộ 5 màu logo Figma. Danh sách khác biệt nằm ở mục 10.
3. **Dark theme là mặc định**, light theme đầy đủ. Menu luôn dùng nền tối ở cả hai theme, giống Figma.
4. **Dày đặc nhưng đọc được.** Chữ UI 11px, row 32px, control 24px. Contrast chữ đạt WCAG 2.1 AA ở cả hai theme (mục 9).
5. **Chỉ desktop cho editor.** Trang đăng nhập và trang quản lý file phải responsive từ 320px.

Phạm vi là Figma Design. Không làm Dev Mode, FigJam, Slides, Draw, Motion, Make, AI, plugin hay widget, nên mọi điểm vào của các phần này trong UI Figma đều được bỏ.

## 2. Design tokens

Mọi token là CSS custom property trong `tokens.css`. Khi code React, import file này một lần ở root rồi dùng `var(--token)`. Không hard-code giá trị.

### 2.1 Màu primitive (không đổi theo theme)

| Token | Giá trị | Dùng cho |
|---|---|---|
| `--blue-100` | `#DCEBFB` | Nền dòng đang chọn (light) |
| `--blue-300` | `#8CCBFA` | Điểm nhấn của logo |
| `--blue-400` | `#4BAEF5` | Link, icon đang bật trên panel tối |
| `--blue-500` | `#0D93F2` | Selection, focus, tool đang chọn, dây prototype (dark) |
| `--blue-600` | `#0B7AD1` | Selection, focus, tool đang chọn (light) |
| `--blue-700` | `#0B6FC4` | Nút primary, hover menu, size badge (chữ trắng 5.14:1) |
| `--blue-800` | `#0A63B0` | Hover nút primary |
| `--purple-300` | `#B18AFF` | Chữ/icon component (dark) |
| `--purple-400` | `#A06CFA` | Viền selection component (dark) |
| `--purple-500` | `#8B4FEF` | Nền size badge component (chữ trắng 4.71:1) |
| `--purple-600` | `#7F3FE0` | Chữ và viền component (light) |
| `--orange-500` / `--orange-600` | `#F0522C` / `#E5441E` | Smart guide, đường đo (canvas dark / light), chỉ dùng nét mảnh |
| `--orange-700` | `#CC3D1B` | Nền nhãn số đo (chữ trắng 4.94:1) |
| `--mp-1` … `--mp-7` | đỏ `#CF3E36`, cam `#C2560F`, lá `#2E8540`, xanh dương `#2F6BD1`, tím `#7E48D3`, hồng `#C2367F`, lam `#13798A` | Màu người dùng multiplayer (cursor, selection, avatar); bão hòa vừa, không neon |
| `--mp-on` | `#FFFFFF` | Chữ trên màu multiplayer (4.53–5.59:1) |

### 2.2 Màu ngữ nghĩa

| Token | Dark (mặc định) | Light | Ghi chú |
|---|---|---|---|
| `--bg-app` | `#2B2B2B` | `#FFFFFF` | Nền trang file và đăng nhập |
| `--bg-canvas` | `#1F1F1F` | `#F5F5F5` | Canvas vô hạn |
| `--bg-panel` | `#2B2B2B` | `#FFFFFF` | Panel trái/phải, toolbar, sidebar |
| `--bg-elevated` | `#333333` | `#FFFFFF` | Popover, dialog |
| `--bg-menu` | `#1F1F1F` | `#1F1F1F` | Menu luôn tối |
| `--bg-field` | `#383838` | `#F5F5F5` | Ô nhập lúc nghỉ |
| `--bg-hover` | `#363636` | `#F0F0F0` | Hover row/icon button |
| `--bg-pressed` | `#424242` | `#E6E6E6` | Pressed, tab đang chọn |
| `--bg-selected` | `#1E4B6E` | `#DCEBFB` | Layer, file, nav đang chọn (dựa trên accent) |
| `--bg-selected-soft` | `#263A4A` | `#EEF5FD` | Layer con của layer đang chọn |
| `--border` | `#444444` | `#E6E6E6` | Đường chia panel/section |
| `--border-strong` | `#555555` | `#C7C7C7` | Viền hover của ô nhập trong editor |
| `--border-input` | `#808080` | `#8A8A8A` | Viền ô nhập form đăng nhập/dialog (≥ 3:1) |
| `--text` | `#F5F5F5` | `#1F1F1F` | Chữ chính |
| `--text-secondary` | `#B3B3B3` | `#666666` | Label, icon section |
| `--text-tertiary` | `#A3A3A3` | `#6E6E6E` | Placeholder, đơn vị, "Mixed" |
| `--text-disabled` | `#6B6B6B` | `#B3B3B3` | Disabled (WCAG miễn contrast) |
| `--accent` / `--accent-hover` | `#0B6FC4` / `#0A63B0` | như dark | Nút primary, hover menu |
| `--accent-bright` | `#0D93F2` | `#0B7AD1` | Tool đang chọn, toggle bật |
| `--accent-text` | `#4BAEF5` | `#0A6CC0` | Link, icon đang bật |
| `--focus-ring` | `#0D93F2` | `#0B7AD1` | Focus ring 2px |
| `--component` | `#B18AFF` | `#7F3FE0` | Tên và icon component/instance/variant |
| `--component-line` / `--component-badge` | `#A06CFA` / `#8B4FEF` | `#7F3FE0` / `#8B4FEF` | Viền selection / size badge component |
| `--sel` | `#0D93F2` | `#0B7AD1` | Khung selection, handle |
| `--sel-badge` / `--sel-on` | `#0B6FC4` / `#FFFFFF` | như dark | Size badge, nhãn flow |
| `--guide` | `#F0522C` | `#E5441E` | Smart guide, đường đo (nét mảnh) |
| `--guide-badge` / `--guide-on` | `#CC3D1B` / `#FFFFFF` | như dark | Nhãn số đo |
| `--proto` | `#0D93F2` | `#0B7AD1` | Mũi tên nối prototype |
| `--danger` | `#F87171` | `#D13B3B` | Lỗi, xóa (đỏ) |
| `--warning` | `#F0B13B` | `#9A6400` | Ngôi sao, cảnh báo (vàng hổ phách) |
| `--success` | `#4CAF73` | `#2E8540` | Chấm "đang sửa" (xanh lá dịu) |

Không dùng glow, gradient chói hay màu huỳnh quang trong UI. Canvas mock và thumbnail dùng màu nội dung mẫu (ví dụ nút `#0B6FC4`, sticky vàng `#FFE38A`); đó là dữ liệu của tài liệu thiết kế, không phải token UI.

### 2.3 Typography

- Font: **Inter** (SIL OFL 1.1), tự host ở `assets/fonts/`, gồm subset `latin`, `latin-ext`, `vietnamese` với weight 400/500/600/700. Không dùng CDN.
- Fallback: `ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`.

| Token | Cỡ | Dùng cho |
|---|---|---|
| `--fs-10` | 10px | Badge, số trên ruler, nhãn rail |
| `--fs-11` | 11px | Mặc định của editor: label, input, tên layer, nút |
| `--fs-12` | 12px | Menu, comment, tooltip |
| `--fs-13` | 13px | Body của dialog và trang file, tên file |
| `--fs-15` | 15px | Tiêu đề dialog |
| `--fs-20` | 20px | (dự phòng) tiêu đề phụ |
| 24/28px | 24–28px | Tiêu đề trang file (mobile/desktop) |
| `--fs-28` | 28px | Tiêu đề đăng nhập |

- Line height: 16px cố định cho chữ 11–12px nằm trong row 24/32px (`--lh-tight`). Đoạn văn và comment dùng 1.5 (`--lh-body`).
- Weight: 400 cho chữ thường, 500 cho tab đang chọn và nút, 600 cho tiêu đề section/panel/dialog.
- Tracking: `0.005em` cho chữ UI 11px. Tiêu đề lớn dùng `-0.01em`.
- Số trong ô nhập dùng `font-variant-numeric: tabular-nums`.

### 2.4 Spacing, radius, shadow

Spacing theo lưới 4px, có thêm bước 2px để căn control:

| Token | `--sp-1` | `--sp-2` | `--sp-3` | `--sp-4` | `--sp-5` | `--sp-6` | `--sp-7` | `--sp-8` | `--sp-9` | `--sp-10` |
|---|---|---|---|---|---|---|---|---|---|---|
| px | 2 | 4 | 6 | 8 | 12 | 16 | 20 | 24 | 32 | 48 |

Radius:

| Token | Giá trị | Dùng cho |
|---|---|---|
| `--r-xs` | 2px | Checkbox, swatch |
| `--r-sm` | 5px | Input, icon button, row |
| `--r-md` | 8px | Menu, popover, card |
| `--r-lg` | 12px | Toolbar nổi, dialog |
| `--r-xl` | 16px | Card đăng nhập |
| `--r-full` | 999px | Avatar, chip, pill |

Shadow (mỗi theme có bộ riêng):

| Token | Dùng cho |
|---|---|
| `--shadow-1` | Segmented đang chọn, nút nhỏ nổi |
| `--shadow-2` | Toolbar, pin comment, banner |
| `--shadow-3` | Menu, popover, toast |
| `--shadow-4` | Dialog, bảng lệnh, sheet phím tắt |

### 2.5 Kích thước bố cục editor

| Token | Giá trị | Ghi chú |
|---|---|---|
| `--rail-w` | 56px | Rail trái: logo/main menu, File, Assets, Variables, Help |
| `--panel-left-w` | 240px | Pages + Layers. Kéo rộng được 240–480px (React) |
| `--panel-right-w` | 240px | Design/Prototype. Kéo rộng được 240–400px (React) |
| `--header-h` | 48px | Khối tên file, thanh avatar/Share |
| `--tabs-h` | 40px | Thanh tab Design/Prototype + zoom |
| `--row-h` | 32px | Row thuộc tính, row layer, row page |
| `--menu-row-h` | 28px | Item menu |
| `--control-h` | 24px | Input, select, icon button |
| `--icon` | 16px | Icon trong control (toolbar dùng 18px) |
| `--toolbar-h` | 48px | Toolbar nổi, nút 32px, cách đáy 12px |
| `--ruler` | 20px | Ruler trên/trái |
| `--tree-indent` | 16px | Thụt lề mỗi cấp trong Layers |

Trang quản lý file: sidebar 240px từ 768px trở lên, dưới 768px chuyển thành drawer 280px có nút hamburger. Brief đề xuất sidebar 290px, nhưng đo trên ảnh tham chiếu desktop (2922px ảnh ≈ 1600 CSS px) chỉ được khoảng 240px, nên dùng 240px.

### 2.6 Motion và lớp z

- `--dur-fast` 80ms (đổi màu hover), `--dur-base` 140ms (menu, popover), `--dur-slow` 220ms (dialog, drawer). Easing `--ease-out: cubic-bezier(0.2, 0.8, 0.2, 1)`.
- Khi `prefers-reduced-motion: reduce`: tắt animation và transition, cursor multiplayer nhảy thẳng tới vị trí mới, không lướt.
- Thứ tự z: canvas overlay 10 < toolbar 20 < panel 30 < popover 40 < menu 50 < dialog 60 < toast 70 < tooltip 80.

## 3. Mật độ control

- Row thuộc tính cao **32px**, padding trái 12px (`--sp-5`), phải 6px (`--sp-3`). Lưới cột mặc định `1fr 1fr 24px` (hai ô nhập và một icon button).
- Mỗi section của panel phải: tiêu đề 32px (11px semibold) với icon action căn phải. Section rỗng (chưa có Fill, Stroke, Effects, Export…) chỉ còn tiêu đề màu `--text-secondary` và nút `+`.
- Label nhỏ phía trên nhóm ô nhập ("Position", "Rotation", "Dimensions"…) cao 22px, màu `--text-secondary`.
- Ô nhập cao 24px, nền `--bg-field`, không viền khi nghỉ. Hover hiện viền 1px `--border-strong`, focus hiện viền `--border-field-focus`.
- Layer row 32px. Icon loại node 14px, chevron 12px. Nút khóa/ẩn 22px chỉ hiện khi hover, hoặc luôn hiện nếu layer đang bị khóa/ẩn.
- Menu: item 28px, padding trái 24px để chừa chỗ cho dấu check, phím tắt căn phải màu nhạt.

## 4. Bố cục màn hình

### 4.1 Đăng nhập (`index.html`)

Card 400px giữa màn hình gồm logo Layerly, tiêu đề "Sign in", ô "Work email" (`name@example.com`), ô "Mail password" có nút hiện/ẩn, nút "Sign in" và dòng hướng dẫn quên mật khẩu.

| Trạng thái | Hiển thị |
|---|---|
| Sai domain | Lỗi dưới ô email: "Use your @example.com email address." |
| Sai mật khẩu | Lỗi dưới ô mật khẩu, nêu số lần thử còn lại. Ô có `aria-invalid`. |
| Quá số lần thử (5 lần) | Alert đỏ có đếm ngược 15:00, toàn bộ form bị disable. |
| Đang gửi | Nút hiện spinner, `aria-busy`. |

### 4.2 Quản lý file (`files.html`)

- **Sidebar:** team switcher (avatar chữ cái + tên team + mũi tên), chuông thông báo, ô Search (phím `/`), các mục Recents, Drafts, All folders, Trash, nhóm Starred thu gọn được (folder gắn sao và file yêu thích), và tài khoản ở đáy.
- **Recents:** header "Recents", nút "Design" ở góc phải trên. Hàng tab Recently viewed / Shared files / Shared folders, bên phải là bộ lọc team, bộ lọc file và nút chuyển lưới/danh sách.
- **All folders:** avatar team cỡ lớn + tên team + mũi tên mở menu. Góc phải trên có nút primary "+ Folder" và nút "Share". Có sort "Last modified" và chuyển lưới/danh sách. Folder card gồm 3 thumbnail nhỏ, icon folder, tên và "N files · Updated X ago". Cuối lưới có card "New folder".
- **Trong folder:** breadcrumb tên team; icon folder + tên folder cỡ lớn + mũi tên mở menu (Rename, Share, Star, Copy link, Delete). Góc phải trên có split button "+ Create" kèm dropdown, "Share", Settings và nút sao. Bộ lọc "All types", sort "Last modified", chuyển lưới/danh sách.
- **File card:** thumbnail 16:9 trên nền canvas; icon loại file, tên, "Edited X ago" và avatar người sửa ở bên phải. Badge "N editing now" khi có người đang mở file. Hover hiện nút sao ở góc. Card đang chọn có viền accent 2px.
- **Menu chuột phải trên file (theo đúng thứ tự):** Open, Open in new tab | Create new branch | Add to your favorites, Pin to folder | Copy link, Share, Duplicate | Show version history, Rename, Move file…, Move to trash. Trong Trash: Restore | Delete forever.
- **Chế độ danh sách:** cột Name (thumbnail nhỏ + tên), Location, Last modified, Editors. Cột phụ ẩn dưới 768px.

### 4.3 Editor (`editor.html`)

```
┌────┬──────────────┬───────────────────────────────────────┬──────────────┐
│Rail│ File header  │                                       │ Avatars ▶ Sh │
│ 56 │──────────────│               Canvas                  │──────────────│
│Logo│ Pages        │  (rulers khi bật, cursor, selection)  │ Design|Proto │
│File│──────────────│                                       │      50% ▾   │
│Asse│ Layers (cây) │                                       │──────────────│
│Vars│              │       ┌──── toolbar nổi ────┐         │ Panel theo   │
│Help│     240      │       └─────────────────────┘         │ trạng thái   │
└────┴──────────────┴───────────────────────────────────────┴──────────────┘
```

**Rail trái:** logo (mở Main menu), File, Assets, Variables (mở modal Variables), Help ở đáy. Figma có thêm Agents và Tools, đã bỏ vì ngoài phạm vi.

**Panel trái:**
- Header gồm tên file (bấm mở menu file) và tên folder.
- **Find text and layers:** ô tìm chữ và layer trên mọi page, luôn thấy ở đầu panel; kết quả nhóm theo page, page hiện tại trước. Tách khỏi tìm kiếm của Pages vì ô đó lọc danh sách page.
- **Pages:** có tìm kiếm và nút thêm page. Page hiện tại có dấu check.
- **Layers:** dạng cây, thụt lề 16px mỗi cấp. Icon theo loại node: frame, auto layout dọc/ngang, group, section, component, variant, instance, text, image, rectangle, ellipse, vector. Tên component/instance/variant tô màu `--component`. Layer đang có người khác chọn hiện chấm màu của người đó.

**Toolbar nổi** (giữa đáy canvas), mỗi nhóm có nút chính và caret mở dropdown hiện phím tắt. Chọn tool trong dropdown sẽ đổi icon nút chính của nhóm:

| Nhóm | Tool |
|---|---|
| Move | Move `V`, Hand tool `H`, Scale `K` |
| Region | Frame `F`, Section `⇧S`, Slice `⌃⇧S` |
| Shape | Rectangle `R`, Line `L`, Arrow `⇧L`, Ellipse `O`, Polygon, Star, Image/video… `⇧⌘K` |
| Creation | Pen `P`, Pencil `⇧P` |
| Text | Text `T`, Text on path |
| Comment | Comment `C`, Sticky note `S` |
| (tách riêng) | Actions `⌘K` |

Trong chế độ sửa vector, toolbar đổi thành: Move `V`, Lasso `Q`, Pen `P`, Pencil `⇧P`, Bend (giữ `⌘`), Paint bucket `B`, và nút "Done".

**Panel phải:**
- Hàng trên cùng: avatar stack người đang xem (bấm để theo dõi), avatar của mình kèm menu, Present (nút Play + caret), nút "Share".
- Hàng tab: Design | Prototype, menu zoom ở bên phải.

**Thứ tự section trong panel Design theo trạng thái chọn** (thứ tự này là hợp đồng, phải giữ khi code):

| Trạng thái | Section, từ trên xuống |
|---|---|
| Không chọn gì | Page (màu nền + opacity), Variables, Styles (text/color/effect), Export |
| Frame | Header (loại + preset, Create component, …), Position (alignment, X/Y, rotation, xoay 90°/lật, constraints), Layout (flow Freeform/Vertical/Horizontal/Grid; Wrap là tùy chọn trong menu `…` của Layout khi flow ngang; W/H kèm Fixed/Hug/Fill, khóa tỷ lệ, auto layout: lưới căn 3×3, gap, padding ngang/dọc, padding từng cạnh, Clip content, Resize to fit), Appearance (opacity, corner radius, từng góc, blend), Fill, Stroke (màu, Inside/Center/Outside, weight, từng cạnh), Effects, Selection colors, Layout guide, Export |
| Shape / image / vector đang chọn | Header, Position, Layout (W/H), Appearance, Fill, Stroke, Effects, Export |
| Text | Header, Position, Layout (W/H, resizing Auto width/Auto height/Fixed/Truncate), Typography (text style, font family, weight, size, line height, letter spacing, căn ngang 4 kiểu, căn dọc 3 kiểu, type settings), Appearance, Fill, Stroke, Effects, Export |
| Component set | Header, Properties (variant, boolean, text, instance swap, slot; mô tả), Position, Layout, Appearance, Fill, Stroke, Effects, Selection colors, Layout guide, Export |
| Variant | Header, Variant (giá trị từng property), Position, Layout, … như frame |
| Instance | Header (Go to main component), Instance (tên component, Swap, property: select variant, switch boolean, ô text có Reset override, instance swap; menu Reset/Push/Detach), Position, Layout, … |
| Sửa vector | Header "Vector · editing", Vector point (X/Y, corner radius, mirroring), Fill, Stroke |
| Sticky note | Header "Sticky note", Sticky note (màu nền: Yellow/Orange/Green/Blue/Violet/Pink/Gray; ô Text; Text size Small/Medium/Large; Show author), Position, Export. Panel Prototype chỉ ghi chú sticky không tham gia prototype |
| Nhiều layer | Header "Mixed · N layers", Position (X/Y "Mixed"), Layout, Appearance ("Mixed"), Fill ("Click + to replace mixed content"), Stroke, Effects, Selection colors, Export |

**Panel Prototype:**
- Không chọn gì: Flows (danh sách flow + nút Present), Prototype settings (device, background).
- Chọn frame: Flow starting point, Interactions (mỗi dòng "Trigger → Destination", bấm để mở popover), Scroll behavior (Overflow, Position).
- Trên canvas: mũi tên nối từ layer nguồn tới frame đích, nhãn flow starting point trên frame đầu, nút tròn `+` ở cạnh phải layer đang chọn để kéo nối sang frame khác.

### 4.4 Popover, menu, dialog

- **Color picker (240px, mở bên trái panel phải):**
  - Hai tab Custom | Libraries.
  - Loại paint: Solid, Gradient (Linear/Radial/Angular/Diamond, dải stop), Image (Fill/Fit/Crop/Tile, chỉnh Exposure/Contrast/Saturation/Temperature/Tint/Highlights/Shadows).
  - Blend mode; vùng saturation/value; eyedropper `I` (loupe phóng to kèm mã hex); thanh hue, thanh alpha; định dạng Hex/RGB/HSL/HSB/CSS và opacity.
  - Swatch "On this page".
  - Tab Libraries: tìm kiếm, danh sách variables và color styles.
- **Main menu (logo trên rail):** Back to files, Actions… | File ▸, Edit ▸, View ▸ (Pixel grid, Layout guides, Rulers, Comments, Show stickies, Annotations, Outlines, Multiplayer cursors, Slices, Pixel preview, Mask/Frame outlines, Memory usage | Show/Hide UI, Minimize UI | zoom | Pages ▸, Frames ▸), Object ▸, Text ▸, Arrange ▸, Vector ▸, Libraries… | Preferences ▸ (snap, nudge, keyboard layout, color profile, Theme ▸ Dark/Light/Use system setting, các tùy chọn zoom/pan), Help and account ▸.
- **Menu chuột phải trên layer:** Copy, Paste here, Paste to replace, Copy/Paste as ▸ | Bring to front, Bring forward, Send backward, Send to back | Convert to section, Group selection, Frame selection, Ungroup, Rename | Flatten, Outline stroke, Use as mask, Set as thumbnail | Add auto layout, More layout options ▸, Create component (Detach instance khi là instance) | Show/Hide, Lock/Unlock | Flip horizontal, Flip vertical. Trên canvas trống: Paste here, Show/Hide UI, Show/Hide comments, Multiplayer cursors.
- **Actions `⌘K`:** ô tìm kiếm, tab All / Actions / Assets, nhóm "Suggested"; mũi tên ↑↓ để duyệt, Enter để chạy, Esc để đóng.
- **Share:** mời theo email (nhập nhiều địa chỉ ngăn bằng dấu phẩy/khoảng trắng, mỗi địa chỉ thành một chip; chỉ nhận `@example.com`, chip sai bị tô đỏ kèm thông báo lỗi), quyền can view/can edit, Link access, danh sách người có quyền (đổi quyền hoặc Remove), Copy link.
- **Version history (thay panel phải):** nhóm theo ngày, phiên bản có tên (chấm đặc) và autosave (chấm rỗng). Bấm một phiên bản sẽ hiện banner "Viewing …" với Restore this version / Done; toolbar ẩn khi đang xem. Có nút lưu phiên bản và bộ lọc.
- **Comment:** `C` bật chế độ comment, panel phải thành danh sách thread. Pin hình giọt nước có avatar và số reply. Thread popover có Resolve, menu, ô trả lời hỗ trợ @mention. Bấm vào chỗ trống trên canvas để thả pin mới. Trang xem PSD dùng cùng pin, cùng cửa sổ và cùng kiểu danh sách; danh sách ở tab Comments cạnh tab Export. Pin của phiên bản trước có nhãn nhỏ như “Version 3”.
- **Góp ý đã xong:** vẫn hiện mặc định nhưng mờ: pin xám có dấu tích, không có số hay màu nhấn, nằm dưới pin chưa xong. Đậm lại khi hover, focus bằng bàn phím hoặc đang mở. Trong danh sách, chúng ở sau góp ý chưa xong và có chữ “Resolved”. Mọi con số chỉ đếm góp ý chưa xong.
- **Phiên bản PSD được chọn:** nhãn “Picked” kèm tên người chọn. Phiên bản sẽ bị xóa ghi rõ bằng chữ “Deleted in 2 days”, không chỉ dùng màu. Hộp hỏi trước khi chọn nêu số bản bị xóa, ngày xóa, dung lượng, số góp ý chưa xong và bản mới hơn của ai.
- **Variables (modal ~960×600):** sidebar Collections (Primitives, Tokens, Spacing, + New collection) và Groups. Bảng gồm cột Name và một cột cho mỗi mode (Light/Dark…); nút `+` thêm mode; giá trị alias hiện dạng pill có swatch; nút Create variable (Color/Number/String/Boolean).
- **Assets (rail → Assets):** tìm kiếm, nút Libraries; nhóm Local components và từng thư viện, hiển thị lưới thumbnail 2 cột.
- **Libraries (dialog):** bật/tắt thư viện cho file, tab Updates, khối Publish.
- **Keyboard shortcuts (sheet ở đáy canvas, `⌃⇧?`):** tab theo nhóm, mỗi dòng gồm tên lệnh và phím.

### 4.5 Canvas

- **Selection:** viền 1px `--sel`, 4 handle vuông 8px ở góc. Component/instance/variant dùng `--component`.
- **Size badge:** nằm dưới object, cách 6px, hiện "W × H" theo đơn vị design. Chiều nào là Hug/Fill thì hiện chữ "Hug"/"Fill" thay cho số.
- **Nhãn frame:** 11px nằm trên frame và giữ nguyên cỡ chữ khi zoom. Nhãn section nằm trong khung section.
- **Smart guides:** khi kéo, snap trong phạm vi 6px màn hình tới cạnh hoặc tâm của frame khác. Đường guide 1px `--guide`, nhãn khoảng cách nền `--guide`.
- **Đo khoảng cách:** chọn một layer rồi giữ `⌥` và rê lên layer khác để thấy khoảng cách 4 hướng (hoặc tới các cạnh của layer cha). Size badge ẩn khi đang đo.
- **Rulers (`⇧R`):** 20px. Bước vạch tự chọn để khoảng cách giữa các nhãn ≥ 50px màn hình. Vùng đang chọn được tô accent nhạt kèm số đầu/cuối.
- **Pixel grid:** chỉ hiện khi zoom ≥ 400% và View → Pixel grid đang bật (`⇧'`; menu Figma web hiện `⇧'`, trong khi bài help center ghi `⌘'`, nên lấy theo menu). Mỗi ô là 1px design.
- **Sticky note:** chọn tool `S` rồi bấm lên canvas để đặt sticky 110×110 (đơn vị canvas mock) màu vàng, focus nhảy vào ô Text ở panel phải. Sticky kéo được như frame cấp trên cùng và không có nhãn tên. View → Show stickies bật/tắt toàn bộ sticky.
- **Multiplayer:** cursor mang màu người dùng kèm nhãn tên. Selection của người khác là viền màu kèm tag tên. Avatar stack ở panel phải.
- **Observation mode:** bấm avatar để theo dõi người đó. Canvas có viền 3px màu người đó, banner "Following …", viewport đi theo người đó. Esc, nút Stop, pan hoặc scroll đều thoát chế độ này.
- **Present:** toàn màn hình nền `#121316`, thanh trên gồm tên flow, Restart, Fit, Comment, Close. Danh sách flow ở bên trái. Hotspot chuyển màn hình có hiệu ứng; bấm vào chỗ không phải hotspot làm các hotspot nháy sáng; ← → để chuyển màn hình.

## 5. Component và trạng thái

Tên class trong prototype tương ứng 1:1 với component React sau này.

| Component | Class | Default | Hover | Active/pressed | Focus-visible | Disabled | Khác |
|---|---|---|---|---|---|---|---|
| Button primary | `.btn--primary` | nền `--accent`, chữ trắng | `--accent-hover` | `brightness(0.92)` | ring 2px `--focus-ring` | opacity 0.4, không nhận chuột | `.is-loading`: spinner |
| Button secondary | `.btn--secondary` | viền trong 1px `--border-strong` | `--bg-hover` | `--bg-pressed` | ring | opacity 0.4 | `aria-pressed` |
| Button ghost / danger | `.btn--ghost` / `.btn--danger` | trong suốt / nền `--danger` | `--bg-hover` | | ring | opacity 0.4 | |
| Icon button | `.icon-btn` (24px, `--lg` 32px) | icon `--text-secondary` | nền hover, icon `--text` | `--bg-pressed` hoặc `aria-expanded` | ring | opacity 0.4 | `.is-on`: nền `--accent-soft`, icon accent |
| Tool (toolbar) | `.tool` + `.tool-caret` | icon `--text` | `--bg-hover` | `aria-pressed="true"`: nền `--accent`, icon trắng | ring | | caret mở menu phía trên |
| Number field | `.field` + `.field__label[data-scrub]` + `input[data-num]` | nền `--bg-field` | viền `--border-strong` | kéo label để scrub (con trỏ `ew-resize`) | viền `--border-field-focus` | `.is-disabled` | `.is-mixed` (placeholder "Mixed"), `.is-invalid` (viền đỏ) |
| Text input (form) | `.input` | viền `--border-input` | viền `--text-secondary` | | viền + ring accent | opacity 0.5 | `aria-invalid` đỏ |
| Select | `.select` (`--ghost`, `--outline`) | nền field + chevron | viền strong | `aria-expanded` | ring | | mở `Menu` dạng `compact`, có check |
| Segmented | `.seg` | icon `--text-secondary` | `--text` | `aria-pressed`/`aria-selected`: nền pressed + shadow-1 | ring | | |
| Checkbox / Switch | `.check` / `.switch` | viền `--text-tertiary` | | checked: nền `--accent` | ring | | `indeterminate` cho checkbox |
| Menu | `.menu`, `.menu__item` | nền `--bg-menu` | item: nền `--blue-700`, chữ trắng | | giống hover (focus theo bàn phím) | `aria-disabled` xám | `has-sub` (mũi tên), `aria-checked` (dấu check), `is-danger`, `.menu__heading`, `.menu__sep` |
| Popover | `.popover` | `--bg-elevated`, shadow-3 | | | | | đóng bằng Esc, bấm ra ngoài hoặc nút X |
| Dialog | `.scrim` + `.dialog` | `--bg-elevated`, shadow-4 | | | focus đầu tiên tự động, giữ focus bên trong | | Esc, bấm scrim hoặc nút đóng; trả focus về nút đã mở |
| Tooltip | `.tooltip` | `--bg-tooltip`, chữ 11px, phím tắt màu nhạt | hiện sau 450ms | | | | ẩn khi pointerdown |
| Toast | `.toast` | menu tối, có link hành động (Undo) | | | | | `role=status`, tự ẩn 2.4–5s |
| Avatar / stack | `.avatar`, `.avatar-stack` | màu `--mp-*`, viền 2px màu panel | sáng hơn | | ring | | `.is-following`: vòng màu thứ hai |
| Tabs | `.tab` | `--text-secondary` | `--text` | `aria-selected`: nền pressed | ring | | ← → chuyển tab Design/Prototype |
| Layer row | `.layer` | 32px | viền trong strong | `.is-selected` nền `--bg-selected` | ring | | `.is-in-selection`, `.is-hidden` (mờ 45%), `.is-locked`, `.is-remote-selected`, chỉ báo kéo thả `drop-before/after/inside`, input đổi tên `.layer__rename` |
| Paint row | `.paint-row` + `.paint` | swatch + hex | viền strong | mở color picker | ring | | `.is-style`, `.is-variable` (pill tên), `.is-mixed` |
| Align grid | `.align-grid` | 9 chấm | chấm sáng | `aria-pressed`: 3 vạch accent (xoay theo hướng flow) | ring | | `.is-h` khi flow ngang |
| File card | `.fcard` | viền 1px `--border` | viền strong, hiện nút sao | `.is-selected` viền 2px `--sel` | ring offset 2px | | badge "editing now", `.fcard__rename` |
| Folder card | `.fcard.fold` | 3 thumbnail | | | ring | | `.is-new` (viền nét đứt) |
| Chip (email) | `.chip` | nền pressed | | | | | `.is-invalid` đỏ |
| Selection box / size badge | `.sel-box`, `.size-badge` | `--sel` | | | | | `.is-component` |
| Remote selection / cursor | `.remote-sel`, `.mp-cursor` | màu `--mp-*` | | | | | ẩn qua View → Multiplayer cursors |
| Comment pin | `.pin` | avatar trong giọt nước | | `.is-active` ring sel | ring | | `.is-resolved` xám, có `.done`, nằm dưới; `.count` |
| Guides / đo | `.guide-line`, `.measure-label` | `--guide` | | | | | |

## 6. Quy tắc tương tác

**Chọn:**
- Click trong một frame cấp trên cùng sẽ chọn con trực tiếp của frame đó. Click tiếp lên layer đã chọn sẽ đi sâu thêm một cấp. Click vào nền frame hoặc nhãn frame sẽ chọn frame.
- Click, double-click, hover và menu chuột phải nhìn xuyên qua phần trong suốt của ảnh và lấy layer thấy được bên dưới. Layer đang chọn vẫn kéo được từ mọi chỗ trong khung của nó.
- `⌘`+click chọn thẳng layer sâu nhất. `⇧`+click thêm hoặc bớt layer khỏi selection.
- `Enter` chọn các layer con, `⇧Enter` chọn layer cha, `Tab`/`⇧Tab` chuyển sang layer anh em.
- `Esc` lần lượt đóng popover, thoát chế độ vector, thoát theo dõi, thoát comment, chọn layer cha, rồi bỏ chọn, cuối cùng trả tool về Move.

**Ô số:**
- Kéo ngang trên label (X, Y, W, icon) để scrub giá trị. Mỗi 2px chuột là một bước; giữ `⇧` để ×10, giữ `⌥` để ×0.1.
- Nhập được biểu thức toán: `+ - * / ( )`, chấp nhận `×`, `÷`. Ví dụ `120/2`, `16*3+4`.
- `Enter` để áp dụng và rời ô, `Esc` để khôi phục giá trị cũ, blur cũng áp dụng. Biểu thức sai thì viền đỏ, hoặc khi blur thì khôi phục giá trị cũ.
- `↑`/`↓` tăng giảm theo bước (`⇧` ×10). Giá trị được kẹp theo `data-min`/`data-max`. Focus vào ô sẽ chọn toàn bộ nội dung.

**Giá trị "Mixed":**
- Khi chọn nhiều layer có giá trị khác nhau, ô để trống với placeholder "Mixed" màu `--text-tertiary`. Nhập giá trị mới sẽ áp cho tất cả layer.
- Fill/Stroke dạng mixed hiện dòng "Click + to replace mixed content".

**Kích thước Hug / Fill / Fixed:**
- Chevron trong ô W/H mở menu Fixed width (số), Hug contents, Fill container, Add min…, Add max…
- Hug chỉ bật được với auto layout, text hoặc instance. Fill chỉ bật được khi layer cha có auto layout.

**Menu:**
- Mở bằng click hoặc phím; item đầu tiên được focus.
- `↑`/`↓`/`Home`/`End` để duyệt, `→` mở submenu, `←` đóng submenu, `Enter`/`Space` để chạy, `Esc` đóng rồi trả focus về nút đã mở. Submenu cũng mở khi hover sau 90ms.

**Layers:**
- Double-click tên (hoặc `F2`, `⌘R`) để đổi tên. Khi đổi tên: `Enter` lưu, `Esc` hủy, `Tab` lưu rồi chuyển sang đổi tên layer kế tiếp.
- Kéo thả để sắp xếp: nửa trên/dưới của row là chèn trước/sau, vùng giữa của frame/group là đưa vào trong. Không cho thả layer vào chính con cháu của nó.
- Hover một row sẽ tô viền object tương ứng trên canvas. `↑`/`↓` để duyệt, `→`/`←` mở/đóng nhánh.

**Canvas:**
- Scroll để pan, `⌘`/`Ctrl` + scroll (hoặc pinch) để zoom quanh con trỏ.
- Giữ `Space` rồi kéo để pan. `H` là tool Hand.
- Phím mũi tên: nudge layer đang chọn, hoặc pan khi không chọn gì.

**Popover:** đóng khi bấm ra ngoài, nhấn Esc hoặc nút X. Mở menu từ một select bên trong popover thì popover vẫn giữ nguyên.

**Trang file:**
- Click để chọn, double-click hoặc `Enter` để mở editor.
- Chuột phải, `⇧F10` hoặc phím menu để mở menu file. `F2` để đổi tên, `Delete` để chuyển vào Trash (có Undo), mũi tên để di chuyển trong lưới.

## 7. Bảng phím tắt

Ký hiệu macOS; trên Windows đổi `⌘` thành `Ctrl`, `⌥` thành `Alt`. Cột Nguồn:
- **observed** = đọc trực tiếp từ menu và toolbar của Figma web (UI3, 24/12/2026), do phiên điều phối cung cấp, hoặc từ help.figma.com.
- **std** = phím mặc định đã biết của Figma nhưng chưa thấy trong menu; cần kiểm tra trong panel Keyboard shortcuts của Figma trước khi chốt.

Danh sách máy đọc được nằm ở `design/prototype/assets/js/editor-data.js` (`ED.shortcuts`). Sheet phím tắt, dropdown toolbar và các menu trong prototype dùng đúng các phím này.

| Nhóm | Lệnh | Phím | Nguồn |
|---|---|---|---|
| Tool | Move / Hand / Scale | `V` / `H` / `K` | observed |
| Tool | Frame / Section / Slice | `F` / `⇧S` / `⌃⇧S` | observed |
| Tool | Rectangle / Line / Arrow / Ellipse | `R` / `L` / `⇧L` / `O` | observed |
| Tool | Image/video (cũng là File → Place image) | `⇧⌘K` | observed |
| Tool | Pen / Pencil / Text | `P` / `⇧P` / `T` | observed |
| Tool | Comment / Sticky note | `C` / `S` | observed |
| Tool | Actions | `⌘K` | observed |
| Tool | Actions (phím phụ) | `⌘/` | std |
| Tool | Find text and layers | `⌘F` | std |
| Tool | Eyedropper (trong color picker) | `I` | std |
| View | Pixel grid / Layout guides / Rulers | `⇧'` / `⇧G` / `⇧R` | observed |
| View | Comments / Annotations / Pixel preview | `⇧C` / `⇧Y` / `⇧⌘P` | observed |
| View | Outlines | `⌘Y` | std |
| View | Minimize UI / Show/Hide UI / Multiplayer cursors | `⇧⌘\` / `⌘\` / `⌥⌘\` | observed |
| View | Keyboard shortcuts | `⌃⇧?` | observed |
| Zoom | Zoom in / out | `⌘+` / `⌘–` | observed |
| Zoom | Zoom to 100% / fit / selection | `⌘0` / `⇧1` / `⇧2` | observed |
| Zoom | Zoom to previous / next frame | `⇧N` / `N` | observed |
| Zoom | Find previous / next frame | `Home` / `End` | observed |
| Zoom | Pan | `Space` + kéo | std |
| Zoom | Pan bằng phím mũi tên (khi không chọn gì) | `←↑→↓` | observed |
| Chọn | Select all / Children / Parent | `⌘A` / `Enter` / `⇧Enter` | std |
| Chọn | Sibling kế tiếp / trước | `Tab` / `⇧Tab` | observed |
| Chọn | Deep select / Đo khoảng cách | `⌘`+click / giữ `⌥` | std |
| Sửa | Copy / Paste to replace / Copy as PNG | `⌘C` / `⇧⌘R` / `⇧⌘C` | observed |
| Sửa | Rename | `⌘R` | observed |
| Sửa | Paste / Duplicate / Delete | `⌘V` / `⌘D` / `⌫` | std |
| Sửa | Copy / Paste properties | `⌥⌘C` / `⌥⌘V` | std |
| Sửa | Undo / Redo (chỉ thao tác của mình) | `⌘Z` / `⇧⌘Z` | std |
| Sắp xếp | Group / Frame selection / Ungroup | `⌘G` / `⌥⌘G` / `⌘⌫` | observed |
| Sắp xếp | Bring to front / Send to back | `]` / `[` | observed |
| Sắp xếp | Bring forward / Send backward | `⌘]` / `⌘[` | std |
| Sắp xếp | Show/Hide / Lock/Unlock | `⇧⌘H` / `⇧⌘L` | observed |
| Sắp xếp | Flip horizontal / vertical | `⇧H` / `⇧V` | observed |
| Sắp xếp | Align left / horizontal centers / right | `⌥A` / `⌥H` / `⌥D` | observed |
| Sắp xếp | Align top / vertical centers / bottom | `⌥W` / `⌥V` / `⌥S` | observed |
| Sắp xếp | Tidy up | `⌃⌥T` | observed |
| Sắp xếp | Distribute horizontal / vertical spacing | `⌃⌥H` / `⌃⌥V` | observed |
| Sắp xếp | Xoay 1° | `⌘⌥↑` / `⌘⌥↓` | observed |
| Component & layout | Add / Suggest auto layout | `⇧A` / `⌃⇧A` | observed |
| Component & layout | Remove auto layout | `⌥⇧A` | std |
| Component & layout | Resize to fit | `⌥⇧⌘R` | observed |
| Component & layout | Create component | `⌥⌘K` | observed |
| Component & layout | Detach instance | `⌥⌘B` | std |
| Component & layout | Flatten / Outline stroke / Use as mask | `⌥⇧F` / `⌥⌘O` / `⌃⌘M` | observed |
| Component & layout | Edit vector | `Enter` | std |
| Vector | Join / Smooth join / Delete and heal | `⌘J` / `⇧⌘J` / `⇧⌫` | observed |
| Vector | Move / Lasso / Pen / Paint bucket / Bend (khi sửa vector) | `V` / `Q` / `P` / `B` / giữ `⌘` | std |
| Text | Align left / center / right / justified | `⌥⌘L` / `⌥⌘T` / `⌥⌘R` / `⌥⌘J` | observed |
| Text | Bold / Italic / Underline | `⌘B` / `⌘I` / `⌘U` | std |
| File | Save to version history / Export | `⌥⌘S` / `⇧⌘E` | observed |
| File | Present | `⌥⌘↵` | std |
| Preferences | Snap to pixel grid | `⇧⌘'` | observed |
| Khác | Opacity 10–100% | `1` … `0` | std |

`⇧⌘K` chỉ dùng cho Place image/Image-video, không gán cho lệnh khác. `⌘'` không còn gán cho Pixel grid.

Trình duyệt giữ lại vài tổ hợp như `⌘N`, `⌘T`, `⌘W`, nên trên web chúng không thể gán lại. Bản Electron (nếu có) mới dùng được các phím này.

## 8. Theme

- Thuộc tính `data-theme="dark|light"` đặt trên `<html>`. Lựa chọn lưu trong `localStorage['ds-theme']` với giá trị `dark | light | system`; `system` theo `prefers-color-scheme`.
- Có thể đổi theme ở: Main menu → Preferences → Theme, menu avatar của mình (editor), menu team switcher (trang file), và lệnh "Switch theme" trong `⌘K`.
- Ở light theme, menu, tooltip và toast vẫn dùng nền tối. Màn Present luôn tối.

## 9. Accessibility

Tỷ lệ contrast đã đo (công thức WCAG 2.1):

| Cặp màu | Dark | Light |
|---|---|---|
| Chữ chính / panel | 12.99 | 16.48 |
| Chữ phụ / panel | 6.75 | 5.74 |
| Placeholder, "Mixed" / ô nhập | 4.65 | 4.68 |
| Chữ / dòng đang chọn | 8.42 | 13.59 |
| Link, icon accent / panel | 5.85 | 5.36 |
| Tên component / panel | 5.36 | 5.69 |
| Chữ trắng / nút primary, hover menu, size badge | 5.14 | 5.14 |
| Chữ trắng / size badge component | 4.71 | 4.71 |
| Chữ menu / nền menu | 15.12 | 15.12 |
| Lỗi / panel | 5.12 | 4.77 |
| Cảnh báo / panel | 7.46 | 5.00 |
| Viền selection / canvas (non-text, cần 3:1) | 5.08 | 4.08 |
| Icon trắng / tool đang chọn (non-text) | 3.24 | 4.45 |
| Guide / canvas (non-text) | 4.67 | 3.72 |
| Nhãn đo (chữ trắng / nền) | 4.94 | 4.94 |
| Focus ring / panel (non-text) | 4.36 | 4.45 |
| Viền ô nhập form / panel (non-text) | 3.59 (3.20 trên dialog) | 3.45 |
| Chữ trắng trên 7 màu multiplayer | 4.53 – 5.59 | như dark |

Các quy tắc còn lại:
- **Focus:** mọi phần tử tương tác có `:focus-visible` với ring 2px `--focus-ring`, offset 1px (card file offset 2px). Không hiện ring khi click chuột.
- **Bàn phím:**
  - Toàn bộ menu, dialog, bảng lệnh, cây layer, tab, lưới file và form đều dùng được bằng bàn phím (xem mục 6).
  - Dialog giữ focus bên trong, Esc để đóng, đóng xong trả focus về nút đã mở.
  - `F6` chuyển focus vào toolbar (hành vi Figma đã quan sát, cần làm trong bản React).
- **ARIA:**
  - `role=tree/treeitem` kèm `aria-level`, `aria-expanded`, `aria-selected` cho Layers.
  - `role=menu/menuitem/menuitemcheckbox` cho menu; `role=tablist/tab` cho tab.
  - `role=dialog` kèm `aria-modal` cho dialog; `role=toolbar` cho toolbar; `role=slider` cho thanh hue/alpha.
  - `aria-live` cho toast và vùng nội dung trang file; `role=alert` cho lỗi đăng nhập.
- **Kích thước vùng bấm:**
  - Control chuẩn của editor là 24px (input, select, icon button), đạt mốc 24×24px của WCAG 2.2 SC 2.5.8.
  - Một số control nhỏ hơn để giữ mật độ giống Figma và **chưa đạt** SC 2.5.8: caret của toolbar (14×32px), nút trong segmented (cao 20px), nút khóa/ẩn trên layer (22px), chevron chọn Hug/Fill trong ô W/H (18px). Mọi lệnh của các control này đều làm được bằng cách khác: phím tắt, menu hoặc bàn phím trong menu.
  - Khi làm bản React, cân nhắc nới vùng bấm vô hình lên 24px bằng padding hoặc pseudo-element mà không đổi hình thức.
  - Editor không nhắm tới mốc 44px cho cảm ứng vì chỉ chạy trên desktop. Trang đăng nhập dùng control 40px, trang file dùng 32–40px.
- **Giảm chuyển động:** tôn trọng `prefers-reduced-motion` (mục 2.6).
- **Tiếng Việt:** Inter có subset tiếng Việt, đã kiểm tra hiển thị với "Lan Phạm", "Quốc Huy", "Đức Long", "Thảo Vy". Nhãn giao diện giữ tiếng Anh như Figma.
- **Vấn đề đã biết:** ô số trong editor (nền `--bg-field` trên panel) có độ tương phản biên dưới 3:1 khi nghỉ, giống Figma. Ô được nhận diện nhờ label và giá trị bên trong, và hiện viền khi hover/focus. Nếu cần chặt hơn thì thêm tùy chọn "Increase contrast" trong Preferences.

## 10. Khác biệt có chủ đích so với Figma

| Hạng mục | Figma | Layerly |
|---|---|---|
| Tên sản phẩm | Figma | Layerly |
| Logo | Logo Figma (5 màu) | Logo riêng: ô vuông bo góc xanh accent `#0B6FC4`, hình vuông trắng chồng hình tròn xanh nhạt `#8CCBFA` (`DS.LOGO`, `assets/favicon.svg`). Không dùng bộ 5 màu logo Figma |
| Icon | Bộ icon độc quyền | Lucide v1.96.0 (ISC), sprite inline trong `assets/js/icons.js` |
| Font UI | Font độc quyền của Figma | Inter (OFL), tự host |
| Bảng màu | Neutral xám, accent xanh dương, component tím, guide đỏ cam | Cùng tinh thần (theo yêu cầu người dùng ngày 24/12/2026). Mỗi hex nằm trong dải tương ứng nhưng không trùng mã Figma: accent `#0D93F2`/`#0B6FC4`, component `#B18AFF`/`#8B4FEF`/`#7F3FE0`, guide `#F0522C`/`#E5441E`, panel `#2B2B2B`, canvas `#1F1F1F`. Nút primary dùng xanh đậm hơn để chữ trắng đạt AA |
| Rail trái | File, Agents, Assets, Tools, Variables | File, Assets, Variables, Help (bỏ Agents, Tools vì ngoài phạm vi) |
| Toolbar | Có Code/Spec, chuyển chế độ Draw/Design/Motion/Dev | Bỏ các phần đó. Nhóm Comment giữ nguyên Comment và Sticky note |
| Panel Design | Ready for dev, MCP connection | Bỏ |
| Menu chuột phải, Main menu | Build this with code, Add motion, Plugins, Widgets | Bỏ |
| Trang file | Community, Resources, gói Free/Upgrade, "See what's included", ô prompt AI, tạo FigJam/Slides/Make/Spec | Bỏ; chỉ tạo Design file. Thêm "Drafts", "Trash" và tài khoản ở đáy sidebar |
| Đăng nhập | Tài khoản Figma, SSO | Email `@example.com` + mật khẩu mail, khóa tạm sau 5 lần sai |
| Share | Mời bất kỳ email | Chỉ nhận `@example.com`; link access trong phạm vi công ty |
| Variables | Mở từ rail / panel phải | Giống vậy; thêm nút "Open variables" ở panel phải khi không chọn gì |
| Present | Mở tab mới | Overlay trong cùng tab (prototype). Bản thật nên mở tab mới như Figma |

## 11. Giấy phép tài sản bên thứ ba

- Inter © The Inter Project Authors, SIL Open Font License 1.1: `design/prototype/assets/fonts/OFL-Inter.txt`.
- Lucide © Lucide Icons and Contributors, ISC License (một phần dẫn xuất từ Feather, MIT): `design/prototype/assets/icons/LICENSE-lucide-ISC.txt`. Không dùng icon thương hiệu `figma` của Lucide.

## 12. Việc cần làm khi chuyển sang React

1. Import `tokens.css` nguyên vẹn. Chuyển `components.css` thành component; giữ tên prop theo trạng thái ở mục 5.
2. Panel trái/phải kéo rộng được (240–480 / 240–400px) và nhớ độ rộng theo người dùng.
3. Làm `F6` để focus toolbar, và chọn vùng bằng bàn phím `⌥Space` (đã quan sát trên Figma).
4. Đối chiếu các phím cột **std** trong panel Keyboard shortcuts của Figma trước khi chốt.
5. Thứ tự section ở mục 4.3 là hợp đồng giao diện; mọi thay đổi phải cập nhật tài liệu này.
