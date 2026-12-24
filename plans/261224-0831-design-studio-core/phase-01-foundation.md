---
title: "Phase 01: Nền móng: repo, document model, renderer"
status: todo
effort: 8pw
depends_on: []
---

# Phase 01: Nền móng: repo, document model, renderer

## Context

Repo trống. Phase này dựng ba thứ mà mọi phase sau dựa vào: khung repo, `packages/document` trên Loro, và `packages/renderer` với backend CanvasKit. Phase cũng đo hai giả định chịu lực (Loro và CanvasKit với 10.000 node) trước khi xây tiếp. Kiến trúc: `architecture.md` mục 2, 4, 5, 9.

## Requirements

- [x] pnpm + Turborepo, TypeScript strict, ESLint (gồm quy tắc phụ thuộc ở `architecture.md` mục 2), Vitest, Playwright (Chromium, Firefox, WebKit), Rust + `wasm-pack` cho `crates/layout` (chỉ khung).
- [x] CI chạy lint, typecheck, unit test, build, Playwright smoke.
- [x] `infra/docker-compose.yml` bản đầu chỉ có service `postgres` (P02 thêm service `app` vào cùng file).
- [x] `packages/document`: schema đầy đủ node type và property cho toàn plan (dựa trên `feature-coverage.md`), giá trị mặc định, validator zod, `schemaVersion` và hàm migration.
- [x] `DocumentStore` trên Loro: `transact(origin, fn)`, đọc node/property, tạo/xóa/move node, sự kiện thay đổi theo (node, key), `exportUpdates(from)`, `importRemote(bytes)`, snapshot, UndoManager có group và lưu selection.
- [x] `packages/renderer/api`: interface `Renderer`, `GeometryKernel`, `TextShaper`, kiểu render tree, overlay.
- [x] `packages/renderer/canvaskit`: vẽ path, fill solid, stroke cơ bản, transform, clip; camera pan/zoom; culling bằng `rbush`; cache `SkPicture` theo node; color space sRGB và Display P3.
- [x] `packages/engine/scene` bản đầu: cây node -> transform tuyệt đối -> render tree, invalidation theo node bẩn.
- [x] Hai benchmark có ngưỡng (xem Verification).

## Files / modules sở hữu

- Gốc repo: `package.json`, `pnpm-workspace.yaml`, `turbo.json`, `tsconfig.base.json`, cấu hình ESLint/Prettier, `Cargo.toml`, `rust-toolchain.toml`, cấu hình CI, `README.md`.
- `packages/document/**`, `packages/renderer/**`, `packages/engine/scene/**`, `packages/engine/geometry/**` (ma trận, rect, path model).
- `crates/layout/` (khung), `infra/docker-compose.yml` (bản đầu), `docs/benchmarks.md`.
- `apps/web/src/dev/bench/` (trang benchmark).

## Implementation steps

1. Khung repo và CI. `tsconfig` bật `resolvePackageJsonExports` (README của `canvaskit-wasm` yêu cầu khi dùng TypeScript).
2. Viết schema: node type theo `architecture.md` mục 4, property theo bảng phủ tính năng. Property mới sau này thêm qua migration và tăng `schemaVersion`.
3. `DocumentStore` bọc `LoroDoc`: `tree` bật `enableFractionalIndex`, property là key trong `node.data`, text là `LoroText`. Mọi thay đổi đi qua `transact` để gắn origin và commit một lần.
4. Undo: `UndoManager` với `groupStart`/`groupEnd` cho thao tác kéo, `onPush`/`onPop` lưu selection.
5. Renderer CanvasKit: nạp `canvaskit.wasm` từ chính app (không CDN), surface WebGL2, vẽ render tree, overlay, culling, cache picture, cache tile khi pan/zoom.
6. Scene bản đầu và trang benchmark sinh 10.000 node ngẫu nhiên (rect, ellipse, path, nhiều frame lồng nhau).
7. Đo và ghi kết quả vào `docs/benchmarks.md`.

## Verification

- Unit: mọi property có giá trị mặc định hợp lệ; migration từ `schemaVersion` cũ lên mới không mất dữ liệu.
- Hội tụ (fast-check): 3–5 bản `DocumentStore` áp chuỗi thao tác ngẫu nhiên (tạo, sửa, move, reparent, xóa), trao đổi update theo thứ tự ngẫu nhiên, mọi bản cho cùng JSON. Không có chu trình trong cây.
- Undo theo người: A và B sửa xen kẽ, A undo thì chỉ thay đổi của A biến mất, của B còn nguyên. Kéo một node 60 frame rồi undo một lần là về vị trí cũ.
- Benchmark Loro (cổng 1), tài liệu 10.000 node, lịch sử 50.000 thao tác: nạp snapshot dưới 1 s, một commit thay một property dưới 4 ms, bộ nhớ dưới 300 MB.
- Benchmark render (cổng 2), 10.000 node trên máy tham chiếu (loại laptop team dùng nhiều nhất; cấu hình cụ thể ghi vào `docs/benchmarks.md` khi chạy đo): pan/zoom p95 thời gian frame ≤ 16,7 ms trên Chrome, Safari, Firefox. Cách đo: khoảng rAF bị khóa theo tần số màn hình và WebKit làm tròn bộ đếm giờ tới 1 ms, nên cổng được tính theo (a) tỷ lệ frame rớt, tức khoảng rAF > 1,5 × chu kỳ màn hình đo từ trung vị, không quá 5% so với mục tiêu 60 Hz, và (b) CPU `render()` p95 ≤ 8 ms. Chromium phải chạy với GPU thật, không dùng SwiftShader.
- Golden image: render tree mẫu ra PNG, so với ảnh chuẩn bằng pixelmatch.

## Acceptance criteria

- Hai cổng đo đạt ngưỡng (AC4). Không đạt thì dừng, áp phương án lùi ở `architecture.md` mục 9 trước khi sang phase khác.
- Trang benchmark chạy được trên bốn trình duyệt mục tiêu (AC7).

## Risks

| Rủi ro | Khả năng × tác động | Giảm thiểu |
|---|---|---|
| CanvasKit không đạt 60fps với 10.000 node | Trung bình × Cao | Đo ngay trong phase này. Lùi: renderer trong Worker với OffscreenCanvas, giảm chi tiết theo zoom |
| Loro chậm hoặc tốn bộ nhớ ở 10.000 node | Thấp × Cao | Đo ngay. Lùi: LWW theo property do server làm trọng tài, sau cùng interface `DocumentStore` |
| Schema thiếu property, phải migration nhiều | Trung bình × Thấp | Viết schema từ bảng phủ tính năng. Migration có test |

## Rollback

Chưa có người dùng và dữ liệu. Revert commit. Nếu một cổng đo thất bại, chỉ thay bản cài đặt sau interface (`DocumentStore` hoặc `Renderer`), không đụng phần khác.
