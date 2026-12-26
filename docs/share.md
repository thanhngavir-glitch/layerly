# Cho cả team dùng chung từ một máy Mac

Lệnh này chạy bản thật của app trên máy của bạn để đồng nghiệp trong cùng mạng mở được. Nó không có tài khoản mẫu, không tự đăng nhập và không dùng chung dữ liệu với demo.

## Chạy

Cần cài một lần: `brew install postgresql@17`. Sau đó, từ thư mục gốc repository:

```bash
caffeinate -i pnpm share
```

`caffeinate -i` giữ cho máy không tự ngủ. Terminal in ra địa chỉ cho team, link mời và mã mời.

1. **Mở link mời trước và tự đăng ký.** Tài khoản đầu tiên là admin. Trên chính máy chạy app cũng có thể mở `https://127.0.0.1:4422`.
2. Gửi link mời cho đồng nghiệp. Mã mời được điền sẵn trong link; ai có mã đều tạo được tài khoản, nên chỉ gửi cho người trong team.
3. Mở trang **Accounts** và chọn vai trò cho từng người khi họ đã đăng ký. Người mới là **Art**: vẽ và lưu PSD được, trả lời góp ý được, nhưng không mở góp ý mới. Bảng đầy đủ nằm trong [demo.md](demo.md#vai-trò).
4. Lần đầu mở, trình duyệt cảnh báo chứng chỉ vì chứng chỉ do chính máy bạn tạo. Chọn **Advanced** rồi **Proceed** (Safari: **Show Details** rồi **visit this website**).

Nếu macOS hỏi có cho `node` nhận kết nối không, chọn **Allow**.

Nút **Share** trong file có hai link, đều dùng đúng địa chỉ của máy bạn trong mạng:

- **Invite someone new** cho người chưa có tài khoản. Link này kèm mã mời, đăng ký xong thì vào thẳng file. Chỉ admin thấy link; người khác được nhắc hỏi admin.
- **For people with an account** cho người đã có tài khoản. Link này giống link trên thanh địa chỉ và không cho người mới vào.

Muốn mời người vào app mà chưa cần mở file nào, admin bấm **Copy invite link** ở trang **Accounts**.

## Cần nhớ

- App chỉ chạy khi máy đang mở, không ngủ, ở cùng mạng với mọi người và terminal còn mở. Gập máy là mọi người mất kết nối; khi có lại, app tự nối và gửi tiếp phần chưa lưu.
- Khi máy đổi mạng, app tự tạo chứng chỉ mới, chạy lại và in địa chỉ mới. Link cũ dùng IP cũ sẽ không mở được; địa chỉ `.local` thì không đổi.
- Ai có tài khoản và có link đều mở và sửa được file thiết kế.
- Kho PSD dùng chung cho cả team: ai có tài khoản đều xem và tải về được; mọi vai trò trừ Dev đều tải lên, thay và xóa được file trong đó. Mỗi lần thay đều giữ bản cũ để khôi phục. Mở PSD thành file thiết kế thì sửa được ngay trên web rồi lưu lại vào PSD; muốn sửa chữ thì máy này phải có font của PSD, xem [infra/README.md](../infra/README.md#font-để-sửa-chữ-trong-psd). Cách dùng, kể cả cách để file trên máy mỗi người tự cập nhật, nằm trong [demo.md](demo.md#kho-psd).
- Trình duyệt nhớ file PSD đã nối theo địa chỉ của app. Khi địa chỉ đổi, mỗi người mở **Files on this computer**, bấm **Reconnect** và chọn lại thư mục một lần.

## Khi nâng cấp từ bản chưa có vai trò

Admin vẫn là admin. Mọi tài khoản khác thành **Art**, nên họ chưa mở được góp ý mới cho tới khi admin chọn vai trò ở trang **Accounts**. Việc này không đụng tới file, phiên bản hay file đã nối trên máy mọi người.

## Các lệnh khác

| Việc | Lệnh |
|---|---|
| Tắt (dữ liệu vẫn còn) | `Ctrl+C` hoặc `pnpm share:stop` |
| Đổi mã mời, mã cũ hết hiệu lực | `pnpm share:code` |
| Sao lưu khi đang chạy | `pnpm share:backup` |

Người đã có tài khoản không bị ảnh hưởng khi đổi mã mời.

## Dữ liệu và sao lưu

Mọi thứ nằm trong `~/.design-studio/share/`: database, ảnh và file PSD đã tải lên, mã mời, chứng chỉ, log. Đừng xóa thư mục này. `pnpm share:backup` lưu vào `backups/` ở trong đó và giữ 3 bản gần nhất (đổi bằng `BACKUPS_KEEP`); hãy chép sang ổ đĩa khác để không mất cùng máy. App cũng tự sao lưu trước khi một bản mới thay đổi cấu trúc database.

Khi file ở trên ổ đĩa, mỗi bản sao lưu có `database.dump` và `files.tar`; khi dùng S3 thì xem [storage.md](storage.md#sao-lưu-và-khôi-phục-khi-dùng-s3). `files.tar` gồm file PSD gốc và mọi ảnh trong file thiết kế, kể cả ảnh lấy từ PSD. Ảnh xem trước và ảnh layer của kho PSD không nằm trong đó vì app tự tạo lại từ file gốc. Kho PSD lớn làm mỗi bản sao lưu lớn theo, vì bản nào cũng chứa đủ mọi file và cả các phiên bản cũ của PSD; hãy để ý dung lượng ổ đĩa. Muốn nhẹ bớt, người phụ trách chọn phiên bản cần giữ ở **Reviews**, tab **Waiting for a pick**; xem [demo.md](demo.md#kho-psd). Cách khôi phục nằm trong [infra/README.md](../infra/README.md#backup-và-restore).

App dùng cổng 4422, database dùng cổng 5533 và chỉ nghe trên chính máy này. Đổi bằng `SHARE_PORT` và `SHARE_POSTGRES_PORT`; đổi thư mục dữ liệu bằng `SHARE_DIR`.

Cấu hình riêng của bản này nằm trong file `.env` ở cùng thư mục, quyền 600, được tạo ở lần chạy đầu. Đặt ở đó địa chỉ công khai hoặc nơi để file trên S3; sửa xong thì chạy lại `pnpm share`. File `.env` ở gốc repository không ảnh hưởng tới bản này. Cách chuyển dữ liệu sang S3 nằm trong [storage.md](storage.md#chuyển-bản-đang-có-người-dùng-sang-s3).

## Dùng ngoài văn phòng

`pnpm share` không tự mở app ra Internet. Muốn người ở mạng khác vào được, bạn cần tự đặt một reverse proxy hoặc tunnel chạy **trên cùng máy này**, trỏ tới `https://localhost:4422`, rồi đặt hai biến này trong `.env` của bản chia sẻ và chạy lại:

```bash
PUBLIC_ORIGIN=https://design.example.com
TRUST_PROXY=1
```

- `PUBLIC_ORIGIN` là địa chỉ công khai mọi người mở. Link mời và link Share sẽ dùng địa chỉ này. Thiếu nó, app từ chối các thay đổi gửi từ địa chỉ đó.
- `TRUST_PROXY=1` để giới hạn đăng nhập tính theo từng khách. Chỉ bật khi thật sự có proxy đứng trước.
- **Bắt buộc phải có mã mời.** `pnpm share` luôn bật mã mời; đừng đăng mã ở nơi công khai và đổi mã khi team đã vào đủ.
- Proxy phải chuyển tiếp WebSocket và chấp nhận chứng chỉ tự ký của `localhost`.
- File lớn được gửi theo từng phần 32 MB, nên giới hạn 100 MB mỗi request của nhiều proxy không gây trở ngại.

Phần này mới được kiểm bằng test với một proxy giả lập trên máy, chưa thử với một dịch vụ tunnel thật.
