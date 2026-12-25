---
title: "Phase 18: PSD tự đồng bộ giữa kho và máy mọi người"
status: review
effort: 4pw
depends_on: [phase-02, phase-16, phase-17]
---

# Phase 18: PSD tự đồng bộ giữa kho và máy mọi người

## Context

Team vẽ bằng Photoshop và chuyền file cho nhau. Người dùng chốt ngày 2026-12-25: web chỉ là **cầu nối giữa các máy**. App chuyển đúng từng byte của file mà Photoshop lưu.

Luồng chính:

1. A vẽ xong, tải PSD lên kho.
2. B lấy file từ kho về máy, sửa trong Photoshop, bấm Save.
3. Kho tự có bản mới.
4. File gốc trên máy A tự cập nhật.

Cách làm: trình duyệt giữ quyền vào file trên máy bằng File System Access API (Chrome, Edge). Không cần cài thêm gì, không cần plugin Photoshop.

Ngoài phạm vi, theo quyết định của người dùng: sửa PSD trên kho, bộ ghi `.psd`, script Photoshop. Chế độ sắp xếp tạm để export ở trang PSD (P17) giữ nguyên.

Điều quyết định thiết kế:

- Photoshop không tự nạp file đã đổi trên ổ đĩa. Người đang mở bản cũ mà bấm Save thì nội dung cũ đè lên bản mới, trong khi hash gốc trên máy vẫn khớp với kho. Chỉ so hash thì không phát hiện được.
- Vì vậy server so dữ liệu layer của bản vừa lưu với bản đang dùng và với những bản mà app đã ghi đè trên máy đó. Không chắc thì coi là Conflict: giữ cả hai và hỏi.

## Requirements

- [x] **Edit in Photoshop:** lưu bản mới nhất vào thư mục làm việc (chọn một lần, giữ cây thư mục của kho), nối luôn, và nói rõ tên file cùng thư mục.
- [x] **Save lên kho:** phát hiện file đổi, chờ ghi xong, tính hash, tải lên theo phần, tạo phiên bản mới của đúng PSD đó. Chịu được cách ghi qua file tạm rồi đổi tên, xóa rồi tạo lại, và ghi dở.
- [x] **Kho xuống máy:** chỉ ghi khi file trên máy vẫn là bản đã đồng bộ và bản đó còn trong lịch sử của kho. Đọc lại và so SHA-256 sau khi ghi. Lỗi giữa chừng thì file cũ còn nguyên. File do app vừa ghi không bị coi là người dùng sửa.
- [x] **Conflict:** giữ cả hai phiên bản, hiện hai ảnh để chọn, báo cho cả hai người.
- [x] **"… is editing"** hiện realtime cho cả team. Có cảnh báo, **Edit anyway**, **Done editing**, tự hết hạn khi không Save.
- [x] **Thông báo** khi có bản mới và khi file trên máy vừa được cập nhật, kèm lời nhắc đóng rồi mở lại trong Photoshop.
- [x] **Phiên bản:** ai, lúc nào, từ đâu. Xem ảnh, tải về, khôi phục. Số bản và thời gian giữ cấu hình được.
- [x] **Nối lúc tải lên** (kéo thả hoặc nút Upload), nối với PSD đã có, nối cả thư mục. Firefox và Safari tải lên như cũ và nói rõ là không nối được.
- [x] **Reconnect:** đổi địa chỉ app thì chọn một thư mục, app nối lại hàng loạt theo tên và SHA-256.
- [x] Chạy trên mọi trang của app, mỗi lúc chỉ một tab làm việc. Không ai thấy đường dẫn của người khác.
- [x] File thiết kế đã lấy layer từ PSD giữ nguyên khi PSD có bản mới.

## Files / modules sở hữu

- `apps/web/src/features/psd-sync/**`: nối file, đồng bộ, các hộp thoại.
- `apps/server/src/modules/psd-library/{versions,team,tables}.ts`: phiên bản, người đang sửa, liên kết, thông báo.
- `apps/server/src/db/migrations/0004_psd_versions.sql`.
- `packages/engine/io/psd/src/lineage.ts`: nhận ra bản vừa lưu được sửa từ bản nào.
- Sửa thêm: `psd-library/**` và `psd-viewer/**` ở web (nút, menu, panel), `service.ts` và `routes.ts` của kho PSD.

## Implementation steps

1. Bảng phiên bản, liên kết, người đang sửa, thông báo. PSD đang có thành phiên bản 1. Khóa theo hash để dọn dẹp không xóa nội dung đang được dùng lại.
2. API lưu phiên bản với `base` (bản mà file trên máy dựa vào) và `older` (những bản app đã ghi đè trên máy đó). Server quyết định bản nào là bản đang dùng trong một transaction. Bản không khớp được giữ lại như phiên bản phụ.
3. So layer theo số định danh mà Photoshop đặt cho từng layer, trong tiến trình riêng như lúc xử lý PSD.
4. Phần đồng bộ một file ở web: đọc ổn định, hash, tải lên, tải về, ghi. Trước khi ghi có một dòng nhật ký trong IndexedDB để biết việc ghi bị ngắt ở đâu.
5. Phần quản lý mọi file: Web Locks chọn một tab, `FileSystemObserver` khi có, nếu không thì so ngày sửa và kích thước.
6. Hộp thoại, trạng thái, thông báo.
7. Tài liệu cho người dùng trong `docs/demo.md`, cho người vận hành trong `infra/README.md`.

## Verification

- **Hai người, cả vòng:** A tải lên, B lấy về, B lưu, file của A có SHA-256 trùng file B lưu (Playwright, Chromium).
- **Cách ghi file:** qua file tạm rồi đổi tên, xóa rồi tạo lại, ghi từng phần. Chạy trên file thật ở ổ đĩa cho chiều máy lên kho.
- **Conflict:** lưu từ bản cũ, hai người cùng lưu, mất mạng giữa chừng. Mọi bản đều còn trong lịch sử.
- **Sự cố:** ghi bị ngắt, mất quyền, file đổi tên hoặc bị xóa, hai tab, đổi địa chỉ, PSD chưa xử lý xong, file 156 MB.
- **Trình duyệt khác:** Firefox và WebKit tải lên như cũ, có phiên bản và khôi phục.
- **Nơi lưu trữ:** cùng bộ test với ổ đĩa và với S3 (MinIO).
- **Tay, cần người:** Photoshop thật với Chrome thật. Lấy file về, Save, Save tiếp, Save từ bản cũ; hộp hỏi quyền của Chrome và **Allow on every visit**.

## Acceptance criteria

- Hai người chuyền một PSD qua lại mà không tự tải lên hay tải xuống lần nào sau lần nối đầu, và file hai bên trùng từng byte.
- Không có cách nào làm mất một bản mà ai đó đã Save, khi bản đó đã lên tới kho hoặc còn trên máy.
- Bộ e2e cũ vẫn qua trên Chromium, Firefox và WebKit.

## Risks

| Rủi ro | Khả năng × tác động | Giảm thiểu |
|---|---|---|
| Cách nhận ra bản cũ dựa trên dữ liệu layer, chưa thử với các lần Save liên tiếp của Photoshop thật | Trung bình × Trung bình | Không chắc thì hỏi và giữ cả hai. Thử tay trước khi cho cả team dùng |
| File không có layer hoặc 16 bit luôn bị hỏi sau khi app vừa cập nhật file trên máy | Chắc chắn × Thấp | Chấp nhận. Chỉ xảy ra khi Save ngay sau một lần cập nhật |
| Giữa lần kiểm cuối và lúc trình duyệt thay file còn một khoảng rất ngắn, một lần Save rơi đúng vào đó có thể bị đè | Rất thấp × Cao | Kiểm hash ngay trước khi đóng file. API của trình duyệt không cho khóa file với chương trình khác |
| Phiên bản làm kho và bản sao lưu lớn nhanh | Cao × Trung bình | `PSD_VERSIONS_KEEP`, `PSD_VERSIONS_DAYS` |
| App phải đang mở ở một tab | Chắc chắn × Trung bình | Nói rõ trong hộp thoại. Mở lại thì tự bắt kịp |

## Rollback

Migration chỉ thêm bảng và một cột, không đổi dữ liệu cũ. Revert commit thì app cũ chạy tiếp với bản mới nhất của mỗi PSD. File trên máy mọi người không bị đụng tới. Nội dung của các phiên bản cũ còn trong nơi lưu trữ cho tới khi được dọn tay.
