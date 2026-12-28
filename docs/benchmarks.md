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

Lệnh chạy là `pnpm bench:render`. Lệnh tự mở Vite ở cổng 4318 (đổi bằng `WEB_PORT`) và dùng trang `/dev/bench`, trang này chỉ có trong bản dev. Trang benchmark tạo 10.000 node qua `DocumentStore → SceneGraph → CanvasKitRenderer`. Mỗi trình duyệt chạy hai ca, mỗi ca 300 callback `requestAnimationFrame`. Chu kỳ màn hình là trung vị khoảng rAF. Frame drop là khoảng rAF lớn hơn `1,5 × chu kỳ`, tối đa 5%. `cpuP95` là p95 thời gian CPU của `render()`, ngưỡng 8 ms. `drawnNodes` là số node renderer nhận được sau culling. Mục tiêu 60 Hz được ghi là `16,67 ms` để quy chiếu, không dùng khoảng rAF thô làm cổng.

### Zoom-out, toàn bộ 10.000 node

| Engine | WebGL renderer | Chu kỳ trung vị | Ngưỡng drop | Drop rate | CPU p95 | Node p50/p95 | Kết quả |
|---|---|---:|---:|---:|---:|---:|---|
| Chromium | ANGLE Metal, Apple M5 | 16,70 ms | 25,05 ms | 0,33% | 5 ms | 10.000 / 10.000 | Đạt |
| Firefox | ANGLE Metal, Apple M1 | 8,34 ms | 12,51 ms | 0,33% | 5 ms | 10.000 / 10.000 | Đạt |
| WebKit | Apple GPU | 17 ms | 25,5 ms | 0,33% | 5 ms | 10.000 / 10.000 | Đạt |

### Pan/zoom thường

| Engine | WebGL renderer | Chu kỳ trung vị | Ngưỡng drop | Drop rate | CPU p95 | Node p50/p95 | Kết quả |
|---|---|---:|---:|---:|---:|---:|---|
| Chromium | ANGLE Metal, Apple M5 | 16,70 ms | 25,05 ms | 0% | 5,5 ms | 1.290 / 1.546 | Đạt |
| Firefox | ANGLE Metal, Apple M1 | 8,34 ms | 12,51 ms | 0,33% | 3 ms | 1.290 / 1.546 | Đạt |
| WebKit | Apple GPU | 17 ms | 25,5 ms | 0,33% | 5 ms | 1.290 / 1.546 | Đạt |

Cả ba Playwright project đều chạy smoke thành công. Chromium đã dùng GPU thật qua ANGLE Metal, không dùng SwiftShader. Hai cổng đều đạt tiêu chí phase mới trong lần đo này. Kết quả vẫn là số đo sơ bộ trên máy dev, chưa phải nghiệm thu trên laptop tham chiếu.

Số đo trên là của ngày 2026-12-25, sau khi gộp kho PSD vào editor. Ảnh golden được tạo lại ngày 2026-12-24, vì ảnh trước đó chỉ chứa một mảng chéo do lỗi render.

## Cuộn panel Layers với 10.000 dòng

Lệnh chạy là `pnpm bench:layers`, cần `pnpm demo` đang chạy. Script tạo một file có 10.000 layer trong editor thật, rồi cuộn từ đầu đến cuối danh sách trong 300 frame, mỗi frame khoảng 33 dòng. Panel chỉ giữ 35 dòng trong trang. Frame bị rớt là frame dài hơn `1,5 × chu kỳ`.

| Engine | Chu kỳ trung vị | Frame p95 | Frame dài nhất | Drop rate |
|---|---:|---:|---:|---:|
| Chromium | 16,7 ms | 16,7 ms | 16,8 ms | 0% |
| Firefox | 8,34 ms | 9,3 ms | 83,14 ms | 4,67% |
| WebKit | 17 ms | 18 ms | 18 ms | 0% |

Đo ngày 2026-12-24 bằng Playwright, chế độ không cửa sổ, trên máy dev Apple M5.

## Sửa component có 2.000 instance

Lệnh chạy là `pnpm bench:components`. Script tạo 2.000 instance của một component có 50 layer, sửa component rồi đo thời gian `SceneGraph` tính lại mọi thứ cần cho khung hình kế tiếp. Ngưỡng là 50 ms.

| Sửa ở component | Instance giống nhau, trung vị / p95 | Mỗi instance có chữ riêng, trung vị / p95 |
|---|---:|---:|
| Màu của một layer | 7,3 / 9,3 ms | 23,5 / 38,1 ms |
| Chữ | 7,5 / 12,5 ms | 26,0 / 42,1 ms |
| Vị trí của một layer | 6,8 / 9,3 ms | 23,5 / 27,3 ms |
| Kích thước component | 7,5 / 9,6 ms | 24,1 / 39,7 ms |
| Thêm một layer | 8,7 / 15,3 ms | 28,6 / 33,5 ms |

Đo ngày 2026-12-25 trên máy dev Apple M5. Khi máy bận, p95 của cột bên phải lên tới 50 ms.

File không có component không chậm đi. Đo xen kẽ ba lượt với bản trước khi có component, trên file 10.000 layer, trung vị của lượt tốt nhất

| Thao tác | Trước | Sau |
|---|---:|---:|
| Tạo 10.000 layer | 2.083 ms | 1.554 ms |
| Tính lần đầu khi mở | 530 ms | 368 ms |
| Kéo một layer | 0,037 ms | 0,036 ms |
| Kéo một frame có 99 layer | 0,188 ms | 0,161 ms |
| Kéo 20 frame có 99 layer | 5,0 ms | 3,6 ms |

Máy có tiến trình khác chạy cùng lúc nên chênh lệch nhỏ là nhiễu. `pnpm bench:render` và `pnpm bench:layers` chạy lại cùng ngày: hai ca render vẫn đạt cổng trên cả ba trình duyệt, còn cuộn Layers rớt 0,33% frame trên Chromium, 0,67% trên Firefox và 0% trên WebKit.

## Kho PSD và trang xem PSD

Đo ngày 2026-12-24 trên máy dev Apple M5 với 8 file PSD thật của team (mã F01–F48), app và trình duyệt chạy trên cùng máy. File không nằm trong repo. Test tự động đọc chúng qua biến môi trường `PSD_SAMPLES_DIR` và `PSD_SAMPLES_MAP`, và bỏ qua phần này khi thiếu.

### Xử lý và độ khớp

"Lệch" là tỷ lệ điểm ảnh khác ảnh ghép của Photoshop quá 25/255 khi ghép lại cả màn hình từ PNG của từng layer. Ngưỡng là 0,5%.

| File | PSD | Layer | Thời gian xử lý | RAM đỉnh | PNG layer | PNG / PSD | Lệch |
|---|---:|---:|---:|---:|---:|---:|---:|
| F01 | 3,3 MB | 4 | 0,14 s | 119 MB | 0,05 MB | 1,6% | 0% |
| F03 | 5,9 MB | 17 | 0,37 s | 157 MB | 0,85 MB | 14,4% | 0% |
| F23 | 23,7 MB | 158 | 0,73 s | 250 MB | 5,24 MB | 22,1% | 0% |
| F33 | 38,1 MB | 100 | 1,07 s | 251 MB | 9,57 MB | 25,1% | 0% |
| F36 | 44,1 MB | 237 | 1,02 s | 273 MB | 5,72 MB | 13,0% | 0% |
| F42 | 57,7 MB | 408 | 1,46 s | 292 MB | 17,61 MB | 30,5% | 0% |
| F43 | 64,9 MB | 198 | 1,10 s | 301 MB | 16,54 MB | 25,5% | 0,0002% |
| F48 | 156,4 MB | 25 | 2,42 s | 361 MB | 84,03 MB | 53,7% | 0% |

- RAM đỉnh là số hệ điều hành ghi cho tiến trình đọc PSD. Ngưỡng là 1 GB.
- F42 và F48 nằm trong khoảng 26–54% dự kiến. F23 thấp hơn (22,1%), vì 158 layer của file này chỉ có 104 ảnh khác nhau và ảnh giống nhau được lưu một lần. Nếu lưu riêng cho từng layer thì tỷ lệ là 25,7%.
- Cả 8 file tải về có SHA-256 trùng file gốc.

### Đồng bộ editor trong lúc xử lý PSD

Năm client cùng sửa một file thiết kế, đo từ lúc gửi đến lúc bốn client còn lại nhận được. Trong lúc đó tải cả 8 file lên cùng lúc; cả 8 sẵn sàng sau khoảng 9 giây. Ngưỡng p95 là 150 ms.

| Lần đo | Trạng thái | Số mẫu | p50 | p95 | Lớn nhất |
|---|---|---:|---:|---:|---:|
| 1 | Không xử lý PSD | 776 | 2,43 ms | 8,31 ms | 10,48 ms |
| 1 | Đang xử lý 8 PSD | 1.364 | 3,75 ms | 5,99 ms | 11,40 ms |
| 2 | Không xử lý PSD | 812 | 2,23 ms | 3,66 ms | 7,57 ms |
| 2 | Đang xử lý 8 PSD | 1.384 | 3,98 ms | 6,49 ms | 12,88 ms |

### Trang xem PSD với F42 (408 layer, 15 group)

| Engine | Hiện ảnh xem trước | Hiện các layer | Bật/tắt layer, trung vị / lớn nhất | Xuất 20 layer ở 1x và 2x |
|---|---:|---:|---:|---:|
| Chromium | 325 ms | 538 ms | 33 / 40 ms | 189 ms |
| Firefox | 344 ms | 536 ms | 17 / 17 ms | 214 ms |
| WebKit | 334 ms | 595 ms | 33 / 36 ms | 197 ms |

- Ngưỡng là 2 giây cho ảnh xem trước và 200 ms cho bật/tắt. Bật/tắt được đo 16 lần, tính đến frame ngay sau khi vẽ xong.
- WebP xuất được trên Chromium và Firefox. WebKit không ghi được WebP nên lựa chọn này bị ẩn.
- Zip có 40 file. Mọi ảnh 2x có kích thước đúng gấp đôi ảnh 1x. Cả 20 ảnh 1x trùng từng byte với PNG mà server trả cho cùng layer.

### Kéo layer trên trang xem PSD

Đo ngày 2026-12-25 trên cùng máy, trình duyệt chạy ở chế độ không cửa sổ. Mỗi lần kéo một layer lớn qua 90 vị trí chuột; mỗi vị trí làm trang ghép lại toàn bộ layer của file.

| Engine | File | Frame trung vị | Frame p95 | Frame dài nhất |
|---|---|---:|---:|---:|
| Chromium | F42 | 16,7 ms | 16,7 ms | 16,8 ms |
| Chromium | F48 | 16,7 ms | 16,7 ms | 16,8 ms |
| Firefox | F42 | 8,3 ms | 9,0 ms | 9,2 ms |
| Firefox | F48 | 8,3 ms | 9,2 ms | 28,6 ms |
| WebKit | F42 | 17 ms | 18 ms | 18 ms |
| WebKit | F48 | 17 ms | 18 ms | 33 ms |

Cả 8 file đã được sắp xếp thử rồi xuất cả canvas. Ảnh xuất ra trùng với ảnh ghép riêng bằng Node, không điểm ảnh nào lệch quá 1/255.

### Hiệu ứng động trên PSD

Đo ngày 2026-12-28 bằng `pnpm bench:effects` trên cùng máy, màn hình 2x, trình duyệt chạy ở chế độ không cửa sổ. PSD 1080 × 1920 có 40 layer, trong đó 4 layer dùng Multiply. 20 hiệu ứng nằm xen giữa các layer, 5 cái hòa màu Additive. Số là frame mỗi giây khi đứng yên / khi đang di chuyển ảnh.

| 20 hiệu ứng | Chromium | Firefox | WebKit |
|---|---:|---:|---:|
| Không có hiệu ứng | 60 / 60 | 118 / 119 | 60 / 58 |
| 20 WebP nhỏ, 180 × 164, 75 frame | 60 / 60 | 106 / 99 | 59 / 59 |
| 17 WebP nhỏ và 3 WebP 1080 × 1080, 372 frame | 60 / 60 | 106 / 106 | 60 / 60 |
| 20 nhân vật Spine (10 bản 3.8, 10 bản 4.2), mỗi nhân vật 60 mesh, 1.920 tam giác | 60 / 60 | 119 / 120 | 58 / 59 |

- Máy đang chạy nhiều chương trình khác nên số của Firefox và WebKit dao động mạnh. Khi tải của máy trên 10, cảnh có 3 WebP lớn xuống còn 28–75 trên Firefox và 38–51 trên WebKit, cảnh 20 WebP nhỏ xuống tới 31 trên WebKit. Chromium giữ 60 trong mọi lần đo bản cuối.
- Lúc nhiều nhất có khoảng 220 MB ảnh đã giải nén trong bộ nhớ, kể cả ảnh layer. Riêng 3 WebP lớn nếu giải nén hết sẽ cần khoảng 5,2 GB. App chỉ giải nén trước vài frame, và giữ lại cả vòng chỉ với hiệu ứng nhỏ, tối đa 96 MB cho cả trang.
- Ảnh được giải nén trong worker, vì Safari giải nén ngay trên luồng của trang: cảnh có 3 WebP lớn khi đó chỉ đạt 23 frame mỗi giây.
- Hiệu ứng được vẽ thẳng vào canvas của trang xem PSD, không xếp nhiều canvas chồng lên nhau. Additive và layer có blend mode nằm trên hiệu ứng phải trộn màu với phần bên dưới, điều mà các canvas riêng không làm được. Cách xếp nhiều canvas chưa được đo.

### Mở PSD thành file thiết kế

Đo ngày 2026-12-25 trên app thật: tải file lên, bấm **Open as design file**, rồi so với ảnh ghép mà Photoshop lưu trong PSD. Mỗi file được so hai lần, một lần với ảnh export PNG 1x và một lần với ảnh chụp canvas ở 100%. Hai cách và cả ba engine cho cùng số. "Lệch" tính như bảng độ khớp ở trên, ngưỡng 0,5%.

| File | Lệch | Layer phải gộp |
|---|---:|---|
| F01 | 0% | không |
| F03 | 0,0266% | 2, vì blend mode |
| F23 | 0,0023% | không |
| F33 | 0,0032% | không |
| F36 | 0,1160% | không |
| F42 | 0,0183% | không |
| F43 | 0,0002% | 2, vì clipping |
| F48 | 0% | không |

Phần lệch nằm ở viền mềm của layer chữ: Photoshop trộn viền chữ theo cách riêng mà editor không làm.

Từ lúc bấm nút đến lúc file mới mở xong và đã lưu mất 0,83–1,37 giây. F42 (408 layer) mất khoảng 0,95 giây.

Kéo frame chứa toàn bộ F42 qua 120 vị trí chuột:

| Engine | Frame trung vị | Frame p95 | Frame dài nhất |
|---|---:|---:|---:|
| Chromium | 16,7 ms | 16,8 ms | 16,8 ms |
| Firefox | 8,3 ms | 9,2 ms | 17,2 ms |
| WebKit | 17,0 ms | 18,0 ms | 27,0 ms |

Chưa đo: mở F42 qua mạng LAN từ máy khác, và so ảnh xuất từng layer với ảnh "Export As" của Photoshop do artist cung cấp.

## Để file trên ổ đĩa so với S3

Đo ngày 2026-12-25 trên máy dev Apple M5, server và MinIO chạy cùng máy. Client là một script Node nên số đo không gồm thời gian trình duyệt vẽ. Cột "S3 xa" thêm 10 ms trễ cho mỗi chiều giữa server và MinIO, để gần với bucket ở nơi khác. Băng thông không bị giới hạn, nên với bucket thật thì file lớn còn chậm thêm theo đường truyền.

"Lần đầu" là khi server vừa khởi động và chưa có bản sao nào trong cache đĩa. "Mở lại" là khi đã có bản sao. Hai loại này là trung vị của 5 lượt; tải lên và xử lý chỉ đo một lượt.

| Việc | Ổ đĩa | S3 (MinIO cùng máy) | S3 xa |
|---|---:|---:|---:|
| Tải lên PSD 156 MB (F48) | 294 ms | 620 ms | 759 ms |
| Xử lý F42 (408 layer) | 1,70 s | 1,82 s | 2,17 s |
| Xử lý F48 | 2,51 s | 2,76 s | 3,02 s |
| Mở file thiết kế 258 layer ảnh, lần đầu | 10 ms | 11 ms | 35 ms |
| Mở file thiết kế 258 layer ảnh, mở lại | 10 ms | 13 ms | 18 ms |
| Tải ảnh 5 MB, lần đầu | 5 ms | 6 ms | 53 ms |
| Tải ảnh 5 MB, mở lại | 5 ms | 5 ms | 6 ms |
| Tải về PSD gốc 156 MB, lần đầu | 89 ms | 91 ms | 150 ms |
| Tải về PSD gốc 156 MB, mở lại | 93 ms | 93 ms | 107 ms |
| Lấy mọi ảnh của F42 (258 ảnh), lần đầu | 86 ms | 157 ms | 1,17 s |
| Lấy mọi ảnh của F42 (258 ảnh), mở lại | 86 ms | 77 ms | 77 ms |

Chỗ chậm rõ nhất là lần đầu lấy nhiều ảnh nhỏ từ một bucket ở xa. Từ lần sau, cache đĩa cho tốc độ ngang với ổ đĩa.
