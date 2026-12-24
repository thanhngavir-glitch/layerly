# Kiến trúc design-studio

Nguồn chung cho mọi phase: package, luồng dữ liệu, interface renderer, giao thức sync, auth, vận hành, và các lựa chọn kỹ thuật kèm nguồn. Phase file chỉ trích dẫn mục ở đây.

Phiên bản thư viện được kiểm qua npm registry, crates.io hoặc GitHub API ngày 2026-12-24. Khi code, pin đúng version đã ghi và chỉ nâng có chủ đích.

## 1. Nguyên tắc

1. **KISS.** Ít package, ít dịch vụ. Một tiến trình Node, một Postgres, một volume file.
2. **Một document model** (`packages/document`) dùng chung cho editor, server, export và prototype.
3. **CRDT chỉ chứa ý định của người dùng.** Kết quả auto layout, cây instance đã resolve, giá trị variable theo mode, text đã shape đều được tính lại ở client và không ghi vào CRDT.
4. **Renderer nằm sau interface.** Chỉ `packages/renderer/canvaskit` biết về CanvasKit.
5. **Không gọi dịch vụ ngoài lúc chạy:** không CDN, không Google Fonts, không telemetry.
6. Không dùng tên, logo, icon, asset hay code của Figma. Bố cục quen thuộc, nhận diện riêng.

## 2. Cấu trúc repo

pnpm workspaces + Turborepo. Một crate Rust build sang WASM bằng `wasm-pack`.

```
apps/
  web/                 React + Vite: login, danh sách file, editor, present
    src/features/<tên>/  mỗi nhóm tính năng một thư mục: tool, lệnh, menu, mục panel
  server/              Fastify: REST, đăng nhập, phòng sync (WebSocket), lưu file
    src/modules/<tên>/   mỗi domain một thư mục: route + bảng DB
packages/
  document/            schema node/property, DocumentStore trên Loro, undo, codec giao thức sync
  engine/              không phụ thuộc React
    geometry/  text/  layout/  components/  tokens/  scene/  editor/  io/ (gồm io/psd)  prototype/
  renderer/            api/ (interface + kiểu render tree) và canvaskit/ (backend, gồm canvaskit/psd)
crates/
  layout/              bọc Taffy, layout cả cây trong một lần gọi
infra/
  docker-compose.yml, Dockerfile, backup.sh, .env.example, README.md (cài đặt và vận hành)
docs/                  benchmark, hướng dẫn người dùng ngắn, giới hạn đã biết
tests/acceptance/      kịch bản đo hiệu năng và nhiều người dùng cho nghiệm thu
```

Feature flag: biến môi trường `FEATURE_FLAGS` (danh sách tên) đọc ở server, trả cho client qua `GET /api/config`. Mục menu, tool, panel của tính năng chưa bật thì không hiện. Không có hệ thống flag riêng.

Quy tắc phụ thuộc (lint trong CI): `engine` chỉ import `renderer/api`, không import `renderer/canvaskit` hay React. `apps/web` là nơi ghép React, engine và backend CanvasKit.

Tránh đụng file chung khi làm song song: shell nạp `src/features/*/index.ts` bằng `import.meta.glob`, nên thêm tính năng là thêm thư mục, không sửa file đăng ký trung tâm. Đây cũng là seam rẻ cho Plugin API sau này. Migration DB do drizzle-kit sinh theo thứ tự merge. Phase merge sau rebase rồi sinh lại, không sửa migration đã merge.

## 3. Luồng dữ liệu

```
 Input (chuột, phím, IME, clipboard)
   ▼
 engine/editor: tool -> command -> DocumentStore.transact()   (Loro commit; UndoManager ghi thao tác local)
   │ change event (node, key)                      │ update bytes
   ▼                                               ▼
 engine/scene: resolve theo node bẩn          WebSocket ──► server: kiểm quyền, import, ghi Postgres, ack, broadcast
   cây node -> instance + override                ▲                                            │
   -> style/variable theo mode                    └──────────── update của người khác ◄─────────┘
   -> shape text -> auto layout
   -> transform tuyệt đối, bounds, spatial index -> render tree
   ▼
 Renderer: applySceneDiff, render(viewport) + overlay (selection, guide, cursor người khác)
   ├─► engine/io: export PNG/JPG (snapshot), SVG/PDF (từ render tree), chạy trong trình duyệt
   └─► engine/prototype: player dùng cùng scene + trạng thái runtime
```

Update remote đi qua `DocumentStore.importRemote` và sinh cùng loại change event, nên scene không phân biệt local hay remote. Scene giữ bảng phụ thuộc ngược (component -> instance, style/variable -> node) để biết node nào phải resolve lại.

## 4. Document model

| Container Loro | Kiểu | Nội dung |
|---|---|---|
| `meta` | LoroMap | `schemaVersion`, color profile, thumbnail |
| `tree` | LoroTree, bật fractional index | Page là node gốc. `node.data` (LoroMap) chứa property |
| `styles` | LoroMap | Paint, text, effect, grid style |
| `variables` | LoroMap | Collection, mode, variable, alias |
| `libraryImports` | LoroMap | Bản sao item thư viện đã dùng, theo key và version |

- Mỗi property là một key trong `node.data`, nên xung đột giải quyết theo last-writer-wins từng key, giống mô hình của Figma. Giá trị phức hợp (fills, strokes, effects, vector network, transform, reactions) ghi nguyên khối.
- Nội dung text là `LoroText` có mark cho style run, để hai người gõ cùng text vẫn merge theo ký tự.
- Node type: `PAGE, FRAME, GROUP, SECTION, SLICE, RECTANGLE, ELLIPSE, POLYGON, STAR, LINE, VECTOR, BOOLEAN_OPERATION, TEXT, COMPONENT, COMPONENT_SET, INSTANCE, STICKY`. Arrow là LINE có cap mũi tên. Ảnh và video là paint.
- Tham chiếu trong file dùng TreeID của Loro. Component, style, variable có thêm `key` (UUID) để dùng giữa các file. Ảnh/video lưu theo SHA-256 trên volume.
- Map con được tạo muộn bởi nhiều người cùng lúc (ví dụ `overrides`, `componentProps` của instance, giá trị theo mode của variable) phải tạo bằng `ensureMergeableMap`. Tài liệu Loro cảnh báo tạo container con thường ở cùng một key từ nhiều peer sẽ ghi đè nhau (một bên mất dữ liệu), còn `ensureMergeable*` cho các peer cùng trỏ vào một container.
- Migration `schemaVersion` do server chạy một lần khi mở phòng, trước khi nhận `join` đầu tiên, rồi lưu snapshot mới. Client không tự migrate. Client cũ hơn bị yêu cầu tải lại qua kiểm `appVersion`.
- Instance chỉ lưu `componentRef`, `overrides` (theo đường dẫn id bên trong component), giá trị component property và swap. Lớp con của instance không ghi vào CRDT mà được scene expand. Sửa main component vì vậy lan tới mọi instance mà không sinh op. Nếu sau merge instance trỏ tới component đã xóa, scene vẽ placeholder có cảnh báo và panel cho "Khôi phục" hoặc "Detach".
- Undo theo người: mỗi client một `UndoManager` của Loro. Tài liệu Loro ghi rõ nó chỉ hoàn tác thao tác local, không đụng thao tác remote. Kéo/resize gói bằng `groupStart`/`groupEnd`. `onPush`/`onPop` lưu và khôi phục selection. UndoManager chỉ theo một peer, nên peer ID giữ cố định trong một phiên mở file.

## 5. Renderer

```ts
// packages/renderer/api (phác thảo)
interface Renderer {
  init(target: HTMLCanvasElement | OffscreenCanvas, opts: { colorSpace: 'srgb' | 'display-p3' }): Promise<void>;
  applySceneDiff(diff: SceneDiff): void;            // thêm, sửa, xóa RenderNode theo id
  setViewport(v: Viewport): void;
  setOverlay(items: OverlayItem[]): void;           // selection, handle, guide, ruler, cursor, pin comment
  render(): FrameStats;
  snapshot(req: SnapshotRequest): Promise<Uint8Array>; // PNG/JPG cho export và thumbnail
  dispose(): void;
}
interface GeometryKernel { boolean(paths, op): PathData; strokeToPath(path, stroke): PathData; simplify(path): PathData; }
interface TextShaper { layout(text, width?): TextLayout; glyphOutlines(layout): PathData[]; missingCodepoints(text): number[]; }
```

`RenderNode` là display item trung lập: path, paints, stroke, effects, blend, opacity, clip, mask, text layout, transform, bounds.

Backend CanvasKit (`canvaskit-wasm` 0.42.0, BSD-3-Clause):

- Bản mặc định `bin/canvaskit.wasm`: 7.3 MB, gzip 2.9 MB, brotli 2.3 MB (đo trực tiếp từ tarball npm). Bản này đã có Paragraph (HarfBuzz, ICU) và path ops. Không cần bản `full` (chỉ thêm Skottie).
- API dùng, kiểm trong `types/index.d.ts` của 0.42.0: `MakeWebGLCanvasSurface` (có ColorSpace SRGB/DISPLAY_P3), `PictureRecorder`, `Path.MakeFromOp` và `path.makeCombined` (boolean), `makeStroked` (outline stroke), `makeSimplified`, `makeDashed`, `PathBuilder`, `Shader.MakeLinearGradient/MakeRadialGradient/MakeSweepGradient/MakeFractalNoise/MakeTurbulence`, `ImageFilter.MakeBlur/MakeDropShadow`, `TextBlob.MakeOnPath`, `Paragraph.getGlyphPositionAtCoordinate/getRectsForRange/getLineMetrics/unresolvedCodepoints`, `TextStyle.fontFeatures/fontVariations`, `MakeImageFromCanvasImageSource` (frame video).
- Trong 0.42, `Path` bất biến và xây bằng `PathBuilder`. Tên cũ `op/stroke/simplify` không còn.
- Không có backend PDF/SVG trong bản npm. Export SVG/PDF tự viết từ render tree.
- Hiệu năng: culling bằng spatial index (`rbush` 4.0.1, MIT), cache `SkPicture` theo node, cache tile raster khi pan/zoom rồi vẽ lại sắc nét khi dừng, bỏ chi tiết quá nhỏ theo zoom. Chạy trên main thread trước. Interface cho phép chuyển sang Worker sau.
- Tiền lệ khả thi: OpenPencil (MIT) là editor thiết kế mã nguồn mở dùng đúng CanvasKit + Taffy WASM (https://github.com/open-pencil/open-pencil). Chỉ tham khảo, không chép code.
- Giả định chịu lực chưa có nguồn chứng minh: 60fps với 10.000 node. Phase 01 đo trước khi xây tiếp.

## 6. Giao thức sync

Tự viết, mỏng, trên một WebSocket `wss://<host>/sync`. Loro làm phần đồng bộ (`export({mode: "update", from})` và `import`).

| Chiều | Message | Nội dung |
|---|---|---|
| C→S | `join` | fileId, version vector client đang có, appVersion |
| S→C | `welcome` | role, danh sách người trong phòng. Lệch appVersion thì trả lỗi để client tải lại |
| S→C | `sync` | update từ version vector của client tới hiện tại |
| C→S | `update` | clientSeq + update bytes, gom tối đa 33 ms |
| S→C | `ack` | clientSeq, chỉ gửi sau khi đã ghi Postgres |
| S→C | `update` | update của người khác |
| C↔S | `presence` | bytes của Loro `EphemeralStore`: cursor, selection, viewport, người đang theo dõi |
| S→C | `event` | comment, version mới, quyền thay đổi |

Phòng trên server giữ một LoroDoc trong bộ nhớ:

1. Mở phòng: nạp snapshot mới nhất từ volume, cộng các dòng `doc_updates` sau snapshot.
2. Nhận `update`: người chỉ có quyền xem bị từ chối ngay tại socket, vì CRDT merge chứ không reject (https://loro.dev/docs/concepts/when_not_crdt). Sau đó `doc.import`, ghi bytes vào `doc_updates`, ack, broadcast.
3. Sau 500 update hoặc 60 giây rảnh: ghi snapshot ra volume, xóa các update đã nằm trong snapshot.

Ngân sách độ trễ trong LAN (mục tiêu dưới 150 ms p95): gom 33 ms, server dưới 10 ms, ghi Postgres dưới 20 ms, mạng dưới 5 ms, client áp update và vẽ dưới 33 ms.

Không dùng nguyên `loro-websocket`: `SimpleServer` của gói này được mô tả là để phát triển và thử nghiệm, trong khi ta cần ack sau khi ghi bền, kiểm quyền và kênh event riêng. Nếu giao thức tự viết chậm tiến độ, phương án lùi là `loro-websocket` + `loro-adaptors` (MIT, 0.6.x) cho phần document (https://github.com/loro-dev/protocol).

## 7. Đăng nhập

Đã chốt: email công ty + mật khẩu mail của chính người đó, kiểm bằng SMTP AUTH. App không gửi thư và không lưu mật khẩu.

1. Kiểm domain email có nằm trong `ALLOWED_EMAIL_DOMAINS` không. Sai domain thì từ chối, không kết nối mail server.
2. Kiểm giới hạn đăng nhập sai theo email và theo IP (Map trong bộ nhớ có TTL, mặc định 5 lần sai mỗi email và 20 lần sai mỗi IP trong 15 phút). Restart làm mất bộ đếm, chấp nhận được với một tiến trình.
3. Kết nối `MAIL_SMTP_HOST:MAIL_SMTP_PORT` (587), EHLO, STARTTLS, kiểm chứng chỉ, EHLO lại, `AUTH PLAIN` (hoặc `LOGIN`). Mã 235 là đúng, 535 là sai. Gửi `QUIT` ngay, không bao giờ gửi `MAIL FROM`.
4. Kiểm chứng chỉ:
   - `MAIL_TLS_FINGERPRINT` để trống: xác thực TLS chuẩn (CA, hạn dùng, hostname).
   - `MAIL_TLS_FINGERPRINT` có giá trị: bỏ qua CA và hạn dùng, nhưng vẫn kiểm hostname bằng `tls.checkServerIdentity`, và SHA-256 của chứng chỉ leaf phải khớp. Không khớp thì đóng kết nối trước khi gửi mật khẩu, ghi log lỗi rõ ràng kèm fingerprint mà server đang trình ra, và báo người dùng "Máy chủ mail chưa được xác thực, hãy báo admin" (không báo "sai mật khẩu").
   - Không có chế độ tắt kiểm tra.
   - Bước kiểm này phải tự viết sau handshake, vì Node bỏ qua `checkServerIdentity` khi chuỗi chứng chỉ đã lỗi, ví dụ hết hạn (hàm `onConnectSecure` trong https://github.com/nodejs/node/blob/main/lib/internal/tls/wrap.js). Vì vậy probe SMTP được viết thẳng trên `node:net` + `node:tls` (khoảng 150 dòng), không dùng thư viện gửi mail.
5. Thành công: tạo user nếu chưa có. User có cột `disabled`, admin khóa bằng cách sửa trực tiếp trong DB. Tạo session: token ngẫu nhiên 32 byte trong cookie `HttpOnly`, `Secure`, `SameSite=Lax`. DB chỉ lưu SHA-256 của token. Thời hạn `SESSION_TTL_DAYS` (mặc định 30).
6. Mật khẩu chỉ nằm trong biến cục bộ lúc xác thực: không DB, không log (pino `redact`), không đưa vào message lỗi. Có test chứng minh.

App nhận mật khẩu mail, nên HTTPS là bắt buộc. Fastify tự phục vụ HTTPS bằng file chứng chỉ khai báo trong `.env`, không cần thêm reverse proxy. Server từ chối khởi động nếu thiếu chứng chỉ, trừ khi `NODE_ENV=development`.

## 8. Vận hành

- `infra/docker-compose.yml` có hai service: `app` (một image chứa server và bản build web) và `postgres`. Hai volume: dữ liệu Postgres và thư mục file (snapshot tài liệu, ảnh, font import). Mọi cấu hình nằm trong `.env`.
- File nhị phân lưu trên volume theo hash nội dung. Không dùng MinIO: repo `minio/minio` đã bị archive (GitHub API trả `archived: true`) và bản community đã chuyển sang chế độ bảo trì từ 12/2025 (https://www.infoq.com/news/2025/12/minio-s3-api-alternatives/).
- `infra/backup.sh`: chạy `pg_dump -Fc` trước, rồi `tar` thư mục file, vào một thư mục backup, giữ N bản gần nhất. Chạy bằng cron của máy chủ. Có hướng dẫn restore trong `infra/README.md`. Tính nhất quán: ảnh/video theo hash không bao giờ bị sửa. Snapshot tài liệu cũ chỉ bị xóa 24 giờ sau khi có snapshot mới, nên khi `tar` chạy ngay sau `pg_dump`, mọi snapshot mà bản dump trỏ tới vẫn còn trên đĩa.
- Dev dùng cùng file compose, chỉ chạy service `postgres` (`docker compose -f infra/docker-compose.yml up postgres`). Không có file compose thứ hai.
- Nâng cấp: build image mới, `docker compose up -d`, migration chạy khi app khởi động. Trước khi nâng cấp luôn chạy `backup.sh`. Rollback: quay về tag image cũ, restore backup nếu migration không tương thích ngược.
- Kho PSD (P16, P17): file gốc trong `DATA_DIR/blobs/<sha256>`, PNG layer, preview và thumbnail trong `DATA_DIR/derived/`. `backup.sh` bỏ qua `derived/` vì tạo lại được từ file gốc. Đây là chỗ duy nhất server chạy CanvasKit: tiến trình Node con (`child_process.fork`), mỗi lần một file, render layer có mask và effect khi upload. Export của file thiết kế vẫn chạy trong trình duyệt.
- Font tự host: bộ mặc định đóng gói trong image (Inter, Be Vietnam Pro, Noto Sans, Noto Color Emoji, đều OFL), cộng font do admin chép vào thư mục `fonts` trên volume.

## 9. Lựa chọn kỹ thuật

| Mục | Chốt | Lý do | Thất bại khi | Nguồn |
|---|---|---|---|---|
| Multiplayer | Loro 1.21.2 (MIT) + server tự viết | Có sẵn undo chỉ cho peer local, movable tree tự chặn chu trình khi hai người move đồng thời, fractional index cho thứ tự layer, `forkAt` cho xem version và tạo branch, `revertTo` (sinh op nghịch đảo) cho khôi phục version, `EphemeralStore` cho presence. LWW tự viết phải tự làm cả bốn thứ, khó nhất là undo khi người khác đang sửa | Tài liệu 10.000 node: nạp quá 1 s, một commit quá 4 ms, hoặc bộ nhớ client quá 300 MB. Hoặc fuzz test hội tụ thất bại. Khi đó chuyển sang LWW theo property do server làm trọng tài (mô hình Figma) sau cùng interface DocumentStore | https://loro.dev/docs/advanced/undo, https://loro.dev/blog/movable-tree (move 10.000 lần trên 1.000 node: 28 ms), https://loro.dev/docs/tutorial/time_travel, https://loro.dev/docs/api/js (LoroDoc.revertTo, forkAt), https://www.figma.com/blog/how-figmas-multiplayer-technology-works/ |
| Auto layout | Taffy 0.17.0 (MIT) qua crate `layout` tự viết | Có Flexbox, CSS Grid, wrap, gap, min/max, `position: absolute` (ứng với "ignore auto layout"), justify between/around/evenly (ứng với gap Auto), hàm đo text. Yoga: bản mới nhất 3.2.1 (12/2024), chuỗi PR CSS Grid vẫn mở, nên không có grid. Crate tự viết vì cần layout cả cây trong một lần gọi để tránh hàng nghìn lần gọi qua biên JS/WASM. Binding có sẵn (`taffy-layout`, `@open-pencil/taffy`) do nhóm nhỏ duy trì | Hành vi hug/fill/baseline lệch mà không bù được bằng lớp ánh xạ: viết riêng phần lệch bằng TS, giữ Taffy cho grid | https://github.com/DioxusLabs/taffy, https://help.figma.com/hc/en-us/articles/360040451373, https://github.com/react/yoga/releases |
| Render và text | CanvasKit 0.42.0 sau interface Renderer | Có Skia, Paragraph, path ops, gradient, blur, color space | Không đạt 60fps với 10.000 node sau khi có culling và cache: chuyển renderer sang Worker, rồi xét backend khác sau cùng interface | README và types của `canvaskit-wasm` 0.42.0 |
| Boolean, outline, flatten, offset | Path ops của Skia qua CanvasKit | Giữ đường cong bezier, có sẵn trong bundle. Clipper2 làm việc trên path dạng mảng đỉnh (line/polygon clipping và offsetting), nên đường cong phải làm phẳng trước, và repo `AngusJohnson/Clipper2` đã bị archive. Offset = `makeStroked` + boolean | Path ops sai ở ca suy biến không sửa được bằng tiền xử lý: dùng `clipper2-wasm` (BSL-1.0) trên polygon cho riêng ca đó | types 0.42.0, https://angusj.com/clipper2/Docs/Overview.htm, GitHub API |
| Export SVG/PDF | Writer tự viết từ render tree. PDF qua PDFKit 0.21.0 (MIT) | PDFKit có bản ES module cho trình duyệt, nhúng font từ bytes qua `registerFont`, có path, bezier, fill rule, dash, cap/join, opacity, gradient linear/radial, clip, transform | Blend mode, blur, gradient angular/diamond, noise trong PDF: raster hóa phần đó ở DPI export, có cảnh báo | https://pdfkit.org/docs/getting_started.html, https://pdfkit.org/docs/vector.html |
| Import PDF | `pdfjs-dist` 6.5.438 (Apache-2.0), đọc operator list | Giấy phép dễ dùng | Trang có tính năng không hỗ trợ: raster hóa trang | https://www.npmjs.com/package/pdfjs-dist |
| Monorepo | pnpm 12.30.1 + Turborepo 2.11.17 (MIT) | Cache build, chạy task theo đồ thị phụ thuộc | Turborepo không cache ổn định bước wasm-pack: dùng script pnpm cho crate | https://pnpm.io/workspaces, https://turborepo.com/docs |
| Backend | Node 22 LTS, Fastify 5.12.10, `@fastify/websocket` 11.3.8, Drizzle ORM 0.45.4 + drizzle-kit 0.31.11, pino 10.4.0, zod 4.6.7 | Cùng ngôn ngữ với client nên dùng chung `packages/document`. Loro có bản WASM chạy trên Node | Một tiến trình không gánh nổi số phòng: tách phòng theo fileId sang nhiều tiến trình | https://fastify.dev/docs/latest/, https://github.com/fastify/fastify-websocket, https://orm.drizzle.team/docs/overview |
| Frontend | React 19.3.1, Vite 8.4.5, zustand 5.1.1, react-router 8.5.5 | Phổ biến, đúng hướng C | — | https://react.dev, https://vite.dev, https://www.npmjs.com/package/zustand |
| Test | Vitest 5.1.2, fast-check 5.0.1, Playwright 1.66.1 (Chromium, Firefox, WebKit), pixelmatch 8.0.0, resvg-js 2.6.2 (MPL-2.0, chỉ dùng trong test) | Playwright phủ bốn trình duyệt mục tiêu (Edge dùng Chromium) | — | https://playwright.dev/docs/browsers, https://fast-check.dev |
| Đọc PSD | ag-psd 34.2.8 (MIT), trong tiến trình Node con; mã hóa PNG/WebP bằng `sharp` 0.35.6 (Apache-2.0) | Đọc được 48/48 file thật của team, có mask, effect, blend, smart object, chế độ `useRawData` và `totalMemoryLimit` cho file tải lên, chạy trên Node không cần node-canvas. Ghép bằng CanvasKit trên Node lệch ≤ 0,23% so với ảnh ghép Photoshop | Team dùng PSB có section > 4 GB, hoặc file Lab/Duotone/Multichannel: dùng `psd` v4 (MIT) cho riêng phần đó | `reports/researcher-261224-1012-psd-import.md`, https://github.com/Agamnentzar/ag-psd |
| Lưu file | Volume Docker | Một server on-prem, backup bằng `tar` | Dung lượng vượt một ổ: chuyển thư mục sang ổ lớn hơn hoặc NAS | mục 8 |
