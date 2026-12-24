# Nghiên cứu: kho PSD tối thiểu và mở PSD để export

Ngày 2026-12-24. Phiên bản thư viện kiểm trên npm registry, GitHub API và PyPI cùng ngày. Thử nghiệm chạy trên Node v22.22.2 (macOS, 16 GB RAM).
- Phần nghiên cứu thư viện dùng file do ag-psd tự tạo (mục 2).
- Phần chạy thử dùng file PSD thật của team, chỉ đọc, xử lý trong `/tmp/psd-spike` (mục 3). Tên file ghi bằng mã F01–F48, xếp theo dung lượng tăng dần.

Phạm vi theo quyết định của người dùng ngày 2026-12-24:
1. Làm kho PSD bản tối thiểu trước: tải lên, xem trước, tải về, xuất PNG layer hoặc group.
2. Mở PSD trong app chỉ để export, gần như chỉ đọc. Thiết kế vẫn làm bằng Photoshop.
3. Không cần text sửa được và không cần chuyển PSD thành layer sửa được. Các phần đó của bản báo cáo trước đã được bỏ.

## Tóm tắt (cho người không chuyên kỹ thuật)

1. **Kho PSD trong app làm được, và đã chạy thử trên file thật của team.** Bản tối thiểu cho phép tải PSD lên theo project, xem ảnh trước trên web, tải lại bản gốc, xuất PNG từng layer hoặc từng group. Ước lượng khoảng 7 người-tuần (6–8).
2. **Thư viện ag-psd đọc được cả 48 file PSD của dự án**, không lỗi. File nặng nhất (149 MB) đọc và giải mã trong khoảng 0,3 giây, RAM cao nhất 271 MB. Cả 48 file đều có sẵn ảnh xem trước do Photoshop lưu kèm.
3. **App tự ghép lại màn hình rất sát ảnh của Photoshop.** App ghép lại toàn bộ màn hình từ các layer, kể cả viền chữ, glow, đổ bóng, phủ màu gradient. So với ảnh gốc, chỗ lệch rõ (trên 10%) chiếm từ 0% đến 0,23% điểm ảnh trên 8 file thử. Ảnh xuất riêng từng layer chưa có ảnh chuẩn để so (cần artist xuất mẫu bằng Photoshop).
4. **Chỗ lệch tập trung ở viền chữ mỏng trên chữ nhỏ.** Viền 1–2 px của app đậm hơn Photoshop một chút. Ở cỡ thật gần như không khác, phóng to 8 lần thì thấy được. Nguyên nhân chưa xác định chắc. Cần artist duyệt.
5. **Mở PSD để export:** giao diện xem PSD có cây layer, bật/tắt layer, chọn layer, group hoặc vùng để xuất. Hỗ trợ PNG/JPG (WebP nếu trình duyệt hỗ trợ), @1x/@2x/@3x, cắt bỏ vùng trong suốt, xuất hàng loạt với tên file theo tên layer. Ước lượng khoảng 5 người-tuần (4–6). Không cần chờ các phase text, vector, effect.
6. **Giới hạn:**
   - Ảnh @2x/@3x là phóng to từ ảnh gốc, không nét hơn: canvas gốc chỉ 750×1833 hoặc 1332×2012. Khoảng 10% smart object có ảnh nguồn lớn hơn, có thể dùng để xuất nét hơn, nhưng đó là việc thêm.
   - Adjustment layer, bevel, inner shadow và clipping không xuất hiện ở dạng hiển thị trong 8 file thử, nên chưa được kiểm.

**Đề xuất:**
- Dùng **ag-psd 34.2.8 (MIT)**.
- Server (tiến trình Node con, hàng đợi xử lý từng file) đọc PSD và render sẵn từng layer kèm mask và effect bằng CanvasKit một lần khi upload.
- Trình duyệt chỉ ghép các layer đã render (blend, opacity, ẩn/hiện) và xuất file.
- Chia thành hai phase riêng: **"Kho PSD tối thiểu"** sau P13, và **"Mở PSD để export"** ngay sau đó.

---

## 1. Figma xử lý PSD thế nào

- Figma không import PSD trực tiếp. Trang trợ giúp liệt kê các loại file import được qua file browser: `.sketch`, `.fig`, `.jam`, `.deck`, `.buzz`, `.site`, `.make`, PNG/JPG, `.pptx`. Trang này không nhắc PSD hay Photoshop. Nguồn: https://help.figma.com/hc/en-us/articles/360041003114
- Người dùng Figma phải dùng plugin cộng đồng hoặc dịch vụ thứ ba:
  - psd.to.design (div‹RIOTS) tự mô tả như sau: text sửa được, blend mode giữ được. Layer style ghi "Coming soon", adjustment layer bị "baked", chỉ vector mask được chuyển, pixel mask chưa. Nguồn: https://divriots.com/blog/converting-psd-to-figma-the-ultimate-guide-to-importing-photoshop-files
  - Các plugin khác: LayerFlow và Photogma (tự mô tả là xử lý trong máy), Codia Psd2Figma (cần tài khoản Codia). Nguồn: https://forum.figma.com/showcase-your-work-14/layerflow-psd-to-figma-import-psd-psb-as-editable-layers-100-local-60841, https://forum.figma.com/showcase-your-work-14/photogma-psd-to-figma-and-figma-to-psd-with-editable-text-and-shape-layers-59079, https://codia.ai/docs/plugin-psd-to-design
- Kết luận để so sánh: ngay cả công cụ thương mại cũng chỉ chuyển một phần. Mức "giữ layer, text, shape, mask; effect phức tạp và adjustment bị mất hoặc raster hóa" là mức của ngành, không phải giới hạn riêng của phương án này.

## 2. Thư viện đọc PSD

### 2.1 Bảng so sánh

| | **ag-psd** | **psd** (psd.js v4) | **@webtoon/psd** | psd-tools (Python) |
|---|---|---|---|---|
| Phiên bản, ngày | 34.2.8, 2026-12-17 | 4.2.0, 2026-11-17 | 0.4.0, 2023-06-27 | 1.28.0, 2026-12-11 |
| License | MIT (file LICENSE. GitHub API trả `NOASSERTION` vì file có thêm ghi chú về ảnh mẫu và hệ số CMYK lấy từ pdf.js, Apache-2.0) | MIT | MIT | MIT |
| Bảo trì | Rất tích cực: 165 bản phát hành từ 2015, push 2026-12-17. 789.608 lượt tải/tuần | Viết lại bằng TypeScript. 4.0.0, 4.1.0 và 4.2.0 cùng ra ngày 2026-11-17, sau gần 5 năm không phát hành (3.4.0 là bản 2021-11). 6.198 lượt tải/tuần | Push cuối 2024-02-05, 45 issue mở. 26.262 lượt tải/tuần | Tích cực, push 2026-12-24 |
| PSB | Đọc (version 2) và ghi (`psb: true`). **Đã thử** | Có. **Đã thử** đọc | Có. **Đã thử** đọc | Có |
| Group, pixel layer, opacity, blend, ẩn/khóa | Có. **Đã thử** (trừ ẩn/khóa: file mẫu không có) | Có. **Đã thử** (trừ ẩn/khóa) | Group, opacity, pixel. Không có blend | Có |
| Text: font, cỡ, màu, nhiều style run, đoạn | `text.styleRuns`, `paragraphStyleRuns`, `transform`, `shapeType` point/box, `boxBounds`, warp, text on path. **Đã thử** 2 run và 2 font | `typeTool.runs`, `fonts`, `boxBounds`, `transform`. **Đã thử** | Chỉ chuỗi text | Đọc được, không render |
| Shape/vector | `vectorMask` (bezier), `vectorFill`, `vectorStroke`, `vectorOrigination` (rect, rounded rect, ellipse, line, polygon). **Đã thử** path 3 điểm | `vectorMask`, `pathToSvg`, `vectorOrigination`, `vectorStroke` | Không | Đọc, vẽ được khi `force=True` |
| Layer mask, vector mask | Có (`mask`, `realMask`, `vectorMask`). **Đã thử** layer mask | Có (`decodeMask`) | Không ghi trong README | Có |
| Clipping mask | `clipping`. **Đã thử** | `clippingMask`. **Đã thử** | Không ghi | Có |
| Layer effects | Drop/inner shadow (nhiều), outer/inner glow, bevel, satin, color overlay, gradient overlay, stroke (nhiều), pattern overlay (chỉ tên/id). **Đã thử** drop shadow, stroke, outer glow | `objectEffects` đủ các loại. **Đã thử** | "Work in progress" | Vẽ stroke, drop shadow, outer glow, các overlay. Không vẽ inner shadow, inner glow, satin, bevel |
| Adjustment layer | 16 loại (union `AdjustmentLayer`): brightness, levels, curves, exposure, vibrance, hue/sat, color balance, B&W, photo filter, channel mixer, color lookup, invert, posterize, threshold, gradient map, selective color. **Đã thử** hue/sat | Có (`kind: 'adjustment'`) | Không | Áp được 10 loại |
| Smart object | `placedLayer` (transform 4 góc), `linkedFiles` (file nhúng) | `placedLayer`, `linkedFiles`, mở PSB nhúng | Không | Đọc file nhúng/liên kết |
| Artboard | `artboard` trên layer, `artboards` toàn tài liệu | Coi là group | Không | Có, vẽ clip theo artboard |
| 16/32-bit | Đọc cả hai. Hai README mâu thuẫn về việc ghi (không ảnh hưởng vì ta chỉ đọc) | 16-bit giải mã được. 32-bit parse được nhưng không giải mã ra pixel | Không ghi | Có |
| CMYK, màu khác | Đọc Bitmap, Grayscale, Indexed, RGB, CMYK (xấp xỉ SWOP, bỏ qua ICC). **Không** đọc Lab, Duotone, Multichannel | Giải mã cả Lab, Duotone, Multichannel (công thức xấp xỉ) | Không ghi | Có |
| Ghép layer (composite) | **Không** (chỉ đọc ảnh ghép đã lưu sẵn trong file) | **Không** ("There's no renderer") | Không (chỉ áp opacity) | **Có**: blend mode, mask, clipping, một phần effect |
| Trình duyệt, Web Worker, Node | Cả ba. Worker cần `OffscreenCanvas`. Node không cần node-canvas: chỉ cần truyền hàm `createImageData` (trả `{width, height, data}`) vào `initializeCanvas`. **Đã thử trên Node**. Trình duyệt và Worker chỉ theo README | Cả ba, chỉ ESM, Node ≥ 20. Giải mã ZIP bằng `DecompressionStream` | Cả ba. Có WASM giải mã | Chỉ Python |
| Chống file độc | README có mục riêng: `totalMemoryLimit` (mặc định 2 GB), hướng dẫn kiểm kích thước trước khi giải mã. CHANGELOG có nhiều bản vá lỗi DoS | Không có mục riêng | Không | Có trang `untrusted.rst` |

Nguồn:
- ag-psd: https://registry.npmjs.org/ag-psd, https://github.com/Agamnentzar/ag-psd (README phần Limitations, Node.js, Web Worker, "Use in production environments"), https://github.com/Agamnentzar/ag-psd/blob/master/README_PSD.md, https://github.com/Agamnentzar/ag-psd/blob/master/src/psd.ts (kiểu `BlendMode`, `LayerTextData`, `LayerEffectsInfo`, `AdjustmentLayer`, `PlacedLayer`), https://github.com/Agamnentzar/ag-psd/blob/master/src/psdReader.ts (dòng 321–340: version 1 hoặc 2, dòng 554: "Sizes larger than 4GB are not supported"), https://github.com/Agamnentzar/ag-psd/blob/master/src/helpers.ts (`initializeCanvas(createCanvas, createImageData?)`), https://github.com/Agamnentzar/ag-psd/blob/master/LICENSE, lượt tải: https://api.npmjs.org/downloads/point/last-week/ag-psd
- psd: https://registry.npmjs.org/psd, https://github.com/meltingice/psd.js (README phần Images, Limitations, "Upgrading from 3.x"). Lưu ý: gói npm **`psd.js`** (3.9.2, `UNLICENSED`, người bảo trì khác) không phải gói chính thức. Gói chính thức tên là `psd`.
- @webtoon/psd: https://registry.npmjs.org/@webtoon%2Fpsd, https://github.com/webtoon/psd (README phần Features)
- psd-tools: https://pypi.org/pypi/psd-tools/json, https://github.com/psd-tools/psd-tools/blob/main/docs/features.rst, https://github.com/psd-tools/psd-tools/blob/main/docs/usage/compositing.rst

"**Đã thử**" nghĩa là đã chạy trên file mẫu do ag-psd ghi ra. Các ô không ghi chữ này chỉ dựa trên tài liệu. Kết quả trên file thật của team nằm ở mục 3.

### 2.2 Hiệu năng trên file tổng hợp lớn (đã đo)

File thử: 5000×5000, 4 layer phủ toàn khung, 200 layer nhỏ 128×128, kèm ảnh ghép, toàn bộ là dữ liệu RLE không nén được. Dung lượng 372 MB. Dòng ag-psd đã đo lại trên file dữ liệu ngẫu nhiên thật (`crypto.randomFillSync`), số gần như không đổi (parse 2 ms, composite 82 ms, 204 layer 261 ms, đỉnh 661 MB). Dòng psd v4 và @webtoon/psd đo trên bản đầu của file, cùng 372 MB nhưng dữ liệu là mẫu lặp do bộ sinh số lỗi, RLE vẫn không nén được. Thời gian đo bằng `performance.now`, RSS đỉnh đo bằng `/usr/bin/time -l`.

| Thư viện, chế độ | Đọc cấu trúc | Giải mã composite | Giải mã 204 layer lần lượt | RSS đỉnh |
|---|---|---|---|---|
| ag-psd `useRawData` (chỉ cấu trúc) | 2 ms | — | — | 450 MB |
| ag-psd `useRawData`, rồi giải mã từng layer | 2 ms | 78 ms | 306 ms | 665 MB |
| ag-psd mặc định (giải mã hết ngay) | 303 ms | (gộp) | (gộp) | 961 MB |
| psd v4, cây lazy rồi `decode()` từng layer | 1 ms | 86 ms | 475 ms | 901 MB |
| @webtoon/psd | 8 ms | 177 ms | 267 ms | 1.315 MB |

Mã hóa một layer 5000×5000 (25 megapixel) ra PNG bằng `sharp` 0.35.6 (Apache-2.0, nén mức 6):
- Dữ liệu ngẫu nhiên (trường hợp xấu nhất): 1.225 ms, PNG 95,5 MB.
- Gradient có alpha mềm: 695 ms, PNG 48,6 MB.
- Thumbnail WebP 512 px: 74–83 ms. RSS đỉnh 255–305 MB.

Cách đọc kết quả:
- **Không thư viện nào đọc theo stream.** Cả bốn đều nhận cả file trong một `ArrayBuffer`, nên bộ nhớ luôn ít nhất bằng dung lượng file.
- Công thức bộ nhớ đỉnh: **dung lượng file + (layer hoặc ảnh ghép lớn nhất: rộng × cao × 4 × số byte mỗi kênh) × khoảng 2** (bộ đệm giải mã cộng bộ đệm PNG), cộng khoảng 100 MB nền. CMYK có thể cần thêm tới 2,25 lần khi giải mã (README ag-psd).
- Đây là phép đo tổng hợp, trường hợp xấu (layer rất lớn, không nén được). File thật của team nhẹ hơn nhiều (mục 3): canvas tối đa 1332×2012, RAM đỉnh khi đọc và giải mã tối đa 271 MB.
- Vẫn phải giải mã từng layer một và giới hạn theo kích thước khai báo, không theo dung lượng file. Một file nhỏ nhưng độc có thể khai kích thước khổng lồ (README ag-psd).

### 2.3 Chọn một thư viện: ag-psd 34.2.8

Lý do:
1. **Đọc được toàn bộ file thật của team.** Cả 48 file đọc không lỗi, giải mã mọi layer không lỗi (mục 3).
2. **Đủ dữ liệu để render đúng cho export:** layer mask, effect (stroke, glow, shadow, overlay kèm thông số), blend mode, opacity, smart object kèm transform và file nguồn nhúng. Đây là dữ liệu bộ ghép cần.
3. **Trưởng thành và đông người dùng nhất:** 10 năm, 165 bản phát hành, khoảng 790 nghìn lượt tải/tuần. Vẫn vá lỗi an toàn với file độc trong tháng 12/2026.
4. **Có chế độ cho file người dùng tải lên** (`useRawData`, `totalMemoryLimit`, giải mã từng bitmap). Đọc cấu trúc file 149 MB của team mất 5 ms.
5. **Chạy trên Node mà không cần node-canvas**, nên đặt được vào tiến trình con ở server.

Phương án dự phòng là `psd` v4 (MIT). Bản này đọc lazy và giải mã được cả Lab/Duotone, nhưng là bản viết lại mới năm tuần tuổi.

Lựa chọn này thất bại khi:
- Team bắt đầu dùng PSB có section lớn hơn 4 GB. ag-psd từ chối các file này.
- Team dùng file Lab, Duotone hoặc Multichannel. Cả 48 file hiện tại đều là RGB 8-bit.
- Một bản Photoshop mới ghi dữ liệu mà ag-psd đọc sai. Khi đó nâng ag-psd, hoặc dùng `psd` v4 cho riêng phần lỗi.

Loại:
- @webtoon/psd: không có effect, ba năm rưỡi không phát hành.
- psd-tools: thêm Python vào image, trái nguyên tắc một tiến trình Node. Không cần nữa, vì CanvasKit trong Node đã ghép đạt (mục 3.3).

## 3. Chạy thử trên file thật

Thư mục dự án có 48 file `.psd` (không có `.psb`), từ 3,1 MB đến 149,2 MB. Mọi thao tác chỉ đọc file gốc. Không chép, không sửa, không tải lên mạng. Ảnh xuất thử nằm ở `/tmp/psd-spike/out`, ngoài repo.

**Lưu ý quy trình:** bước khảo sát cấu trúc (mục 3.1) đã chạy trên cả 48 file trước khi có chỉ đạo "chỉ chạy 6–8 file". Bước này chỉ đọc và mất khoảng 8 giây cho cả 48 file. Số liệu đó vẫn được giữ, nhưng mọi phép đo ghép ảnh và xuất PNG (mục 3.2–3.4) chỉ chạy trên 8 file đại diện.

### 3.1 Khảo sát cấu trúc (48 file)

| Chỉ số | Kết quả |
|---|---|
| Đọc lỗi | 0/48. Giải mã mọi layer và mask: 0 lỗi |
| Color mode, bit depth | 48/48 RGB, 8-bit. Không có CMYK, 16/32-bit, PSB |
| Canvas | 116×116 và 124×124 (icon), còn lại 750×1833 đến 1332×2012 (chủ yếu 1332×2012) |
| `hasRealMergedData` (có ảnh ghép thật) | 48/48 `true`. Ảnh ghép giải mã ra đều có nội dung (không phải ảnh trống) |
| Thumbnail nhúng | 48/48 có |
| Số layer mỗi file | Trung vị 85, nhiều nhất 408 (F42). Tổng 5.297 layer, 232 group, 385 layer ẩn |
| Thời gian đọc cấu trúc | 4–61 ms mỗi file |
| Thời gian giải mã toàn bộ layer | 2–264 ms mỗi file (264 ms là F48, 149 MB) |
| RAM đỉnh (đọc và giải mã) | 61–271 MB mỗi file |

Thành phần xuất hiện (tổng số layer / số file có):

| Thành phần | Số layer | Số file | Ghi chú |
|---|---|---|---|
| Smart object | 3.258 (62% số layer) | 48 | Tất cả là nhúng (embedded), không có link ngoài. File nguồn nhúng gồm 1.881 PNG, 181 PSB, 21 JPG. Đây là lý do file nặng dù canvas nhỏ |
| Text | 1.497 | 43 | 11 font PostScript (nhiều nhất `SourceSerif4-SemiBold`, `HL-Thufap2-Unicode`). Text không warp, không dọc; 33 text dạng box, 1.464 dạng point |
| Layer effect | 268 | 38 | Stroke 191 (188 trên text), gradient overlay 60, outer glow 25, drop shadow 20, inner shadow 1. Không có bevel, satin, pattern overlay đang bật |
| Layer mask (raster) | 105 | 28 | Trên smart object 56, pixel 35, shape 11, text 3 |
| Shape (vector có fill) | 92 | 40 | Pixel dựng sẵn của shape có trong file |
| Clipping mask | 5 | 3 | |
| Adjustment layer | 2 | 2 | Đều là brightness/contrast |
| Blend mode khác normal | 1 | 1 | `multiply` |
| Vector mask trên layer pixel, artboard, fill opacity < 100% | 0 | 0 | |

Kết luận khảo sát:
- Bộ file rất "lành" cho export: RGB 8-bit, canvas nhỏ, có ảnh ghép thật.
- Effect gần như chỉ gồm 4 loại: stroke, gradient overlay, outer glow, drop shadow. Đường xử lý khi file không có ảnh ghép (mục 4.4) chỉ còn là dự phòng.

### 3.2 Tám file đại diện

| Mã | Thư mục | Lý do chọn | MB | Canvas | Layer/group | Text | Smart obj | Effect | Mask | Đọc cấu trúc | Giải mã mọi layer | RAM đỉnh (đọc + giải mã) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| F01 | UI/Main | Nhỏ nhất, icon có glow + gradient overlay | 3,1 | 116×116 | 4/1 | 0 | 3 | 3 | 0 | 4 ms | 2 ms | 61 MB |
| F03 | UI/popup | Nhỏ, popup có text | 5,6 | 814×890 | 17/1 | 5 | 11 | 1 | 0 | 10 ms | 5 ms | 74 MB |
| F23 | UI/Bí thuật | Vừa | 22,6 | 1332×2012 | 158/7 | 51 | 97 | 10 | 3 | 31 ms | 69 ms | 147 MB |
| F33 | UI/hoạt động bang | Vừa, nhiều mask | 36,3 | 1332×2012 | 100/6 | 42 | 49 | 9 | 7 | 25 ms | 78 ms | 152 MB |
| F36 | UI/Profile | Nhiều effect, mask, shape | 42,0 | 1332×2012 | 237/13 | 65 | 140 | 16 | 11 | 34 ms | 94 ms | 177 MB |
| F42 | UI/Hero | Nhiều layer nhất | 55,0 | 1332×2012 | 408/15 | 116 | 269 | 17 | 6 | 46 ms | 168 ms | 200 MB |
| F43 | UI/Cốt truyện | Có adjustment và clipping (đều đang ẩn) | 61,9 | 1332×2012 | 198/7 | 53 | 115 | 13 | 11 | 31 ms | 92 ms | 203 MB |
| F48 | UI/bg | Lớn nhất | 149,2 | 1332×2012 | 25/1 | 0 | 7 | 0 | 3 | 5 ms | 264 ms | 271 MB |

### 3.3 Tự ghép bằng CanvasKit và so với ảnh ghép của Photoshop

Bộ ghép thử viết bằng CanvasKit 0.42.0 chạy trên Node (surface CPU), script `render-export.mjs`.
- **Có vẽ:** ẩn/hiện, opacity, blend mode (bộ của Skia), layer mask và group mask raster, clipping (gần đúng).
- **Có vẽ, effect:** drop shadow, outer glow (có tham số range), stroke (outside/center/inside, dùng dilate hình bát giác: hợp của dilate(r, r/2) và dilate(r/2, r)), color overlay, gradient overlay tuyến tính.
- **Không vẽ:** inner shadow, inner glow, bevel, satin, pattern overlay, adjustment layer. Text, shape và smart object dùng pixel Photoshop đã lưu sẵn.

Cách đo:
- Ghép cả màn hình rồi so với ảnh ghép Photoshop lưu trong file.
- Trải cả hai lên nền trắng, đếm điểm ảnh có kênh màu lệch trên 25/255 (khoảng 10%).
- Đo thêm "trong vùng effect/mask": chỉ tính trong khung của từng layer hiển thị có effect hoặc mask, nới thêm cỡ effect. Ghi trung vị, p90 và lớn nhất giữa các vùng.

| Mã | Lệch cả màn hình, có effect | Lệch cả màn hình, bỏ effect | Số vùng effect/mask | Lệch trong vùng: trung vị / p90 / lớn nhất | Vùng tệ nhất | Thời gian ghép cả màn hình | RAM đỉnh |
|---|---|---|---|---|---|---|---|
| F01 | 0% | 35,75% | 3 | 0 / 0 / 0% | smart object có glow | 11 ms | 126 MB |
| F03 | 0,01% | 0,59% | 1 | 0,28% | text có gradient overlay | 376 ms | 264 MB |
| F23 | 0% | 0,14% | 12 | 0 / 0,05 / 0,05% | text có stroke | 5,7 s | 561 MB |
| F33 | 0% | 0,05% | 13 | 0 / 0,01 / 0,06% | text có gradient overlay | 5,0 s | 570 MB |
| F36 | 0,23% | 0,52% | 14 | 12,0 / 15,6 / 15,9% | text có stroke | 6,3 s | 597 MB |
| F42 | 0,10% | 0,22% | 6 | 13,5 / 22,9 / 22,9% | text có stroke 2 px | 3,9 s | 516 MB |
| F43 | 0,19% | 0,31% | 9 | 16,2 / 27,0 / 27,0% | text có stroke 1 px | 4,0 s | 557 MB |
| F48 | 0% | 0% | 0 | — | — | 0,8 s | 553 MB (một lần chạy khác: 800 MB) |

Cách hiểu:
- **Vẽ effect là bắt buộc cho export.** Bỏ effect thì icon F01 lệch 36% điểm ảnh. Có effect thì lệch 0%.
- **Cả màn hình lệch rất ít (≤ 0,23%), nhưng con số này che phần quan trọng.** Trong vùng text có stroke 1–2 px ở F36, F42, F43, 12–27% điểm ảnh lệch trên 10%. F23 có cùng loại stroke 2 px nhưng chỉ lệch 0,05%.
  - Xem ảnh phóng to (`out/F42/crop-review.png` ở 8×, `out/F*/worst-region.png`): chữ và viền đúng vị trí, đúng màu, nhưng viền của app đậm hơn.
  - Đo trên vùng tệ nhất của F42: app có 1.282 điểm ảnh tối, Photoshop 1.146 (+12%). Với dilate vuông là 1.355 (+18%), dilate bán kính 1 là 613 (quá mảnh). Đổi sang dilate bát giác giảm lệch vùng của F42 từ 16,4% xuống 13,5%, của F23 từ 0,41% xuống 0%.
  - `effects.scale` của các layer này đều là 1, nên không phải do hệ số scale của effect.
  - Text ở ba file lệch nhiều đều rất nhỏ (cao 14–16 px, transform thu nhỏ 0,12–0,36). Vì vậy một vành lệch 1 px chiếm phần lớn vùng.
  - **Nguyên nhân còn lại chưa xác định.** Giả thuyết: Photoshop dựng stroke từ đường viền chữ ở độ phân giải cao hơn, còn app dilate trên alpha đã khử răng cưa. Một cách thử là stroke theo distance field, nhưng chưa thử.
- **Hằng số glow** (blur = size/2,5; alpha × 1/range) chỉ được chỉnh trên F01, rồi áp nguyên cho các file khác.
- **Thời gian ghép 4–6 s không phải số của sản phẩm.** Bản spike tạo `saveLayer` cỡ cả canvas cho mỗi layer, chạy CPU, và nhân mask bằng vòng lặp JS. Giới hạn surface theo khung layer sẽ nhanh hơn nhiều, nhưng chưa đo.
- **Chưa được kiểm:** clipping, adjustment, group mask, inner shadow. Chúng không hiển thị trong 8 file thử (adjustment và clipping của F43 nằm trong phần đang ẩn). F48 khớp 0% chỉ chứng minh phần giải mã, vì file chỉ có 3 layer hiển thị.
- **Blend mode:** đã chạy `multiply` (F03).

### 3.4 Xuất PNG layer và group

Mỗi file xuất khoảng 10 layer hoặc group (F01 và F48 chỉ có 3 layer hiển thị), gồm text có stroke, smart object có mask, group, ảnh nền lớn.
- Ảnh xuất được cắt theo vùng có pixel, **gồm cả phần effect lan ra ngoài**.
- Ví dụ F43 `button_layer` có khung layer 93×88, nhưng ảnh xuất gồm shadow và glow là 148×140.
- Layer có mask thì ảnh xuất nhỏ hơn khung layer. Ví dụ F23: 617×151 thành 617×118.

Ảnh so sánh `compare-NN-*.png` gồm ba ô: ảnh ghép Photoshop cắt theo khung layer | ảnh ghép của app | layer xuất riêng.
- Đã xem trực tiếp ở F03 (text gradient), F23 (smart object có mask), F42 (text có stroke), F43 (nút có shadow và glow).
- Ở cỡ thật, cả bốn trông như ảnh ghép của Photoshop. Riêng text có stroke khác thấy được khi phóng to. Ảnh xuất riêng từng layer chưa có ảnh chuẩn, nên đây chỉ là so bằng mắt với ảnh ghép.

Thời gian xuất mỗi layer trong spike là 70–280 ms. Số này do vẽ trên surface cỡ cả canvas, không phải số của sản phẩm.

@2x: script vẽ lại bằng nội suy Catmull-Rom (cubic). Đã xem `out/F43/01-smart-button_layer@2x.png`: mượt, hơi mềm, **không nét hơn @1x**, vì nguồn là pixel 1x:
- Text không render lại được (cần font và engine text).
- Trong 8 file, smart object có ảnh nguồn lớn hơn kích thước đặt (từ 1,5 lần trở lên) chiếm 0–15% tùy file (ví dụ F36: 19/140, F42: 39/269). Trung vị tỷ lệ là 1,0. Riêng F01 có 3/3 smart object như vậy, trung vị 9,6 lần.
- Xuất nét từ nguồn smart object là tùy chọn có giá (mục 7).

### 3.5 Hệ quả cho thiết kế

- **Render effect một lần ở server** là khả thi: CanvasKit chạy được trong Node và cho kết quả khớp như mục 3.3. Vì vậy server render sẵn mỗi layer (đã áp mask và effect) thành PNG khi upload.
- **Trình duyệt chỉ cần ghép các PNG đó** bằng blend, opacity, ẩn/hiện, group mask và clipping. Đây là phần nhẹ, đúng nhu cầu "bật/tắt layer" và "export".
- **Bộ nhớ:** file nặng vì nguồn smart object nhúng, không phải vì canvas lớn. RAM đỉnh khi đọc tối đa 271 MB. Khi ghép và xuất bằng CanvasKit, RAM khoảng 0,5–0,6 GB, một lần đo F48 lên 0,8 GB. Ngân sách 2 GB cho tiến trình con là dư.

## 4. Phase "Kho PSD tối thiểu"

### 4.1 Phạm vi

Có:
- Tải lên một hoặc nhiều PSD/PSB vào project (P13).
- Thumbnail và ảnh xem trước.
- Trang chi tiết có cây layer chỉ đọc, kích thước.
- Tải bản gốc.
- Xuất PNG @1x một layer hoặc một group.
- Quyền xem/sửa như file thiết kế.
- Trash.

Không có:
- Tìm theo tên layer, tag, lịch sử phiên bản, kéo vào file thiết kế (để sau, theo quyết định chỉ làm bản tối thiểu).
- Tải lên trùng tên trong cùng folder sẽ hỏi "Thay thế" hoặc "Giữ cả hai". Không giữ lịch sử.

### 4.2 Cách làm

| Bước | Cách làm |
|---|---|
| Upload | Stream thẳng xuống volume, vừa ghi vừa tính SHA-256. Trùng hash không lưu lại. Giới hạn trong `.env`: đề xuất 1 GB (file lớn nhất của team là 149 MB) |
| Hàng đợi | Bảng `psd_assets.status` (`queued/processing/ready/failed`), xử lý từng file một trong tiến trình con `child_process.fork`. Không dùng worker thread, vì giới hạn bộ nhớ của worker không áp cho `ArrayBuffer` (https://nodejs.org/docs/latest-v22.x/api/worker_threads.html) |
| Kiểm an toàn | `readPsd(buf, {useRawData: true, useRawThumbnail: true})`, kiểm kích thước khai báo của tài liệu và từng layer trước khi giải mã. Vượt ngân sách thì đánh dấu `failed` kèm lý do. Tiến trình con giới hạn 2 GB |
| Thumbnail, preview | Lấy từ ảnh ghép Photoshop lưu kèm (có ở 48/48 file). WebP 512 px cho lưới, WebP tối đa 2048 px cho trang chi tiết. Không có ảnh ghép thật (`hasRealMergedData: false`) thì ghép từ layer bằng chính bộ ghép ở bước sau |
| Render layer | Mỗi layer hiển thị hoặc ẩn: giải mã, áp layer mask, vẽ effect (stroke, glow, shadow, overlay) bằng CanvasKit trong Node, cắt theo vùng có pixel, lưu PNG theo hash. Manifest JSON ghi cây, tên, loại, khung, blend, opacity, ẩn/hiện, clipping, group mask, hash PNG và danh sách effect chưa vẽ được |
| Xuất layer @1x | Tải thẳng PNG đã render |
| Xuất group @1x | Server ghép các PNG con theo manifest khi được yêu cầu, cache theo hash |
| Quyền | Dùng `roleFor` của P13. Viewer được xem, tải, xuất. Editor được tải lên, thay thế, xóa |

### 4.3 Lưu trữ

- File gốc và mọi PNG nằm trong `blobs/<sha256>`, chống trùng theo nội dung.
- Đo trên 3 file: mã hóa mọi layer (cả layer ẩn) ra PNG, pixel gốc, chưa có effect:
  - F23: 22,6 MB PSD cho ra 5,8 MB PNG (158 layer, 0,3 s).
  - F42: 55,0 MB cho ra 19,2 MB (408 layer, 0,9 s).
  - F48: 149,2 MB cho ra 80,3 MB (25 layer, 2,0 s).
  - Tức PNG bằng 26–54% PSD. Cận trên một file trong kho, gồm cả preview, khoảng 1,6 lần PSD.
- Ví dụ 48 file hiện tại (tổng 1,48 GB PSD): khoảng 2,4 GB tính cả PNG. Mỗi lần thay thế file thì cộng thêm, trừ phần PNG trùng hash.
- PNG layer, preview và thumbnail tạo lại được từ file gốc. Đề xuất để chúng ngoài backup, chỉ backup file gốc.
- Xóa hẳn chỉ khi blob không còn được tham chiếu.

### 4.4 Khi file không có ảnh ghép (dự phòng)

Cả 48 file của team đều có ảnh ghép, nên đây chỉ là đường dự phòng.
- **Theo đặc tả:** "If maximize compatibility is unchecked then the merged/composite is not created" (https://www.adobe.com/devnet-apps/photoshop/fileformatashtml/).
- **Không nhận biết được bằng cách xem file có ảnh ghép hay không.** Khi đọc, phần ảnh ghép vẫn có, chỉ là ảnh trống. Thử với file do ag-psd ghi không kèm ảnh ghép: cả ag-psd và psd v4 đều trả về ảnh toàn `[0,0,0,255]`.
- **Tín hiệu đúng là cờ `hasRealMergedData`** trong image resource 1057. Đặc tả ghi "4 bytes version, 1 byte hasRealMergedData". ag-psd đọc ra `imageResources.versionInfo.hasRealMergedData`.
  - Trong bộ file mẫu Photoshop của ag-psd (https://github.com/Agamnentzar/ag-psd/tree/master/test/read), 17 file mang cờ `false`. Cả 17 có ảnh ghép một màu, và 16/17 có thumbnail nhúng 160 px mang nội dung thật.
- **Cách xử lý khi cờ là `false`:**
  - Thumbnail lấy từ thumbnail nhúng.
  - Preview ghép từ các PNG layer bằng chính bộ ghép ở mục 4.2, gắn nhãn "gần đúng".

### 4.5 So với ổ mạng/NAS hoặc Google Drive

| Lựa chọn | Có gì | Thiếu gì so với yêu cầu |
|---|---|---|
| Ổ mạng/NAS | Rẻ, có sẵn, artist mở thẳng bằng Photoshop | Không xem trước trên web, không có cây layer, không xuất PNG từng layer hoặc group nếu không có Photoshop |
| Google Drive | Xem trước PSD: trang trợ giúp liệt kê "Photoshop (.PSD)" trong mục "Adobe files" (https://support.google.com/drive/answer/37603?hl=en) | Dịch vụ cloud ngoài, trái nguyên tắc on-prem, và file là tài sản nội bộ. Chỉ xem ảnh ghép, không xuất layer |
| DAM tự host | Quản lý asset chuyên dụng | Không đánh giá trong báo cáo này. Là hệ thống và bộ quyền thứ hai |

Làm trong app đáng khi giá trị chính là **xuất asset từng layer hoặc group không cần Photoshop**, cùng quyền và cùng nơi với file thiết kế.

Nếu chỉ cần chỗ để PSD có ảnh xem trước, ổ mạng là đủ.

### 4.6 Phụ thuộc, module, tiêu chí nghiệm thu, effort

- **Phụ thuộc:**
  - P13: project, `roleFor`, trình duyệt file, Trash.
  - Endpoint blob của P08 bước 1 (`PUT/GET /api/blobs`).
  - Nếu P08 chưa làm thì phase này làm endpoint blob và P08 dùng lại.
  - Không cần P04, P06, P07.
- **Module dự kiến:**
  - `apps/server/src/modules/psd-library/**`: route, bảng, hàng đợi, entry tiến trình con.
  - `packages/engine/io/psd/**`: đọc bằng ag-psd, kiểu manifest, kiểm giới hạn, không phụ thuộc DOM. Cần thống nhất với P08, vì P08 đang sở hữu `packages/engine/io/**`.
  - `packages/renderer/src/canvaskit/psd/**`: render layer có effect, ghép group, chạy cả Node lẫn trình duyệt. Đặt ở đây vì quy tắc lint cấm `engine` import CanvasKit.
  - `apps/web/src/features/psd-library/**`.
  - Migration thêm bảng `psd_assets`, `psd_layers`.
- **Tiêu chí nghiệm thu quan sát được:**
  1. Tải 8 file đại diện F01, F03, F23, F33, F36, F42, F43, F48 cùng lúc. Cả 8 chuyển sang "Sẵn sàng", và server vẫn phục vụ sync bình thường trong lúc xử lý.
  2. Tải về trả đúng file gốc: SHA-256 bằng nhau.
  3. Thumbnail và preview khớp ảnh ghép Photoshop.
  4. Ghép lại toàn màn hình từ các PNG đã render của 8 file: lệch so với ảnh ghép Photoshop không quá 0,5% điểm ảnh (ngưỡng 10%). Spike đo được 0–0,23%.
  5. Artist duyệt bằng mắt ít nhất 20 layer xuất ra (có text stroke, glow, shadow, mask) và chấp nhận.
  6. File khai kích thước quá ngân sách, hoặc file hỏng, bị đánh dấu "Lỗi" kèm lý do. Tiến trình chính không chết (test bằng file có header khai 300000×300000).
  7. Người không có quyền nhận 403. Viewer không tải lên hay xóa được.
- **Effort: khoảng 7 người-tuần (6–8).**

| Việc | Người-tuần |
|---|---|
| Upload, bảng, trùng tên | 1 |
| Tiến trình con, hàng đợi, giới hạn, manifest, thumbnail/preview | 1,5 |
| Render layer có effect trong Node (stroke, glow, shadow, overlay), ghép group, tinh chỉnh khớp Photoshop | 2 |
| Giao diện kho trong trình duyệt file, trang chi tiết, tải về, xuất | 1,5 |
| Quyền, Trash, đếm tham chiếu blob | 0,5 |
| Test (8 file làm golden, file hỏng/khổng lồ) | 0,5–1 |

## 5. Phase "Mở PSD để export"

### 5.1 Hai cách làm, xếp hạng

| | 1. Trang xem PSD riêng (đề xuất) | 2. Tạo file thiết kế gồm layer ảnh khóa |
|---|---|---|
| Là gì | Trang chỉ đọc mở từ kho. CanvasKit ở trình duyệt ghép các PNG đã render. Có cây layer và panel Export riêng | Tạo tài liệu Loro: mỗi layer PSD thành RECTANGLE có image fill, bị khóa. Dùng canvas và panel Export của P08 |
| Effect | Đã nằm sẵn trong PNG render ở server. Hiển thị đúng như mục 3.3 | Cũng phải dùng PNG đã render. Effect model kiểu Figma của app không vẽ được stroke hay glow bám theo alpha của ảnh, nên không giữ được effect dạng sống |
| Phụ thuộc | Kho PSD tối thiểu, renderer CanvasKit của P01, khung app của P03 | Như cách 1, cộng thêm P08 (panel Export, image fill) |
| Dữ liệu | Không thêm gì: dùng manifest và PNG của kho | Thêm một tài liệu Loro cho mỗi PSD. Khi PSD có bản mới phải import lại |
| Được thêm | Nhẹ, đúng nhu cầu "xem gần như chỉ đọc" | Comment, multiplayer cursor, đặt cạnh thiết kế khác |
| Effort | Khoảng 5 người-tuần | Khoảng 6–7 người-tuần, và phải chờ P08 |

Đề xuất cách 1, vì người dùng mô tả nhu cầu là "mở PSD dạng xem (gần như chỉ đọc) để export". Cách 2 chỉ đáng khi team muốn comment hoặc ghép PSD cùng thiết kế trong một file. Đây là lựa chọn của người dùng.

### 5.2 Phạm vi (cách 1)

- **Mở từ kho:** hiện ngay ảnh ghép Photoshop, rồi nạp dần các PNG layer theo viewport.
- **Cây layer:** bật/tắt layer. Ghép bằng blend, opacity, group mask, clipping. Khi khác trạng thái gốc thì hiện nhãn "Đã đổi ẩn/hiện".
- **Chọn:** click trên canvas (chọn theo alpha của layer), chọn trong cây (nhiều lựa chọn bằng Shift/Cmd), hoặc kéo một vùng chữ nhật.
- **Panel Export kiểu Figma:**
  - Nhiều cấu hình mỗi lần, mỗi cấu hình gồm scale @1x/@2x/@3x, định dạng PNG, JPG (chọn màu nền, chất lượng) hoặc WebP, và hậu tố.
  - Tùy chọn "Cắt vùng trong suốt". Mặc định bật, cắt theo pixel gồm cả effect.
  - Tắt tùy chọn thì giữ khung layer, nới thêm phần effect.
- **Xuất hàng loạt:** chọn nhiều layer rồi xuất một lần thành file zip (`fflate`).
  - Tên file theo tên layer: bỏ ký tự không hợp lệ, giữ tiếng Việt, cộng hậu tố scale.
  - Trùng tên thì thêm số thứ tự.
  - Có thể giữ cây thư mục theo group (tùy chọn).
- **Ảnh @2x/@3x** là phóng to bằng nội suy cubic từ pixel 1x. Panel ghi rõ điều này.
- **WebP:** chỉ hiện khi trình duyệt mã hóa được.
  - Enum `ImageFormat` của CanvasKit 0.42.0 có `WEBP`, nhưng comment trong `types/index.d.ts` ghi codec được biên dịch tùy bản build.
  - Phương án lùi là `OffscreenCanvas.convertToBlob`. Cả hai chưa thử trên bốn trình duyệt.

### 5.3 Phụ thuộc, module, tiêu chí nghiệm thu, effort

- **Phụ thuộc:**
  - Kho PSD tối thiểu (manifest, PNG layer, quyền).
  - P01 (renderer CanvasKit) và P03 (khung app).
  - Không cần P04, P06, P07, P08.
  - Nên dùng chung component cấu hình export với P08: phase nào làm trước thì làm component, phase sau dùng lại.
- **Module dự kiến:**
  - `apps/web/src/features/psd-viewer/**`: trang, cây layer, chọn, panel export, zip.
  - Dùng lại `packages/renderer/src/canvaskit/psd/**` và `packages/engine/io/psd/**`.
- **Tiêu chí nghiệm thu quan sát được:**
  1. Mở F42 (408 layer) trên LAN: ảnh xem trước hiện trong vòng 2 giây, cây có đủ 408 layer và 15 group.
  2. Tắt hoặc bật một layer: canvas cập nhật dưới 200 ms.
  3. Chọn 20 layer của F42, xuất PNG @1x và @2x có cắt vùng trong suốt:
     - nhận một zip 40 file, tên theo tên layer kèm `@2x`, tên trùng được đánh số;
     - kích thước ảnh @2x gấp đôi ảnh @1x (±1 px).
  4. Xuất JPG có nền đúng màu đã chọn. WebP xuất được hoặc bị ẩn trên trình duyệt không hỗ trợ.
  5. Kéo vùng 300×200 rồi xuất @3x: nhận ảnh 900×600.
  6. Ảnh xuất của một layer trùng ảnh xuất cùng layer ở phase kho (cùng PNG nguồn).
  7. Viewer có quyền xem thì xuất được, nhưng không thay đổi được PSD trong kho.
- **Effort: khoảng 5 người-tuần (4–6).**

| Việc | Người-tuần |
|---|---|
| Trang xem: nạp manifest và PNG theo viewport, ghép (blend, opacity, group mask, clipping), pan/zoom, bật/tắt layer | 2 |
| Chọn trên canvas, trong cây, theo vùng | 0,5 |
| Panel export, xuất hàng loạt, đặt tên, zip, JPG/WebP | 1,5 |
| Test E2E và golden trên 8 file | 1 |

## 6. Xử lý ở đâu

| Việc | Nơi chạy | Lý do |
|---|---|---|
| Đọc PSD, giải mã, render layer có effect | Server, tiến trình Node con, mỗi lần một file | Làm một lần, mọi người dùng chung kết quả. File gốc phải lên server để lưu kho. Spike đo được RAM khoảng 0,5–0,8 GB, CanvasKit chạy trên Node |
| Ghép group để xuất từ kho | Server, theo yêu cầu, có cache | Kho tối thiểu không phụ thuộc renderer ở trình duyệt |
| Xem, bật/tắt layer, xuất trong trang xem | Trình duyệt, CanvasKit (WebGL) | Tương tác nhanh. Chỉ ghép PNG đã có, không cần vẽ effect |

Hai nơi dùng chung một mã ghép trong `packages/renderer/src/canvaskit/psd`. Không làm parse PSD trong Web Worker ở trình duyệt.

## 7. Phần đã bỏ, tùy chọn, và effort tổng

- **Đã bỏ theo quyết định mới:**
  - Chuyển PSD thành layer sửa được (text sửa được, shape, mask và effect dạng sống).
  - Tra font và thay font thiếu. Text dùng pixel Photoshop đã render, nên không cần font trên server.
  - Xuất ngược ra PSD (4–6 người-tuần) vẫn là tùy chọn, không nằm trong đề xuất.
- **Tùy chọn có giá, không nằm trong đề xuất:**
  - Xuất @2x/@3x nét từ ảnh nguồn smart object (khoảng 10% smart object có nguồn lớn hơn): khoảng 1,5–2 người-tuần.
  - Tìm nguyên nhân và sửa phần viền chữ mỏng lệch (ví dụ thử stroke theo distance field): khoảng 0,5–1 người-tuần, chưa chắc thành công.
  - Tìm theo tên layer, tag, lịch sử phiên bản: khoảng 2–3 người-tuần.
- **Tổng đề xuất:** khoảng 12 người-tuần (7 + 5). Plan tăng từ 155 lên khoảng 167 người-tuần. P15 nghiệm thu thêm hai phase này.

## 8. Rủi ro và giới hạn

| Rủi ro | Khả năng × tác động | Giảm thiểu |
|---|---|---|
| Viền chữ mỏng (stroke 1–2 px, 188 layer trong bộ file) đậm hơn Photoshop, nguyên nhân chưa rõ | Chắc chắn × Thấp–Trung bình | Artist duyệt mẫu. Nếu không đạt thì điều tra thêm (distance field). Cách lùi cuối: artist xuất chữ có viền bằng Photoshop |
| Effect được vẽ trong layer cô lập rồi mới blend, nên blend mode riêng của effect (glow `screen`, shadow `multiply`) không trộn với nền phía sau | Trung bình × Thấp | Trong 8 file, effect đang bật chủ yếu là `normal`, nên chưa thấy ảnh hưởng. Nếu thấy lệch thì vẽ effect ngay trên nền thay vì trong layer cô lập |
| Effect chưa kiểm (inner shadow, bevel, satin, pattern overlay, adjustment, clipping, group effect) xuất hiện ở file sau này | Thấp (hiện 0–5 layer cả bộ) × Trung bình | Manifest ghi effect chưa vẽ. Kho hiện cảnh báo "Layer X có hiệu ứng chưa hỗ trợ" |
| @2x/@3x mờ vì phóng to | Chắc chắn × Trung bình | Ghi rõ trong panel. Tùy chọn xuất từ nguồn smart object |
| File độc hoặc khổng lồ làm hết RAM | Thấp × Cao | Tiến trình con, hàng đợi 1, kiểm kích thước khai báo, `totalMemoryLimit`, giới hạn upload |
| Dung lượng volume và backup | Trung bình × Trung bình | Chống trùng theo hash, PNG sinh ra để ngoài backup |
| Pháp lý định dạng | Thấp × Thấp | Đặc tả Adobe công khai (11/2019), ghi "provided for 3rd parties to read and write the Photoshop native file format". Không dùng logo hay tên Photoshop làm nhận diện. Không phải ý kiến pháp lý (https://www.adobe.com/devnet-apps/photoshop/fileformatashtml/) |
| Tài sản nội bộ | — | Kho on-prem, không gửi file ra dịch vụ ngoài |

## 9. Giới hạn của nghiên cứu này

- **Không có ảnh chuẩn để so ảnh xuất riêng từng layer.** Ảnh ghép Photoshop chỉ cho phép so cả màn hình hoặc so trong vùng. Chưa có PNG do "Export As" của Photoshop xuất cho cùng layer.
- **Chưa kiểm clipping, adjustment, group mask, inner shadow** trên file thật (không hiển thị trong 8 file).
- Thời gian ghép và xuất là của bản spike chưa tối ưu, chạy CPU trên macOS. Chưa đo trong container Linux, chưa đo CanvasKit WebGL ở trình duyệt.
- Chưa thử ag-psd trong trình duyệt hoặc Web Worker (thiết kế đề xuất cũng không cần).
- Hằng số glow chỉ chỉnh trên một file (F01).
- Effect blend mode khác `normal` so với nền phía sau chưa được kiểm riêng.

## 10. Cách tái hiện

Script giữ ở `/tmp/psd-spike/scripts`. Ảnh và số liệu ở `/tmp/psd-spike/out`: `README.txt`, `survey.jsonl`, `mapping.tsv` (chỉ ở máy, không đưa vào repo), một thư mục cho mỗi mã file. `node_modules` đã xóa; chạy lại thì cài lại:

```
cd /tmp/psd-spike && npm i ag-psd@34.2.8 canvaskit-wasm@0.42.0 sharp@0.35.6
node scripts/run-survey.mjs                 # khảo sát cấu trúc, mỗi file một tiến trình con, RAM đo bằng /usr/bin/time -l
node scripts/kind-breakdown.mjs             # effect và mask theo loại layer, loại file nguồn smart object
node scripts/render-export.mjs F42 10       # ghép, so với ảnh ghép Photoshop, xuất 10 layer/group
node scripts/so-scale.mjs F01 F03 F23 F33 F36 F42 F43 F48   # tỷ lệ nguồn smart object / kích thước đặt
node scripts/png-size.mjs F23 F42 F48     # dung lượng PNG mọi layer so với PSD
node scripts/stroke-check.mjs F42 860 1208 169 23   # đếm điểm ảnh tối của viền chữ, app so với Photoshop
```

Phép đo tổng hợp ở mục 2.1–2.2 chạy trong thư mục tạm cũ, đã xóa.
- **File mẫu** cho mục 2.1 do `writePsdBuffer` của ag-psd tạo, gồm:
  - group có opacity;
  - pixel layer `multiply` có mask, effect drop shadow, stroke và outer glow;
  - layer `clipping`;
  - text "Chơi ngay\nPLAY" có 2 style run (`BeVietnamPro-Bold`, `Inter-Regular`);
  - shape có `vectorMask`, `vectorFill`, `vectorStroke`;
  - adjustment `hue/saturation`;
  - thêm một bản PSB (`{psb: true}`).
- **Script đo cho mục 2.2:**

```js
// make-large.mjs: 4 layer 5000x5000 + 200 layer 128x128 + ảnh ghép, dữ liệu ngẫu nhiên (RLE không nén được), ra 372 MB
import { writePsdUint8Array } from 'ag-psd'; import { writeFileSync } from 'node:fs'; import { randomFillSync } from 'node:crypto';
const w = 5000, h = 5000;
const noise = (lw, lh) => { const d = new Uint8ClampedArray(lw * lh * 4); randomFillSync(d); for (let i = 3; i < d.length; i += 4) d[i] = 255; return { width: lw, height: lh, data: d }; };
const children = [];
for (let i = 0; i < 4; i++) children.push({ name: `Full ${i}`, top: 0, left: 0, right: w, bottom: h, imageData: noise(w, h), opacity: 0.5 });
const group = { name: 'Small assets', children: [] };
for (let i = 0; i < 200; i++) { const s = 128, x = (i * 97) % (w - s), y = (i * 53) % (h - s); group.children.push({ name: `icon_${i}`, top: y, left: x, right: x + s, bottom: y + s, imageData: noise(s, s) }); }
children.push(group);
writeFileSync(process.argv[2], writePsdUint8Array({ width: w, height: h, imageData: noise(w, h), children }));

// bench-read.mjs (chạy dưới /usr/bin/time -l): ag-psd đọc cấu trúc, rồi giải mã ảnh ghép và từng layer
import { readFileSync } from 'node:fs';
import { readPsd, getLayerImageData, getCompositeImageData, initializeCanvas } from 'ag-psd';
initializeCanvas(() => { throw new Error('no canvas'); }, (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }));
const psd = readPsd(readFileSync(process.argv[2]), { useRawData: true, useRawThumbnail: true });
getCompositeImageData(psd);
const walk = ls => ls.forEach(l => l.children ? walk(l.children) : getLayerImageData(l)); walk(psd.children);
// psd v4: new PSD(buf); psd.tree.descendants(); await psd.image.decode(); await node.image.decode() từng layer
// @webtoon/psd: Psd.parse(arrayBuffer); await psd.composite(); await layer.composite(false) từng layer

// bench-png.mjs: một layer 5000x5000 ra PNG (sharp, nén mức 6) và WebP 512 px
import sharp from 'sharp'; import { randomFillSync } from 'node:crypto';
const d = Buffer.alloc(5000 * 5000 * 4);
if (process.argv[2] === 'random') randomFillSync(d);
else for (let y = 0; y < 5000; y++) for (let x = 0; x < 5000; x++) { const i = (y * 5000 + x) * 4; d[i] = x * 255 / 5000; d[i + 1] = y * 255 / 5000; d[i + 2] = (x ^ y) & 255; d[i + 3] = Math.min(255, Math.hypot(x - 2500, y - 2500) / 10); }
const raw = { raw: { width: 5000, height: 5000, channels: 4 } };
await sharp(d, raw).png({ compressionLevel: 6 }).toBuffer();
await sharp(d, raw).resize(512, 512, { fit: 'inside' }).webp({ quality: 80 }).toBuffer();
```

## Câu hỏi còn mở

1. Team có thể xuất bằng Photoshop ("Export As") khoảng 10–20 layer của F36 hoặc F42 (có text stroke, glow, shadow, mask) làm ảnh chuẩn để nghiệm thu không?
2. Với trang mở PSD để export, chọn cách 1 (trang xem riêng, đề xuất) hay cách 2 (file thiết kế gồm layer ảnh khóa)?
3. Cần @2x/@3x nét thật (xuất từ nguồn smart object, khoảng 1,5–2 người-tuần) hay phóng to là đủ?
4. Tải lên trùng tên: chỉ "Thay thế" hoặc "Giữ cả hai" là đủ, hay cần lịch sử phiên bản ngay trong bản tối thiểu?
5. Xuất hàng loạt có cần giữ cây thư mục theo group không, hay để phẳng một cấp?
6. Giới hạn upload (đề xuất 1 GB) và RAM cho tiến trình xử lý PSD (đề xuất 2 GB) có phù hợp với máy chủ công ty không?
7. Có đồng ý để PNG sinh ra ngoài backup, chỉ backup file gốc không?
