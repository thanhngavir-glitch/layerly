---
title: "Phase 16: Kho PSD tối thiểu"
status: todo
effort: 7pw
depends_on: [phase-02, phase-03]
---

# Phase 16: Kho PSD tối thiểu

## Context

Người dùng chốt ngày 2026-12-24: làm kho PSD tối thiểu trước, ưu tiên ngay sau Mốc 1. Thiết kế vẫn làm bằng Photoshop. App lưu PSD, cho xem trước, tải bản gốc, xuất PNG từng layer hoặc group mà không cần Photoshop.

Phase chạy ngay sau P03 vì chỉ cần những thứ Mốc 1 đã có:

- P02: server, đăng nhập, volume, `roleFor`.
- P03: khung app và danh sách file tối thiểu.
- Renderer CanvasKit của P01.

Hai phần nhỏ được tách ra và làm luôn ở đây:

- **Folder:** bảng `projects` tối thiểu (tên). P13 sau này mở rộng chính bảng này (team, quyền), không tạo khái niệm thứ hai.
- **Endpoint blob:** upload dạng stream và `GET` theo SHA-256. P08 dùng lại.

Nghiên cứu và số liệu: `reports/researcher-261224-1012-psd-import.md`.

- Chạy thử trên thư mục file PSD thật của team. Đường dẫn do phiên điều phối giữ. Trong plan, file được gọi bằng mã F01–F48.
- 48/48 file đọc được, đều là RGB 8-bit, đều có ảnh ghép Photoshop và thumbnail nhúng.
- Canvas lớn nhất 1332×2012. File lớn nhất 149 MB.

Ngoài phạm vi (để sau, không nằm trong các phase của plan này):

- Tag, tìm theo tên layer, lịch sử phiên bản.
- Kéo PSD vào file thiết kế.
- Xuất ngược ra PSD.

## Requirements

- [x] Tải lên một hoặc nhiều PSD/PSB vào một folder. Trùng tên trong cùng folder thì hỏi "Thay thế" hoặc "Giữ cả hai". Không giữ lịch sử.
- [x] Folder: tạo, đổi tên, xóa. Danh sách PSD theo folder, xem dạng lưới (thumbnail) hoặc danh sách.
- [x] Thumbnail và ảnh xem trước lấy từ ảnh ghép Photoshop lưu kèm file.
- [x] Trang chi tiết: ảnh xem trước, kích thước, cây layer chỉ đọc, trạng thái xử lý (`queued/processing/ready/failed` kèm lý do).
- [x] Tải bản gốc, byte giống hệt file đã tải lên.
- [x] Xuất PNG @1x của một layer (tải thẳng PNG đã render) hoặc một group (server ghép theo manifest, có cache).
- [x] Xóa PSD: xóa mềm. Blob chỉ bị xóa hẳn khi không còn bản ghi nào tham chiếu. Trash có giao diện ở P13.
- [x] Quyền qua `roleFor`: người xem được xem, tải về, xuất. Người sửa được tải lên, thay thế, xóa.

## Files / modules sở hữu

- `apps/server/src/modules/psd-library/**`: route, bảng `psd_assets` và `psd_layers`, hàng đợi, entry tiến trình con.
- `apps/server/src/modules/blobs/**`: upload stream, chống trùng theo hash, `GET`. P08 dùng lại.
- `apps/server/src/modules/projects/**`: bảng `projects` tối thiểu. P13 mở rộng.
- `packages/engine/io/psd/**`: đọc bằng ag-psd, kiểu manifest, kiểm giới hạn, không phụ thuộc DOM.
- `packages/renderer/canvaskit/psd/**`: render layer có mask và effect, ghép group, chạy trên Node và trình duyệt.
- `apps/web/src/features/psd-library/**`.
- `infra/backup.sh`: chỉ sửa để bỏ qua thư mục `derived/`.

## Implementation steps

1. **Blob:** stream thẳng xuống `DATA_DIR/blobs/<sha256>`, vừa ghi vừa tính hash, trùng thì không lưu lại. Giới hạn kích thước qua `.env` (mặc định 1 GB).
2. **Hàng đợi:**
   - Cột `psd_assets.status`. Server xử lý mỗi lần một file trong tiến trình con (`child_process.fork`).
   - Không dùng worker thread, vì giới hạn bộ nhớ của worker không áp lên `ArrayBuffer` (https://nodejs.org/docs/latest-v22.x/api/worker_threads.html).
   - Server khởi động lại thì file đang `processing` quay về `queued`.
3. **Đọc an toàn:**
   - ag-psd 34.2.8 (MIT): `readPsd(buf, { useRawData: true, useRawThumbnail: true })` và `totalMemoryLimit`.
   - Kiểm kích thước khai báo của tài liệu và từng layer trước khi giải mã. Vượt ngân sách thì đánh dấu `failed` kèm lý do.
   - Khai báo `mem_limit` cho service `app` trong compose. Tiến trình con chạy trong ngân sách 2 GB.
4. **Thumbnail và preview:**
   - Lấy từ ảnh ghép thật khi cờ `imageResources.versionInfo.hasRealMergedData` là `true`.
   - Cờ `false`: thumbnail lấy từ thumbnail nhúng, preview ghép từ PNG layer, gắn nhãn "gần đúng".
   - Mã hóa WebP 512 px và tối đa 2048 px bằng `sharp` 0.35.6 (Apache-2.0).
5. **Render layer:**
   - Với mỗi layer (cả layer ẩn): giải mã, áp layer mask, vẽ effect bằng CanvasKit trong tiến trình con. Effect gồm stroke (dilate hình bát giác), outer glow, drop shadow, color overlay, gradient overlay.
   - Cắt theo vùng có pixel, gồm cả phần effect lan ra ngoài. Lưu PNG theo hash vào `DATA_DIR/derived/`.
   - Text, shape và smart object dùng pixel Photoshop đã lưu sẵn.
6. **Manifest JSON:** cây, tên, loại, khung, blend, opacity, ẩn/hiện, clipping, group mask, hash PNG, danh sách effect chưa vẽ được. Trang chi tiết hiện cảnh báo "Layer X có hiệu ứng chưa hỗ trợ".
7. **Xuất group:** ghép các PNG con theo manifest, dùng cùng mã ghép với P17, cache theo hash.
8. **Backup:** `backup.sh` bỏ qua `derived/`, vì PNG, preview và thumbnail tạo lại được từ file gốc. Thêm lệnh CLI tạo lại toàn bộ `derived/` sau khi restore.

## Verification

- **Bộ test:** 8 file đại diện F01, F03, F23, F33, F36, F42, F43, F48, lấy từ thư mục file PSD thật của team. Không đưa file này vào repo: test đọc thư mục qua biến môi trường và tự bỏ qua nếu thiếu.
- **Xử lý song song với sync:** tải cả 8 file cùng lúc. Cả 8 chuyển sang "Sẵn sàng". Script 5 client của P02 vẫn đạt độ trễ sync p95 < 150 ms trong lúc xử lý.
- **RAM:** RAM đỉnh của tiến trình con không quá 1 GB. Báo cáo đo được khoảng 0,5–0,6 GB, một lần F48 lên 0,8 GB.
- **Tải về:** SHA-256 của file tải về bằng file gốc.
- **Độ khớp:** ghép lại toàn màn hình từ các PNG đã render của 8 file. Tỷ lệ điểm ảnh lệch trên 10% (25/255) so với ảnh ghép Photoshop phải ≤ 0,5%. Spike đo được 0–0,23%.
- **Dung lượng:** PNG layer của F23, F42, F48 nằm trong khoảng 26–54% dung lượng PSD, đúng như đo trong báo cáo. Ghi số thật vào `docs/benchmarks.md`.
- **File độc hoặc hỏng:** file có header khai 300000×300000 và file cắt cụt đều bị đánh dấu "Lỗi" kèm lý do. Tiến trình chính không chết, file kế tiếp trong hàng đợi vẫn xử lý.
- **Quyền:** chưa đăng nhập thì nhận 401. Không có quyền thì 403. Với `roleFor` trả `viewer` (stub trong test cho tới P13), người dùng tải về và xuất được, nhưng tải lên và xóa thì bị 403.
- **Duyệt ảnh xuất:**
  - Artist cung cấp 10–20 ảnh xuất chuẩn bằng "Export As" của Photoshop, cho các layer của F36 hoặc F42 có text stroke, glow, shadow, mask.
  - So từng ảnh, ghi tỷ lệ lệch.
  - Artist duyệt bằng mắt và chấp nhận.

## Acceptance criteria

- Team tải PSD lên theo folder, xem trước, tải bản gốc và xuất PNG layer/group mà không cần Photoshop (AC9).
- Bộ 8 file đạt ngưỡng khớp ở trên. Artist chấp nhận ảnh xuất mẫu.

## Risks

| Rủi ro | Khả năng × tác động | Giảm thiểu |
|---|---|---|
| Stroke của chữ nhỏ (1–2 px) dày hơn Photoshop, nguyên nhân chưa rõ. Trong vùng chữ có stroke của F36, F42, F43, 12–27% điểm ảnh lệch dù cả màn hình chỉ lệch ≤ 0,23% | Chắc chắn × Thấp–Trung bình | Artist duyệt bằng ảnh chuẩn. Nếu không đạt thì thử stroke theo distance field (0,5–1 người-tuần, chưa chắc thành công). Cách lùi cuối: artist xuất riêng các chữ có viền bằng Photoshop |
| Clipping, adjustment layer, inner shadow, group mask chưa được test trên file thật (không hiển thị trong 8 file thử) | Thấp × Trung bình | Manifest ghi effect chưa vẽ được, trang chi tiết cảnh báo. Có file thật chứa các thành phần này thì thêm vào bộ test |
| Chưa có ảnh chuẩn để so ảnh xuất từng layer | Chắc chắn × Trung bình | Cần 10–20 ảnh xuất chuẩn từ Photoshop do artist cung cấp trước khi nghiệm thu phase |
| Blend mode riêng của effect (glow `screen`, shadow `multiply`) không trộn với nền vì effect được vẽ trong layer cô lập | Trung bình × Thấp | 8 file thử chủ yếu dùng `normal`. Nếu thấy lệch thì vẽ effect thẳng lên nền |
| File độc hoặc khổng lồ làm hết RAM | Thấp × Cao | Tiến trình con, hàng đợi 1 file, kiểm kích thước khai báo, `totalMemoryLimit`, giới hạn upload, `mem_limit` của container |
| Dung lượng volume tăng (48 file hiện tại khoảng 1,48 GB PSD, cộng PNG khoảng 2,4 GB) | Trung bình × Trung bình | Chống trùng theo hash. `derived/` không nằm trong backup |
| ag-psd từ chối PSB có section > 4 GB, hoặc file Lab/Duotone/Multichannel | Thấp × Thấp | Đánh dấu "Lỗi" kèm lý do. Phương án lùi là thư viện `psd` v4 (MIT) |

## Rollback

Bảng mới và thư mục `derived/` chỉ thêm. Revert commit. File gốc trong `blobs/` vẫn còn và nằm trong backup. Khi nâng lại bản mới, lệnh tạo lại `derived/` dựng lại PNG.
