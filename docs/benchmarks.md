# Benchmark nền móng

Các số liệu dưới đây là số đo sơ bộ trên máy dev hiện tại, chưa phải máy tham chiếu của team. Render dùng Playwright headless với Chromium bật `--use-angle=metal --enable-gpu --ignore-gpu-blocklist`. Chuỗi WebGL renderer được đọc từ `WEBGL_debug_renderer_info`.

## Cấu hình máy đo

- Model: `Mac17,2`
- CPU: Apple M5, 10 cores
- RAM: 17,179,869,184 bytes (16 GiB)
- macOS: 26.5 (25F71), Darwin 25.5.0
- GPU: Apple M5, Metal 4
- Node: 22.22.2 arm64

Thông tin được lấy bằng `sysctl -n hw.model hw.ncpu hw.memsize` và `system_profiler SPSoftwareDataType SPDisplaysDataType`.

## Cổng 1 Loro

Lệnh chạy là `pnpm bench:loro`. Script tạo 10.001 node gồm page, frame và node con, sau đó áp 50.000 thao tác ngẫu nhiên trên nhiều node và property. Lịch sử được đưa vào snapshot trước khi đo. Mỗi lần nạp giải phóng document trước khi chạy mẫu tiếp theo. Có thêm hai đường đo thô của Loro để tách chi phí wrapper.

| Chỉ số | Số đo | Ngưỡng | Kết quả |
|---|---:|---:|---|
| Kích thước snapshot có lịch sử | 6.479.627 bytes | — | — |
| `LoroDoc.fromSnapshot` p95 | 21,65 ms | — | — |
| `LoroDoc.import` vào doc rỗng p95 | 16,42 ms | — | — |
| `DocumentStore.fromSnapshot` p95 | 52,20 ms | < 1.000 ms | Đạt |
| Commit sửa một property | 0,888 ms | < 4 ms | Đạt |
| Bộ nhớ Loro | 8.854.105 bytes (8,44 MiB) | < 300 MB | Đạt |

Lần chạy này đo trên máy dev và cổng Loro **đạt**. Các mẫu `DocumentStore.fromSnapshot` là 42,27 ms, 52,20 ms, 40,57 ms, 39,19 ms và 40,25 ms. Đường cũ `new DocumentStore().importRemote(snapshot)` lần lượt mất 2.304,28 ms, 5.511,00 ms và 4.723,48 ms. Điều này xác nhận phần chậm nằm ở wrapper khởi tạo và xử lý sự kiện/undo khi import, còn Loro thô vẫn ở mức mili giây. Các document trung gian đều gọi `dispose()`.

## Cổng 2 Render

Lệnh chạy là `pnpm bench:render`. Trang benchmark tạo 10.000 node qua `DocumentStore → SceneGraph → CanvasKitRenderer`. Mỗi trình duyệt chạy hai ca, mỗi ca 300 callback `requestAnimationFrame`. Chu kỳ màn hình là trung vị khoảng rAF. Frame drop là khoảng rAF lớn hơn `1,5 × chu kỳ`, tối đa 5%. `cpuP95` là p95 thời gian CPU của `render()`, ngưỡng 8 ms. `drawnNodes` là số node renderer nhận được sau culling. Mục tiêu 60 Hz được ghi là `16,67 ms` để quy chiếu, không dùng khoảng rAF thô làm cổng.

### Zoom-out, toàn bộ 10.000 node

| Engine | WebGL renderer | Chu kỳ trung vị | Ngưỡng drop | Drop rate | CPU p95 | Node p50/p95 | Kết quả |
|---|---|---:|---:|---:|---:|---:|---|
| Chromium | ANGLE Metal, Apple M5 | 16,70 ms | 25,05 ms | 0,33% | 3,5 ms | 10.001 / 10.001 | Đạt |
| Firefox | ANGLE Metal, Apple M1 | 8,34 ms | 12,51 ms | 3,34% | 5 ms | 10.001 / 10.001 | Đạt |
| WebKit | Apple GPU | 17 ms | 25,5 ms | 1,00% | 4 ms | 10.001 / 10.001 | Đạt |

### Pan/zoom thường

| Engine | WebGL renderer | Chu kỳ trung vị | Ngưỡng drop | Drop rate | CPU p95 | Node p50/p95 | Kết quả |
|---|---|---:|---:|---:|---:|---:|---|
| Chromium | ANGLE Metal, Apple M5 | 16,70 ms | 25,05 ms | 0% | 1,1 ms | 1.290 / 1.539 | Đạt |
| Firefox | ANGLE Metal, Apple M1 | 8,34 ms | 12,51 ms | 0% | 2 ms | 1.290 / 1.539 | Đạt |
| WebKit | Apple GPU | 17 ms | 25,5 ms | 0% | 1 ms | 1.290 / 1.539 | Đạt |

Cả ba Playwright project đều chạy smoke thành công. Chromium đã dùng GPU thật qua ANGLE Metal, không dùng SwiftShader. Hai cổng đều đạt tiêu chí phase mới trong lần đo này. Kết quả vẫn là số đo sơ bộ trên máy dev, chưa phải nghiệm thu trên laptop tham chiếu.
