---
title: "Phase 07: Text"
status: todo
effort: 14pw
depends_on: [phase-04]
---

# Phase 07: Text

## Context

Text dùng Paragraph của CanvasKit (HarfBuzz shaping, ICU line break) qua interface `TextShaper` (`architecture.md` mục 5). Nội dung là `LoroText` có mark cho style run, nên hai người gõ cùng một text vẫn merge theo ký tự. Font tự host, không gọi CDN (`architecture.md` mục 8).

## Requirements

- [ ] Tool Text T: click tạo auto width, kéo tạo fixed. Chế độ auto width, auto height, fixed, truncate.
- [ ] Sửa text trực tiếp trên canvas: caret, chọn bằng chuột/phím, copy/paste text, IME (tiếng Việt Telex/VNI, CJK), RTL, emoji.
- [ ] Style theo đoạn ký tự: font, weight, size, line height, letter spacing, paragraph spacing, case, decoration, màu (dùng paint của P04).
- [ ] OpenType features (liga, tnum, ss01…) và trục variable font.
- [ ] List có dấu đầu dòng và đánh số, thụt lề. Link.
- [ ] Menu Text: căn trái/giữa/phải/đều, căn dọc trên/giữa/dưới.
- [ ] Text on path.
- [ ] Font: bộ mặc định trong image (Inter, Be Vietnam Pro, Noto Sans, Noto Color Emoji), font admin chép vào thư mục `fonts` trên server (server liệt kê qua API), font local trên Chromium qua `queryLocalFonts`. Font thiếu thì hiện cảnh báo và thay bằng font fallback.

## Files / modules sở hữu

- `packages/engine/text/**`, `packages/renderer/canvaskit/text/**`.
- `apps/web/src/features/text/**`, `apps/server/src/modules/fonts/**`.

## Implementation steps

1. `TextShaper` trên CanvasKit: `TypefaceFontProvider` nạp font theo nhu cầu, `ParagraphBuilder`, `getGlyphPositionAtCoordinate` và `getRectsForRange` cho caret/selection, `unresolvedCodepoints` để nạp font fallback (Noto các hệ chữ, Noto Color Emoji).
2. Nhập liệu: một `<textarea>` ẩn đặt tại vị trí caret nhận phím và sự kiện `compositionstart/update/end`, đồng bộ vào `LoroText`. Hiện chuỗi đang soạn (composition) có gạch chân.
3. List: tự dựng marker và thụt lề trên Paragraph (Paragraph không có list sẵn).
4. Text on path: đặt glyph dọc path. `TextBlob.MakeOnPath` dùng được cho trường hợp đơn giản. Trường hợp nhiều style thì tự đặt glyph theo vị trí lấy từ `getShapedLines`.
5. Font registry: server quét thư mục `fonts`, trả danh sách family/style, client tải font khi cần. `queryLocalFonts` chỉ gọi sau thao tác người dùng (MDN: API thử nghiệm, chỉ secure context, cần quyền `local-fonts`).
6. Đo text cho auto layout (P09) qua cùng `TextShaper`, cache theo (nội dung, style, width).

## Verification

- Golden: đoạn tiếng Việt có dấu chồng (ví dụ "Người Việt ưu tiên chất lượng"), tiếng Ả Rập RTL, CJK, emoji, ligature, variable font ở nhiều trục.
- Playwright: gõ tiếng Việt bằng sự kiện composition trên Chromium, Firefox, WebKit, kết quả đúng ký tự. Hai người gõ cùng text node, kết quả chứa đủ ký tự của cả hai.
- Unit: caret di chuyển đúng qua grapheme cluster (emoji ghép, dấu tổ hợp).
- Unit: font thiếu sinh cảnh báo và fallback, không vỡ layout.

## Acceptance criteria

- Text của màn hình mẫu AC1 hiển thị đúng font và xuống dòng giống bản gốc.
- Mọi mục P07 trong bảng phủ tính năng hoạt động trên bốn trình duyệt (AC6, AC7).

## Risks

| Rủi ro | Khả năng × tác động | Giảm thiểu |
|---|---|---|
| IME khác nhau giữa trình duyệt, nhất là Safari | Cao × Cao | Test composition trên cả ba engine từ tuần đầu. Không tự xử lý phím khi đang composition |
| Font local không có trên Firefox/Safari | Chắc chắn × Thấp | Font admin chép lên server dùng được ở mọi trình duyệt |
| Paragraph thiếu tính năng cần (list, text on path nhiều style) | Trung bình × Trung bình | Tự dựng trên glyph position, đã tính vào ước lượng |

## Rollback

Không đổi định dạng. Revert commit. Thư mục `fonts` trên server giữ nguyên.
