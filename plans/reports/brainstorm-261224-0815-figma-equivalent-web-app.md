# Phân tích Figma và phương án xây web app tương đương

Ngày: 2026-12-24. Giai đoạn: phân tích và chốt quyết định, chưa viết code.

## 1. Kết luận chính

- "Tương tự 100% Figma" là bài toán cỡ **hàng chục đến hàng trăm năm-kỹ-sư**. Figma hiện có khoảng 10 sản phẩm chạy trên cùng một engine. Riêng phần lõi Design editor đã gồm renderer C++ biên dịch sang WebAssembly chạy WebGPU, multiplayer server viết bằng Rust, cùng engine text, vector, layout và component riêng.
- Làm được, nhưng phải chia pha. Pha 1 nên là lõi **Design editor + multiplayer**, vì mọi sản phẩm khác (Dev Mode, FigJam, Slides, Sites, Buzz, Motion…) đều là lớp chạy trên lõi này.
- Có ba hướng: tự viết từ đầu, fork Penpot (mã nguồn mở, MPL-2.0, đã có khoảng 60–70% tính năng lõi), hoặc tự viết nhưng dựa trên thư viện có sẵn. Khuyến nghị nằm ở mục 6.
- Ràng buộc pháp lý: được làm **tính năng tương đương**, nhưng không dùng tên, logo, icon, asset hay code của Figma. Không decompile app. Giao diện nên có nhận diện riêng thay vì sao chép pixel-by-pixel. File `.fig` là định dạng độc quyền, không có tài liệu công khai.

Về bản cài trên máy: `/Applications/Figma.app` (v126.13.7) chỉ là vỏ Electron. Editor thật được tải từ figma.com lúc chạy, nên app không phải nguồn để phân tích. Báo cáo này dựa trên tài liệu công khai.

## 2. Các sản phẩm của Figma (tính đến 12/2026)

| Sản phẩm | Chức năng | Phụ thuộc vào |
|---|---|---|
| Figma Design | Thiết kế UI, vector, prototype | Lõi |
| Dev Mode | Inspect, sinh code/CSS, Code Connect, so sánh thay đổi | Lõi + document model |
| FigJam | Whiteboard: sticky, connector, stamp, timer, vote | Lõi canvas + multiplayer |
| Figma Slides | Trình chiếu tương tác | Lõi + prototype engine |
| Figma Sites | Dựng và publish website responsive | Lõi + layout → HTML/CSS + hosting |
| Figma Make | Prompt hoặc thiết kế → app chạy được (AI) | LLM + code runtime |
| Figma Buzz | Asset marketing theo template, nhân bản hàng loạt | Lõi + components/variables |
| Figma Draw | Minh họa vector nâng cao (brush, texture, pattern) | Vector engine |
| Figma Motion (Config 2026) | Timeline, keyframe, easing; export CSS/JSON/React/MP4/WebM/GIF/SVG động | Lõi + animation engine + video encoder |
| Figma Weave / Shaders / AI agent (2026) | Sinh shader, style transfer, agent có skills/connectors, plugin sinh bằng prompt | LLM + GPU shader runtime |
| Đang beta/sắp ra | Code Layers (layer ↔ code), 3D transforms, agent cho FigJam/Slides | — |

## 3. Tính năng theo phân hệ của Design editor (phần lõi)

1. **Canvas và viewport:** zoom/pan vô hạn, nhiều page, hàng chục nghìn layer vẫn mượt, pixel grid, ruler, guide, snapping, smart selection, distance measurement.
2. **Layer và cây tài liệu:** frame, group, section, khóa/ẩn, đổi tên, sắp xếp z-order, mask, boolean group.
3. **Hình và vector:** rect, ellipse, polygon, star, line, arrow. Pen tool với **vector network** (một điểm nối được nhiều cạnh, khác path SVG thông thường). Boolean union/subtract/intersect/exclude, flatten, outline stroke, corner smoothing kiểu squircle, variable-width stroke, brush.
4. **Style:** nhiều fill (solid, linear/radial/angular/diamond gradient, image, video), stroke trong/giữa/ngoài với dash và cap, effect (drop/inner shadow, layer/background blur, noise, texture), blend mode, opacity. Có shared styles.
5. **Text:** shaping đa ngôn ngữ (Việt, Ả Rập RTL, CJK, emoji), OpenType features, variable fonts, font local và Google Fonts, auto width/height, list, link, text styles, xuống dòng theo chuẩn Unicode.
6. **Layout:** constraints, layout grid, **auto layout** (tương đương flexbox, gồm wrap, min/max, absolute child), grid layout, responsive resize.
7. **Components:** main component, instance, override, variants, component properties (boolean/text/instance swap/slot), nested instance. Thư viện chia sẻ giữa các file, publish/update có review.
8. **Variables và design tokens:** kiểu color, number, string, boolean; collection, mode (light/dark…), alias, scope. Dùng được trong prototype (conditional, expression).
9. **Prototype:** flow, trigger (click, hover, drag, after delay, key), action, smart animate, overlay, scroll và fixed, interactive components, presentation view, mirror trên mobile.
10. **Cộng tác:** multiplayer realtime, cursor và selection của người khác, observation mode, comment và annotation, version history, branching và merge, audio spotlight.
11. **Import/Export:** PNG/JPG/SVG/PDF theo slice và scale, copy-as-CSS/SVG, import SVG/PDF/ảnh, import và export `.fig`.
12. **Mở rộng:** Plugin API (sandbox JS + iframe UI), widgets, REST API, webhooks, MCP server cho AI agent, Code Connect.
13. **Workspace:** team, project, file, quyền (view/edit/admin), chia sẻ link, SSO/SCIM, billing theo seat, trình duyệt file, tìm kiếm, offline cache.
14. **AI:** sinh layout, rename layer, tìm asset theo ngữ nghĩa, sinh ảnh, xóa nền, dịch text, agent.

## 4. Kiến trúc của Figma và công nghệ web tương đương

| Phân hệ | Figma dùng | Phương án tương đương |
|---|---|---|
| Renderer | C++ → WASM (Emscripten), WebGPU, fallback WebGL | Rust/C++ → WASM với Skia (CanvasKit) hoặc wgpu/WebGPU. Penpot đang làm đúng hướng này (Rust + Skia). |
| UI ngoài canvas | React + TypeScript | React/TS (hoặc Solid) |
| Document model | Cây node, mỗi property có ID; thứ tự con dùng fractional indexing | Như bên trái; schema định nghĩa một lần, sinh type cho cả client và server |
| Multiplayer | Server làm trọng tài, last-writer-wins theo từng property, WebSocket, server Rust | Tự viết theo mô hình đó (đơn giản hơn CRDT), hoặc dùng Loro/Yjs (CRDT) |
| Text | Engine shaping riêng | HarfBuzz + ICU (CanvasKit Paragraph đã đóng gói sẵn) |
| Boolean và vector | Engine riêng | Clipper2 / lyon / tự viết. Vector network phải tự viết. |
| Auto layout | Engine riêng | Yoga (flexbox) hoặc Taffy (Rust, có flex và grid) |
| Plugin sandbox | QuickJS/Realms + iframe | QuickJS-WASM + iframe postMessage |
| Lưu trữ | Postgres, S3, file nhị phân theo chunk | Postgres + S3/MinIO + Redis |
| Export | Render phía client và server | Cùng renderer chạy headless (WASM trên Node, hoặc native) |

## 5. Phần khó, xếp từ khó nhất

1. **Renderer hiệu năng cao:** tile, cache, culling, chạy mượt 100k node, khử răng cưa, blur, blend mode trên GPU.
2. **Multiplayer + undo/redo:** undo phải chỉ hoàn tác thao tác của chính mình khi người khác đang sửa cùng file. Còn có offline, reconnect và xung đột reparent (kéo node vào chính con cháu của nó).
3. **Lan truyền component/instance/override/variable:** sửa main component phải cập nhật nghìn instance mà vẫn giữ override, cùng với variant, nested instance và library update.
4. **Text:** shaping, kerning, font fallback, tiếng Việt có dấu, RTL, IME, chỉnh text trực tiếp trên canvas.
5. **Vector network và boolean:** nhiều trường hợp biên về hình học.
6. **Auto layout giống hệt hành vi Figma:** hug/fill/fixed, wrap, min/max, absolute position, text reflow.
7. **Prototype engine + smart animate:** ghép layer giữa hai frame để nội suy chuyển động.
8. **Plugin API tương thích:** đây là bề mặt API rất lớn.
9. **Lớp tổ chức:** team, quyền, chia sẻ, billing, SSO, version history, branching.
10. **Sản phẩm phụ:** FigJam, Slides, Sites (publish và hosting), Motion (video encode), AI.

## 6. Ba hướng tiếp cận

### A. Tự viết từ đầu (TS + Rust/WASM + Skia/WebGPU)
- Ưu điểm: toàn quyền kiến trúc và hiệu năng, không bị giới hạn bởi license.
- Giả định chịu lực: team có người mạnh về đồ họa và hệ phân tán.
- Hỏng đầu tiên khi: renderer và multiplayer tốn 6–12 tháng mới đạt mức dùng được, trước khi có tính năng nào khác.
- Ước lượng: lõi Design editor đạt khoảng 70% Figma Design cần 4–6 kỹ sư giỏi trong 12–18 tháng.

### B. Fork Penpot (MPL-2.0)
- Ưu điểm: đã có vector, boolean, component, variant, flex và grid layout, prototype, inspect, multiplayer, comment, plugin API, tokens, self-host. Renderer WebGL/Rust mới vào beta từ Penpot 2.16 (06/2026).
- Giả định chịu lực: team chấp nhận Clojure/ClojureScript, và MPL-2.0 (file nào sửa thì phải công bố mã nguồn file đó).
- Hỏng đầu tiên khi: team không đọc được Clojure, hoặc cần đổi kiến trúc lõi (ví dụ mô hình multiplayer) và phải đi ngược upstream.
- Ước lượng: có bản chạy được ngay. Đạt gần Figma Design hơn cần 2–4 kỹ sư trong 6–12 tháng.

### C. Tự viết trên thư viện có sẵn (khuyến nghị nếu muốn sở hữu code bằng TS/Rust)
- CanvasKit (Skia WASM, có Paragraph/HarfBuzz) cho render và text, Taffy/Yoga cho auto layout, Clipper2 cho boolean, Loro (CRDT Rust/WASM) hoặc server tự viết cho multiplayer, QuickJS-WASM cho plugin, Postgres + S3.
- Giả định chịu lực: CanvasKit đủ nhanh tới vài chục nghìn node (sau này có thể thay bằng renderer WebGPU tự viết sau cùng một interface).
- Hỏng đầu tiên khi: file rất lớn khiến CanvasKit nghẽn, phải viết lại renderer.
- Ước lượng: rút ngắn A khoảng 30–40%.

**Khuyến nghị:**
- Muốn có sản phẩm nhanh và chấp nhận Clojure: chọn B.
- Muốn sở hữu stack TS/Rust và có lộ trình dài hạn: chọn C.
- A chỉ hợp lý khi có team đồ họa chuyên sâu.

## 7. Lộ trình đầy đủ (không cắt phạm vi, chỉ chia thứ tự)

| Pha | Nội dung | Tiêu chí hoàn thành |
|---|---|---|
| 0 | Nền móng: monorepo, document schema, renderer cơ bản, lưu/mở file | Vẽ, lưu, mở lại 1.000 hình ở 60fps |
| 1 | Design core: shape, frame, group, pen/vector network, boolean, fill/stroke/effect, text, constraints, export PNG/SVG/PDF | Dựng lại được một màn hình mobile thật |
| 2 | Auto layout, grid, components/variants/properties, styles, variables/modes | Dựng được design system có light/dark |
| 3 | Multiplayer, cursor, comment, version history, quyền, chia sẻ link | 5 người sửa cùng file không mất dữ liệu; undo đúng theo từng người |
| 4 | Prototype + smart animate + presentation; thư viện dùng chung giữa file | Click-through prototype có chuyển động |
| 5 | Dev Mode: inspect, CSS/iOS/Android code, so sánh thay đổi; Plugin API + REST API + MCP | Chạy được plugin mẫu; dev lấy được spec |
| 6 | FigJam (whiteboard) và Slides | Workshop và trình chiếu trên cùng engine |
| 7 | Sites (publish HTML) và Buzz (template hàng loạt) | Publish được trang responsive |
| 8 | Motion (timeline, export video/CSS), Draw nâng cao (brush, texture) | Export MP4/GIF từ timeline |
| 9 | AI: agent, sinh layout, Make (prompt → app), shader | Agent thao tác được canvas qua MCP |
| 10 | Doanh nghiệp: SSO/SCIM, billing, branching, audit, offline | Sẵn sàng bán cho team |

## 8. Quan sát trực tiếp trong Figma web (UI3, 24/12/2026)

Phiên quan sát dùng tài khoản của người dùng (gói Free) và một file có sẵn, chỉ xem, không sửa gì.

- **Màn hình quản lý file:**
  - Sidebar: Recents, Drafts, Community, All folders, Resources, Trash, Starred.
  - Nút tạo file mới: Design, FigJam, Slides, Make, Spec, More.
  - Ô prompt AI "Design a file". Xem file dạng lưới hoặc danh sách.
  - Tab Recently viewed / Shared files / Shared folders.
- **Bố cục editor:**
  - Thanh trái: File, Agents, Assets, Tools, Variables.
  - Panel trái: Pages (tìm kiếm, thêm page), Layers dạng cây (icon theo loại node, nút khóa và ẩn trên từng dòng).
  - Toolbar nổi ở đáy canvas.
  - Panel phải: avatar multiplayer, Present/Prototype view, Share, tab Design/Prototype, menu zoom.
- **Toolbar (phím tắt):**
  - Move: Move V, Hand H, Scale K.
  - Region: Frame F, Section ⇧S, Slice ⌃⇧S.
  - Shape: Rectangle R, Line L, Arrow ⇧L, Ellipse O, Polygon, Star, Image/video ⇧⌘K.
  - Creation: Pen P, Pencil ⇧P.
  - Type: Text T, Text on path.
  - Code: Code B, Spec D.
  - Comment: Comment C, Sticky note S.
  - Actions (⌘K).
  - Chuyển chế độ toolbelt: Draw / Design / Motion / Dev Mode.
- **Panel Design khi chọn một frame:**
  - Đầu panel: chọn preset kích thước frame, Ready for dev, Create component.
  - Position: căn 6 hướng, X/Y, rotation, xoay 90°, lật ngang/dọc.
  - Layout: Freeform/Vertical/Horizontal/Grid, W/H, khóa tỷ lệ, Resize to fit, Clip content.
  - Appearance: opacity, blend mode, corner radius, bo góc riêng từng góc.
  - Fill: nhiều fill, áp style hoặc variable.
  - Stroke: màu, align Inside/Center/Outside, weight, stroke từng cạnh, cài đặt nâng cao.
  - Effects, Selection colors, Layout guide, Export.
  - Khi không chọn gì: màu nền page, Styles, Export, MCP connection.
- **Panel Prototype:** flow starting point, Add action, Scroll overflow, kéo nút tròn để nối frame với frame, Play/Present.
- **Menu chuột phải trên frame:** Copy, Paste to replace, Copy/Paste as, Build this with code, Add motion, Bring to front/Send to back, Convert to section, Group/Frame selection/Ungroup, Rename, Flatten, Outline stroke, Set as thumbnail, Use as mask, Add auto layout, More layout options, Create component, Plugins, Widgets, Show/Hide, Lock/Unlock, Flip.
- **Main menu:**
  - File: New, Place image, Duplicate, Save local copy, Save to version history, Show version history, Export, Export frames to PDF, Create branch.
  - Edit (khi chưa chọn gì, chỉ hiện nhóm copy): Copy as text/CSS/CSS all layers/SVG/animated SVG/PNG.
  - View: Pixel grid, Layout guides, Rulers, Slices, Comments, Stickies, Annotations, Outlines, Pixel preview, Mask/Frame outlines, Memory usage, ẩn/thu nhỏ UI, Multiplayer cursors, zoom (in/out/100%/fit/selection), chuyển page/frame.
  - Object (khi chưa chọn gì): Suggest auto layout, Remove all auto layout, khóa tỷ lệ, Resize to fit, Hug/Fill width/height.
  - Text: căn ngang trái/giữa/phải/đều, căn dọc trên/giữa/dưới.
  - Arrange: Round to pixel, Align ×6, Tidy up, Pack, Distribute ×8.
  - Vector: Join, Smooth join, Delete and heal, Split, Simplify, Offset.
  - Plugins, Widgets, Libraries.
  - Preferences: snap to geometry/objects/pixel grid, nudge amount, theme, color profile, keyboard layout, các tùy chọn zoom và pan.
  - Help: bảng phím tắt.

Các menu trên được đọc khi vừa mở file hoặc mới chọn một frame. Nhiều lệnh chỉ hiện theo ngữ cảnh (khi chọn text, vector, component…), nên danh sách này là mức tối thiểu và sẽ được bổ sung khi lên plan chi tiết.

## 9. Quyết định đã chốt (24/12/2026)

| Câu hỏi | Quyết định |
|---|---|
| Sản phẩm trong pha đầu | Chỉ Figma Design. Chưa làm Dev Mode, FigJam, Slides, Sites, Buzz, Make, Motion. |
| Hướng kỹ thuật | C: TypeScript/React + Rust/WASM khi cần, dùng thư viện có sẵn (CanvasKit/Skia, Taffy hoặc Yoga, Clipper2, Loro hoặc multiplayer server tự viết) |
| Multiplayer | Có ngay pha đầu |
| Import/export `.fig` | Không |
| Mục đích | Dùng nội bộ cho team |
| Nơi đặt code | `~/App/design-studio` (đã `git init`, nhánh `main`) |

## 10. Brainstorm contract (đã chốt)

- **Outcome:** web app `design-studio` cho team dùng nội bộ, có các tính năng của Figma Design ở mục 3 (nhóm 1–11 và 13, bỏ phần `.fig`) và mục 8, có multiplayer realtime. Có thể cài lên server riêng.
- **Constraints:**
  - Theo hướng C.
  - Không dùng tên, asset hay code của Figma; UI theo bố cục quen thuộc nhưng có nhận diện riêng.
  - Chạy trên Chrome/Edge/Safari/Firefox desktop.
  - Một document model dùng chung cho editor, server và export.
- **Non-goals:**
  - Dev Mode, FigJam, Slides, Sites, Buzz, Make, Motion, AI agent.
  - Import/export `.fig`.
  - Billing, SSO/SCIM, gói trả phí.
  - Plugin marketplace công khai (Plugin API nội bộ để sau, do tính năng plugin trong Figma Design còn chờ chốt).
- **Acceptance criteria:**
  - Dựng lại được một màn hình thật của team (ví dụ một file UI game hiện có) bằng frame, shape, vector, text, ảnh, auto layout và component/variant.
  - 5 người sửa cùng một file không mất dữ liệu, thấy cursor và selection của nhau, undo chỉ hoàn tác thao tác của chính mình.
  - Export PNG/JPG/SVG/PDF đúng với canvas.
  - Canvas đạt 60fps với 10.000 node; độ trễ đồng bộ dưới 150ms trong mạng LAN.
  - Có version history, comment, chia sẻ theo quyền xem/sửa.
- **Trade-offs:**
  - Hướng C phụ thuộc vào giả định CanvasKit đủ nhanh. Hỏng đầu tiên khi file có quá nhiều node hoặc effect nặng.
  - Cách giảm rủi ro: giấu renderer sau một interface, để sau này thay bằng renderer WebGPU mà không động tới editor.
- **Better approaches:** không có. Hướng C đúng với yêu cầu sở hữu code TS và dùng nội bộ. Penpot (B) nhanh hơn nhưng người dùng đã chọn C.

## 11. Bước tiếp theo

Lập plan triển khai trong `plans/` cho các pha 0–4 của mục 7, giới hạn trong Figma Design. Plan gồm:

- Monorepo, document schema, renderer, các công cụ và panel ở mục 8.
- Auto layout, components, variables.
- Multiplayer, comment, version history, quyền.
- Prototype.
- Export.

## Câu hỏi còn mở

1. Plugin API (menu Plugins/Widgets) có nằm trong phạm vi Design không, hay để sau?
2. Đăng nhập cho team: email/mật khẩu nội bộ, Google, hay cả hai?
3. Server chạy ở đâu: máy chủ nội bộ, VPS hay cloud?

## Nguồn

- Config 2026 recap: https://dev.classmethod.jp/en/articles/figma-config-2026-recap/
- TechCrunch tóm tắt Config 2026: https://thehuman2ai.com/design/radar/techcrunch-figma-code-layers-config-2026
- Figma product overview: https://help.figma.com/hc/en-us/articles/14563969806359
- Figma WebGPU renderer: https://www.figma.com/blog/figma-rendering-powered-by-webgpu/
- Figma multiplayer: https://www.figma.com/blog/multiplayer-editing-in-figma/ và https://madebyevan.com/figma/how-figmas-multiplayer-technology-works/
- Rust tại Figma: https://figma.com/blog/rust-in-production-at-figma/
- Penpot renderer: https://penpot.app/blog/penpots-new-rendering-system/ và https://community.penpot.app/t/whats-next-for-the-penpot-webgl-renderer/10627
