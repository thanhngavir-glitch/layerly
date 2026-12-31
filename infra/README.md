# Vận hành Layerly

## Cài đặt

Trên máy chủ có Docker Engine và Compose plugin, sao chép `infra/.env.example` thành `infra/.env`, điền `POSTGRES_PASSWORD` và `APP_ORIGIN`, tạo chứng chỉ HTTPS cho app, rồi chạy `docker compose -f infra/docker-compose.yml up -d --build`. App phục vụ HTTPS ở cổng `APP_PORT` và kiểm tra `GET /healthz`.

Server dừng ngay với tên biến bị thiếu hoặc sai, và không in giá trị. Biến bắt buộc ở production:

| Biến | Khi nào |
|---|---|
| `DATABASE_URL` | luôn luôn. Compose tự ghép từ `POSTGRES_PASSWORD` nếu để trống |
| `POSTGRES_PASSWORD` | khi dùng PostgreSQL của Compose |
| `TLS_CERT_FILE`, `TLS_KEY_FILE` | luôn luôn |
| `STORAGE_DRIVER=s3`, `S3_BUCKET` | khi để file trên S3. Thêm `S3_ENDPOINT` nếu không phải AWS, và hai biến khóa nếu máy không có sẵn credential |
| `SIGNUP_CODE`, `PUBLIC_ORIGIN` | khi app mở ra Internet |

`TLS_CERT_FILE` và `TLS_KEY_FILE` là đường dẫn trong container. Hai file được mount read-only qua service `app`. App từ chối khởi động ở production nếu thiếu chúng.

`LOGIN_EMAIL_MAX`, `LOGIN_IP_MAX` và `LOGIN_WINDOW_MINUTES` đặt giới hạn đăng nhập. `SNAPSHOT_RETENTION_HOURS` mặc định là 24 giờ.

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `APP_ORIGIN` | trống | Địa chỉ mở app, có thể nhiều địa chỉ cách nhau bằng dấu phẩy. Khi có giá trị, websocket `/sync` và mọi request thay đổi dữ liệu chỉ nhận Origin nằm trong `APP_ORIGIN` và `PUBLIC_ORIGIN`. |
| `PUBLIC_ORIGIN` | trống | Địa chỉ công khai khi app đứng sau proxy hoặc tunnel. Link Share dùng địa chỉ đầu tiên ở đây, nếu trống thì dùng địa chỉ đầu của `APP_ORIGIN`. |
| `SIGNUP_CODE` | trống | Mã mời, ít nhất 8 ký tự. Khi có giá trị, mọi người đăng ký đều phải nhập đúng, kể cả người đầu tiên. Bắt buộc đặt nếu app mở ra Internet. |
| `TRUST_PROXY` | `false` | Bật khi có proxy chạy trên cùng máy và nối tới app qua localhost, để giới hạn đăng nhập tính theo IP thật của khách. App chỉ tin `X-Forwarded-*` từ localhost. Với Docker Compose, proxy ở ngoài container không phải là localhost nên giá trị này chưa có tác dụng. |
| `MAX_IMAGE_MB` | `100` | Kích thước lớn nhất của một ảnh đặt lên canvas. |
| `VTC_SSO_BASE_URL`, `VTC_SSO_SERVICE_ID`, `VTC_SSO_PRIVATE_KEY` | trống | Đăng nhập bằng VTC. Đặt cả ba hoặc để trống cả ba. Cần thêm `PUBLIC_ORIGIN` hoặc `APP_ORIGIN`, là địa chỉ để SSO đưa người dùng quay về. Địa chỉ `http` chỉ được chấp nhận cho `localhost` và `127.0.0.1`. |
| `PLUGIN_KEY_SECRET` | trống | Mã hóa khóa của Plane trong database. 64 chữ số hex, tạo bằng `openssl rand -hex 32`. Để trống thì app chạy bình thường nhưng không nối được Plane. Giá trị khác 64 chữ số hex làm server dừng. Khi mất hoặc đổi giá trị này, admin phải nối lại Plane ở trang **Plugins**. |

## Tài khoản

Đăng ký và đăng nhập dùng mật khẩu ứng dụng. `ALLOWED_EMAIL_DOMAINS` là tùy chọn và `ALLOW_SIGNUP` mặc định bật.

Người đầu tiên đăng ký hoặc đăng nhập bằng VTC là admin, khi app chưa có admin nào. Người vào sau là Art cho tới khi admin chọn vai trò khác (Admin, Boss, Lead, Dev, Art) ở trang **Accounts**; [docs/demo.md](../docs/demo.md#vai-trò) ghi mỗi vai trò làm được gì. Khi không còn admin nào vào được, chạy `docker compose -f infra/docker-compose.yml exec app node apps/server/dist/admin-create.js <email>`, hoặc `pnpm admin:create <email>` trên máy dev. Lệnh này cấp quyền admin cho email đó, tạo tài khoản nếu chưa có, rồi in một link đặt mật khẩu dùng một lần. Lệnh trên máy dev có test; lệnh trong container chưa chạy thử vì chưa build được image.

## Kho PSD

- `MAX_PSD_MB` (mặc định 1024) là dung lượng tối đa của một file PSD hoặc PSB.
- `PSD_MEMORY_MB` (mặc định 2048) là RAM tối đa cho tiến trình đọc và ghi PSD. Server xử lý mỗi lần một file trong tiến trình riêng và dừng tiến trình đó khi nó vượt mức này; chỉ file đang đọc bị lỗi.
- `APP_MEMORY_LIMIT` (mặc định `4g`) là giới hạn RAM của container `app`. Giá trị này phải lớn hơn `PSD_MEMORY_MB` cộng phần của server, nên tăng cả hai cùng lúc.
- `PSD_VERSIONS_KEEP` (mặc định 20) và `PSD_VERSIONS_DAYS` (mặc định 90): mỗi file PSD giữ bao nhiêu phiên bản và trong bao nhiêu ngày.
- `PSD_PICK_DAYS` (mặc định 3): khi có người chọn một phiên bản, các phiên bản khác còn được giữ bao nhiêu ngày. Đổi số này chỉ có tác dụng với những lần chọn sau.
- `PSD_EDIT_MINUTES` (mặc định 120): dấu "is editing" tự tắt sau bao nhiêu phút không có lần Save nào.
- `FONT_DIRS`: các thư mục font để vẽ lại chữ của PSD, xem [phần dưới](#font-để-sửa-chữ-trong-psd).

App tự dọn phiên bản cũ sau mỗi lần có bản mới và mỗi giờ một lần. Một phiên bản bị xóa khi nó quá số ngày, hoặc khi nó nằm ngoài số bản được giữ và đã hơn 24 giờ. Ba loại không bị xóa: phiên bản đang dùng; phiên bản còn góp ý chưa xong; và phiên bản mà file trên máy của ai đó vẫn đang giữ, miễn là máy đó còn mở app trong số ngày trên. Phiên bản chỉ còn góp ý đã xong thì bị xóa như thường, cùng các góp ý đó.

Khi có người chọn một phiên bản (**Pick this version**), mọi phiên bản khác có lúc đó bị xóa sau `PSD_PICK_DAYS` ngày, kể cả bản còn góp ý chưa xong và bản mà một máy đã nối vẫn đang giữ. Bản được chọn thì không bao giờ bị xóa. Phiên bản lưu sau đó, và mọi file chưa ai chọn, vẫn theo giới hạn ở trên. App chỉ nhớ mã SHA-256 của nội dung đã xóa, cùng một bản mô tả nhỏ về các layer nếu có máy đã nối file, để máy tắt lâu ngày không gửi lại bản cũ.

Nội dung chỉ bị xóa khỏi nơi lưu trữ khi không còn file hay phiên bản nào dùng nó, kể cả file trong thùng rác. App ghi lại việc cần xóa trước khi xóa, nên nếu bị tắt giữa chừng thì lần dọn sau làm tiếp. Mỗi phiên bản là một file PSD đầy đủ, nên file 150 MB với 20 phiên bản chiếm khoảng 3 GB.

### Lưu file thiết kế vào PSD

Mỗi PSD có một file thiết kế dùng chung; bảng `psd_designs` giữ mối nối đó. Khi có người bấm **Save to PSD**, server áp các thay đổi lên đúng phiên bản mà file thiết kế dựa vào, đọc lại kết quả để kiểm tra, rồi mới tạo phiên bản mới. Mỗi lần lưu một file, trong tiến trình riêng có cùng giới hạn RAM và thời gian như lúc xử lý PSD. Lúc lưu, tiến trình để tạm pixel của các layer đang hiện vào `DATA_DIR/derived` và xóa ngay sau đó. Chỗ trống cần có là tổng rộng × cao × 4 byte của từng layer đang hiện, nên file có hàng trăm layer lớn có thể cần nhiều GB. RAM thì không tăng theo số layer: một PSB 187 MB, 6000 × 6000 pixel, dùng nhiều nhất khoảng 1,4 GB và lưu trong hơn 20 giây. Lỗi giữa chừng thì kho và file thiết kế giữ nguyên.

Phiên bản mà file thiết kế đang dựa vào có thể bị xóa khỏi danh sách theo lịch ở trên, nhưng nội dung của nó còn được giữ cho tới khi file thiết kế chuyển sang bản khác hoặc bị xóa.

### Font để sửa chữ trong PSD

Server vẽ lại chữ bằng font cài trên máy chủ. `FONT_DIRS` là danh sách thư mục, cách nhau bằng dấu phẩy; app tìm cả trong thư mục con. Để trống thì:

- trên macOS, app dùng font của hệ thống và của tài khoản chạy server;
- trên hệ khác, kể cả container, chỉ có các font đi kèm app.

Trong container, gắn thư mục font vào `app` (ví dụ `- ./fonts:/fonts:ro` ở `volumes`) rồi đặt `FONT_DIRS=/fonts`. Khởi động lại app sau khi đổi biến này; thêm font vào thư mục đã có thì app tự thấy sau khoảng một phút. File font không bao giờ được gửi tới trình duyệt; mọi người chỉ nhận ảnh của chữ. Hãy chỉ thêm font mà team có giấy phép dùng trên máy chủ.

File gốc nằm trong `DATA_DIR/blobs`. Ảnh xem trước và PNG của layer nằm trong `DATA_DIR/derived/psd`, tạo lại được từ file gốc nên không có trong backup. Hai lệnh dưới đọc `DATABASE_URL` và `DATA_DIR` từ môi trường. Dừng app trước khi chạy, vì app cũng xử lý hàng đợi:

```sh
# Tạo lại toàn bộ ảnh, chạy sau khi restore hoặc sau khi nâng cấp phần vẽ PSD
pnpm psd:rebuild
# Xóa hẳn những file PSD đã bị xóa từ 30 ngày trước trở lên, cùng các phiên bản của chúng
pnpm psd:purge 30
```

File gốc chỉ bị xóa khỏi ổ đĩa khi không còn mục hay phiên bản nào dùng nó, kể cả của mục đã xóa. App không tự chạy `psd:purge`; nếu muốn dọn định kỳ thì đặt lịch cho lệnh này.

Nếu không chạy `psd:rebuild` sau khi restore hoặc nâng cấp, ảnh của một file được tạo lại khi có người mở file đó. Chưa chạy hai lệnh này trong container vì chưa build được image.

## Backup và restore

`backup.sh` chạy `pg_dump -Fc` trước rồi tar thư mục `DATA_DIR`. Mỗi thư mục backup giữ 14 bản gần nhất. Ảnh người dùng tải lên nằm trong `DATA_DIR/blobs/` và có trong backup. Thư mục `derived/` (phần upload dở dang và file sinh lại được) không được đưa vào.

```sh
DATABASE_URL='postgres://design_studio:...@localhost:5433/design_studio' DATA_DIR=/var/lib/design-studio BACKUP_DIR=/var/backups/design-studio ./infra/backup.sh
createdb design_studio_restore
pg_restore --clean --if-exists --dbname=design_studio_restore /var/backups/design-studio/<stamp>/database.dump
tar -xf /var/backups/design-studio/<stamp>/files.tar -C /var/lib/design-studio-restore
```

Lệnh trên dành cho `STORAGE_DRIVER=local`. Khi dùng S3, `backup.sh` cần thêm các biến `STORAGE_DRIVER` và `S3_*`, và một cách gọi lệnh của app. **Thiếu `STORAGE_DRIVER=s3` thì script chỉ sao lưu volume, mà volume lúc đó không có dữ liệu.**

```sh
STORAGE_DRIVER=s3 \
STORAGE_COMMAND='docker compose -f infra/docker-compose.yml exec -T app node apps/server/dist/storage-admin.js' \
DATABASE_URL='...' BACKUP_DIR=/var/backups/design-studio ./infra/backup.sh
```

Lệnh trong container đọc `S3_*` từ cấu hình của chính container. Cách khôi phục và chuyển dữ liệu nằm trong [docs/storage.md](../docs/storage.md). Đã test với MinIO bằng script chạy trực tiếp trên máy, chưa chạy trong container.

## Nâng cấp và rollback

Muốn chia sẻ nhanh từ một máy Mac trong văn phòng, không cần Docker, xem [docs/share.md](../docs/share.md).

Chạy backup trước mỗi nâng cấp, build image mới rồi `docker compose up -d`. Migration chạy khi app khởi động. Rollback là chạy lại tag image cũ. Nếu migration không tương thích ngược, restore dump gần nhất vào database mới trước khi trỏ app vào đó.

### Tự cập nhật

Mỗi commit trên `main` qua được test thì CI build image rồi đẩy lên GitHub Packages, với tag là mã commit và tag `main`. Trên máy chủ, `auto-update.sh` xem tag `main` 5 phút một lần, nên GitHub không cần gọi được vào máy chủ. Khi có bản mới, script:

1. sao lưu database vào `/var/lib/layerly/backups` (giữ 14 bản), và lên bucket nếu dùng S3. Sao lưu lỗi thì dừng, không đổi gì;
2. chạy image mới cho service `app`, không đụng tới PostgreSQL;
3. chờ app báo khỏe, tối đa 5 phút. Không khỏe thì chạy lại bản cũ, và không thử lại bản lỗi đó nữa.

Cài một lần, trên máy chủ Linux có systemd, khi app đang chạy bằng Compose của repo này:

```sh
git pull
echo 'UPDATE_IMAGE=ghcr.io/thanhngavir-glitch/layerly:main' >> infra/.env
sudo ./infra/auto-update.sh           # lần đầu chạy tay để xem kết quả
sudo ./infra/auto-update.sh install   # sau đó tự chạy
```

| Việc | Lệnh |
|---|---|
| Xem đã làm gì | `journalctl -u layerly-update` |
| Tạm dừng, ví dụ trước khi tự chạy lại một bản cũ | `sudo systemctl disable --now layerly-update.timer` |
| Thử lại bản đã lỗi | `sudo rm /var/lib/layerly/failed` |

- Ai merge được vào `main` thì đưa được code lên máy chủ. Hãy bảo vệ nhánh `main`.
- App khởi động lại khi cập nhật, nên mọi người mất kết nối trong lúc đó.
- Bản đang chạy có tên `layerly:current`, bản trước đó là `layerly:previous`. Khởi động lại bằng tay thì dùng `docker compose -f infra/docker-compose.yml up -d`, không thêm `--build`. Muốn về bản trước: tạm dừng timer, chạy `docker tag layerly:previous layerly:current`, rồi `up -d`.
- Chỉ image được cập nhật. Khi `infra/` có thay đổi, hoặc bản mới cần biến mới, phải `git pull` và sửa `infra/.env` trên máy chủ.
- Khi chạy lại bản cũ, script không restore database, để không mất những gì mọi người vừa làm. Nếu bản cũ không chạy được với database đã đổi, log ghi `THE APP IS DOWN` và phải restore bằng tay.
- Với `STORAGE_DRIVER=local`, bản sao lưu này chỉ có database, không có file. Vẫn cần chạy `backup.sh` định kỳ.

CI thử quy trình này bằng Docker thật ở mỗi pull request: bản tốt, bản hỏng, sao lưu lỗi, S3 bằng MinIO và timer (`scripts/ci-auto-update.sh`).
