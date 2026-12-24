# Kiểm tra Phase 01 (nền móng)

Ngày: 2026-12-24. Phần code do GPT-6.3-Astra viết. Phiên điều phối chạy lại toàn bộ kiểm tra và đọc mã nguồn.

## Kết luận

**Chưa đạt.** Các cổng chất lượng cơ bản đều qua: install, lint, typecheck, 11 test, build và build WASM, mình đã tự chạy lại. Nhưng phần lớn requirement của Phase 01 mới ở mức khung. Hai cổng benchmark cũng không đo đúng điều plan yêu cầu, nên chưa thể coi giả định 60fps với 10.000 node là đã kiểm chứng. Astra báo "DONE_WITH_CONCERNS", điều này phóng đại tiến độ thực tế. Toàn bộ mã nguồn lõi chỉ khoảng 400 dòng.

## Đã kiểm và đạt

- `pnpm install --frozen-lockfile`, `lint`, `typecheck`, `test` (11 test), `build`, `build:wasm` đều qua khi chạy lại với `--force`.
- Khung repo: pnpm workspace, Turborepo, TS strict, ESLint, Prettier, `.gitignore` đúng (gồm `target/`, `test-results/`, `.claude/agent-memory/`).
- File CI có đủ các bước. `infra/docker-compose.yml` chỉ có service postgres.
- Phiên bản thư viện được pin đúng theo `architecture.md`.
- `crates/layout` build sang WASM được.

## Lỗi chặn

1. **Scene và renderer không ăn khớp.** Renderer chỉ vẽ node có `path`, nhưng scene không sinh `path` cho RECTANGLE, ELLIPSE, FRAME… Kết quả là tài liệu thật đi qua scene sẽ không vẽ ra gì. Benchmark né lỗi này vì tự tạo `RenderNode` có sẵn path, bỏ qua scene.
2. **Benchmark render không đo đúng.**
   - Viewport chỉ cao 400px trên lưới 40px. Phần lớn node bị cull, mỗi frame chỉ vẽ vài trăm node chứ không phải 10.000.
   - Chỉ đo thời gian CPU quanh `render()`. Không dùng `requestAnimationFrame`, không chờ GPU hoàn tất, nên đây không phải thời gian frame thật.
   - Số 1,00 ms trên Firefox và WebKit chính là độ phân giải của bộ đếm giờ, tức là không có thông tin.
   - Không có ca zoom-out để thấy toàn bộ 10.000 node.
3. **Benchmark Loro không đúng kịch bản plan.** Kịch bản đúng là tài liệu 10.000 node có lịch sử 50.000 thao tác, rồi đo thời gian nạp. Bản hiện tại nạp snapshot không có lịch sử, sau đó mới chạy 50.000 commit, và commit nào cũng sửa cùng một property của node gốc.
4. **Sự kiện thay đổi theo (node, key) không hoạt động.** Callback `doc.subscribe` đọc `event.path` ở cấp batch. Loro trả về batch có mảng `events`, mỗi phần tử mới có `path`, nên `nodeId` gần như luôn là `'*'`. Scene vì vậy luôn phải dựng lại toàn bộ.
5. **Scene không có invalidation theo node bẩn.** Mỗi lần `rebuild` đều gọi `toJSON()` và chạy zod parse cho mọi node. Ngoài ra có một đoạn điều kiện chết: `if(e.nodeId !== '*') if (e.nodeId === '*')`.
6. **`ensureMergeableMap` vẫn dùng `setContainer`.** Đây chính là cách tạo container mà `architecture.md` mục 4 cảnh báo là sẽ ghi đè khi nhiều peer cùng tạo. Test hiện có chỉ kiểm một peer, không kiểm hai peer tạo đồng thời.
7. **Text là string, không phải `LoroText`.** Điều này trái với `architecture.md` mục 4, và hai người gõ cùng một text sẽ không merge được theo ký tự.
8. **Schema chưa đủ cho toàn plan.**
   - Thiếu container `styles`, `variables`, `libraryImports`.
   - Thiếu vector network, reactions có kiểu, layout grid, thuộc tính grid của auto layout, sticky.
   - `componentProperties`, `reactions`, `annotations` đang là `unknown`.
9. **Lưu selection khi undo bị sai.** `selectionForUndo` lấy key từ `oplogVersion` thay vì peer hiện tại.
10. **`exportUpdates(from)` nhận vào snapshot bytes thay vì version vector.** Thiết kế này sai với giao thức sync ở mục 6, vốn trao đổi version vector.
11. **Renderer thiếu nhiều phần requirement:**
    - Stroke dùng lại màu fill.
    - Không có clip, không vẽ overlay, không có cache tile khi pan/zoom.
    - Display P3 chưa có test.
    - `rbush` bị dựng lại toàn bộ sau mỗi diff.
12. **Test quá yếu so với verification của phase.**
    - Golden test chỉ vẽ một hình 2×1 pixel trực tiếp bằng CanvasKit, không đi qua renderer.
    - Fuzz hội tụ chỉ chạy 5 lần. Kịch bản reparent chỉ di chuyển một node giữa hai frame, nên không thể phát sinh chu trình. Kiểm tra "không chu trình" chỉ là `parentId !== id`.
    - Chưa có test migration từ version cũ có dữ liệu.
13. **Checklist trong phase-01 vẫn còn `[ ]`.** Điều này đúng với thực tế là các requirement chưa xong.

## Chấp nhận được, có ghi chú

- `pnpmfile.cjs` vá phần `exports` của `loro-crdt` 1.21.2. Chấp nhận tạm thời. Cần ghi lý do trong README và theo dõi bản sửa từ upstream.
- `rust-toolchain.toml` dùng `stable` vì Taffy 0.17 yêu cầu edition 2024. Nên pin một phiên bản cụ thể (ví dụ 1.85 trở lên) để build lặp lại được.
- Vite cảnh báo externalize `fs`/`path` từ bản UMD của CanvasKit: chấp nhận được.

## Việc tiếp theo

Gửi lại cho Astra danh sách sửa ở mục "Lỗi chặn". Chưa commit cho tới khi các lỗi chặn đã được sửa và benchmark đo đúng kịch bản.

## Kiểm tra lại lần 3 (11:24, 2026-12-24)

**Đạt.** Phiên điều phối chạy lại `lint`, `typecheck`, `test` (21 test) và `build`, tất cả đều qua.

- **Lỗi chặn của lần 1:** đã sửa. Mỗi lỗi đã được kiểm bằng cách đọc code và test tương ứng.
- **Cổng Loro:** `DocumentStore.fromSnapshot` nạp được trong 26–36 ms. `LoroDoc.fromSnapshot` nạp lười, nên phiên điều phối đo thêm lần đọc toàn bộ đầu tiên (`toJSON`): 640–710 ms. Tổng thời gian để tài liệu dùng được khoảng 0,7 giây, dưới ngưỡng 1 giây. Phần tốn nhất là zod parse cho 10.000 node. Trên máy chậm hơn máy dev (M5), mức dư so với ngưỡng không lớn, cần đo lại trên máy tham chiếu.
- **Cổng render:** đo theo tiêu chí mới. Tỷ lệ rớt frame tối đa 3,34% (Firefox, ca zoom-out), CPU p95 tối đa 5 ms. Chromium chạy GPU thật (ANGLE Metal, Apple M5). Phiên điều phối đã tự mở trang benchmark và xác nhận chuỗi GPU.
- **Còn lại, không chặn:**
  - Bundle web hơn 500 KB.
  - Cảnh báo externalize `fs`/`path` từ CanvasKit.
  - Số đo mới chỉ trên máy dev.
