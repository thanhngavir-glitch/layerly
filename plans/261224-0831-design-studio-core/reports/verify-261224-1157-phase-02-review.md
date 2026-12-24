# Kiểm tra Phase 02 (server, đăng nhập, sync, triển khai)

Ngày: 2026-12-24. Code do GPT-6.3-Astra viết. Phiên điều phối chạy lại toàn bộ kiểm tra và đọc mã nguồn.

## Kết luận

**Chưa đạt, cần sửa 6 lỗi.** Install, lint, typecheck, 37 test và build đều qua khi chạy lại trên Postgres 17 cục bộ (cổng 5433, đã dừng sau khi chạy). Phần cốt lõi của đăng nhập làm đúng:
- Kiểm hostname rồi so vân tay chứng chỉ trước khi gửi mật khẩu.
- Không gửi MAIL FROM, có QUIT.
- Session chỉ lưu SHA-256 của token, cookie HttpOnly/Secure/Lax.
- Ack chỉ gửi sau khi ghi Postgres.
- Viewer bị chặn ngay tại socket.
- Không có fingerprint, domain hay host thật trong code.

Tuy vậy, đọc code thấy 6 lỗi mà test hiện tại không bắt được. Bốn lỗi đầu có thể làm mất dữ liệu hoặc treo đăng nhập.

## Lỗi cần sửa

1. **Mở phòng bị race, sinh hai phòng cho cùng một file.** `RoomManager.open` chạy các truy vấn DB (await) rồi mới `rooms.set`. Hai người mở cùng file gần như cùng lúc sẽ tạo ra hai `DocumentStore` riêng. Mỗi người chỉ thấy thay đổi của nhóm mình, và snapshot của phòng này có thể đè lên phòng kia. Cách sửa: cache promise mở phòng theo `fileId`.

2. **Kết nối lại có update chưa ack thì bị server đóng socket, lặp mãi.** Khi `onopen`, client gửi `join` rồi gửi ngay các update chưa ack. Server xử lý từng message bằng handler async song song; `join` còn đang chờ DB thì `update` đã tới, lúc đó `client` vẫn là `undefined`, server đóng socket với lý do `join required`. Client kết nối lại và lặp lại đúng như vậy. Các sửa đổi lúc mất mạng không bao giờ lên được server. Test hiện tại chỉ dùng socket giả nên không thấy. Cách sửa:
   - Server xử lý message của mỗi socket tuần tự (chuỗi promise).
   - Client chỉ gửi pending sau khi nhận `welcome`.
   - Thêm test tích hợp qua server thật: mất mạng, sửa, kết nối lại, update lên được server.

3. **Snapshot lỗi thì phòng mở ra rỗng một cách im lặng.** Trong `open()`, nếu đọc hoặc giải nén snapshot lỗi thì `catch` tạo một `DocumentStore` rỗng. Các update cũ hơn snapshot đã bị xóa khỏi `doc_updates`, nên file coi như mất hết dữ liệu. Lần nén snapshot sau còn ghi đè trạng thái rỗng này. Cách sửa:
   - Thử lần lượt các snapshot cũ hơn.
   - Nếu không còn snapshot nào đọc được thì từ chối mở phòng, báo lỗi rõ và ghi log mức error.
   - Ghi snapshot an toàn: ghi file tạm, fsync, rename, rồi mới insert DB và xóa update.
   - Plan yêu cầu chỉ xóa snapshot cũ sau 24 giờ. Hiện snapshot cũ không bao giờ bị xóa: cần làm đúng yêu cầu này.

4. **Probe SMTP có thể treo vô hạn.** Code gọi `plain.setTimeout(10_000)` nhưng không có handler cho sự kiện `timeout`. Khi đó socket không tự đóng, nên `readLine` không bao giờ trả về và request đăng nhập treo mãi. Lỗi này xảy ra khi mail server chậm hoặc bị tường lửa nuốt gói. Cách sửa: xử lý `timeout` (destroy kèm lỗi) cho cả socket thường lẫn socket TLS, đặt deadline tổng 10 giây, và có test với server giả im lặng.

5. **Rate limit bị vượt qua bằng nhiều request song song.** `isBlocked` được kiểm tra trước, rồi mới chờ probe SMTP. Lần sai chỉ được ghi sau khi probe xong. Gửi 50 request song song với cùng email thì cả 50 đều tới được mail server. Hậu quả: có thể dò mật khẩu mail, và có thể làm mail server khóa hộp thư của nhân viên. Cách sửa:
   - Tính cả các lần đang chạy dở (đếm trước khi probe, hoàn lại nếu đăng nhập đúng).
   - Hoặc chỉ cho một probe chạy cùng lúc cho mỗi email.
   - Có test gửi song song.

6. **Lỗi kết nối mail server cũng bị tính là "lần sai".** Khi mail server sập hoặc timeout, `recordFailure` vẫn chạy. Mail server chập chờn vài lần là mọi người bị khóa đăng nhập 15 phút dù nhập đúng mật khẩu. Cách sửa: chỉ đếm `invalid-password` theo email. Lỗi hạ tầng không đếm theo email, có thể đếm riêng theo IP.

## Góp ý nhỏ (không chặn)

- WebSocket `/sync` không kiểm header `Origin`. Cookie SameSite=Lax đã chặn phần lớn trường hợp, nhưng nên kiểm `Origin` khớp host của app để phòng thủ thêm.
- `migrate()` gọi `toJSON()` (zod parse toàn bộ tài liệu) mỗi lần mở phòng, khoảng 0,6 giây với 10.000 node. Chấp nhận được, nhưng có thể chỉ đọc `meta.schemaVersion`.
- Dockerfile và Compose chưa build thật, vì máy chưa có Docker. Phải kiểm khi cài lên server công ty.
- Độ trễ chỉ mới đo qua localhost (p50 1 ms, p95 6 ms). Chưa đo trong LAN.

## Kiểm tra lại (13:35, 2026-12-24)

**Đạt.** Phiên điều phối chạy lại `lint`, `typecheck`, `test` (44 test, trong đó server có 21) và `build` trên Postgres 17 cục bộ. Tất cả đều qua. Postgres đã được dừng sau khi chạy. Đối chiếu code của từng lỗi:

1. **Mở phòng:** cache promise `opening` theo fileId.
2. **Thứ tự message:** server xử lý message của mỗi socket qua chuỗi promise. Mỗi message có try/catch riêng nên một message lỗi không làm gãy cả chuỗi. Client chỉ gửi pending và presence sau khi nhận `welcome`.
3. **Snapshot:** thử lần lượt từ snapshot mới nhất về cũ hơn. Không đọc được snapshot nào thì từ chối mở phòng. Ghi file tạm, fsync rồi rename. Chỉ xóa update tới `updateId` nhỏ nhất trong các snapshot còn giữ, nên vẫn khôi phục được từ snapshot cũ. Snapshot cũ được xóa sau thời gian giữ cấu hình được.
4. **SMTP:** có deadline tổng và trả về lý do `timeout`.
5. **Rate limit:** tính cả các lần đang chạy (`inFlight`).
6. **Lỗi hạ tầng:** không bị trừ vào quota theo email.

Hai góp ý nhỏ cũng đã làm: kiểm `APP_ORIGIN` cho WebSocket, và `migrate()` chỉ đọc `meta.schemaVersion`.

Theo Astra, mỗi test hồi quy đều đã fail trước khi sửa. Phiên điều phối không chạy lại code cũ để xác nhận điều này.

**Còn lại, không chặn:**
- Chưa build Docker image thật.
- Độ trễ mới đo trên localhost (p50 0,86 ms, p95 6,27 ms).
- Bundle web hơn 500 KB.
