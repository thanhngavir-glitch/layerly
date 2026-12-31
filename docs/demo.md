# Demo Layerly

Chạy một lệnh từ thư mục gốc repository

```bash
pnpm demo
```

Mở người 1 tại `http://localhost:4322/`, người 2 tại `http://localhost:4322/?as=2`, và tương tự tới người 5. Mỗi người có một vai trò, xem [Vai trò](#vai-trò). Chrome, Edge và Firefox không hiện cảnh báo chứng chỉ ở địa chỉ này. Hãy gõ đúng `http://localhost`; link `https://127.0.0.1:4322` của các bản trước không còn dùng được.

**Safari** không giữ phiên đăng nhập qua `http://localhost`, nên cần mở `https://localhost:4323/`. Safari sẽ cảnh báo chứng chỉ tự ký một lần: chọn **Show Details** rồi **visit this website**. Chứng chỉ chỉ dành cho máy dev và nằm trong `.dev-certs/` ngoài git.

Demo tự đăng nhập bằng tài khoản mẫu, từ `demo1@example.com` tới `demo5@example.com`. Mở bất kỳ trang nào khi chưa đăng nhập, kể cả link của một file, thì vào thẳng trang đó; thêm `?as=2` để vào bằng người 2. Các trang `/login`, `/signup` và `/reset-password` không tự đăng nhập. Sau khi **Log out**, tab đó giữ trạng thái đã thoát cho tới khi bạn mở lại trang `/`.

Muốn thử trang đăng nhập, dùng một trong năm email trên với mật khẩu mà `pnpm demo` in ra terminal; mỗi lần khởi động có mật khẩu mới. Người 1 là Admin và mở được trang **Accounts**. Đổi vai trò ở đó để thử cũng được: mỗi lần khởi động, demo đặt lại vai trò ban đầu. Đổi người nhanh bằng mục **Switch person** trong menu tài khoản. Hai tab trong cùng một trình duyệt dùng chung cookie, nên người thứ hai cần cửa sổ ẩn danh hoặc trình duyệt khác.

Đã có:

- **File:** tạo, mở, đổi tên, xóa (xóa là vĩnh viễn, chưa có thùng rác), ảnh thu nhỏ thật, nội dung mẫu trong file mới.
- **Recents:** tab **Recently viewed** nhớ theo tài khoản mọi file thiết kế và PSD bạn đã mở, kể cả file người khác gửi link; chuột phải > **Remove from recents** để bỏ khỏi danh sách. File của riêng bạn nằm ở tab **Your files**. Mỗi người có tối đa 300 file mở gần nhất.
- **Làm việc cùng nhau:** thay đổi, cursor và vùng chọn của người khác hiện ngay; trạng thái Saved/Saving/Offline.
- **Vẽ và sắp xếp:** Move/Hand/Scale, Frame/Section, Rectangle/Line/Arrow/Ellipse/Polygon/Star, resize, xoay, lật, căn lề, fill/stroke, khung cắt nội dung, group, Layers dạng cây có kéo thả, nhiều page, undo/redo, copy/paste.
- **Vẽ nhiều hình liên tiếp:** bấm đúp một công cụ vẽ trên thanh công cụ để khóa nó (nút hiện hình ổ khóa); `V`, `Esc` hoặc chọn công cụ khác thì mở khóa. Muốn luôn như vậy, bật **Preferences > Keep tool selected after use** (mặc định tắt, nhớ theo từng người trên máy đó). Text, Pen và Comment không theo cài đặt này.
- **Tìm chữ và layer:** bấm **Find text and layers** ở đầu panel trái hoặc `⌘F`. Tìm chữ trong text và tên layer trên mọi page, kể cả chữ trong instance và layer lấy từ PSD; không cần gõ dấu hay chữ hoa. `↑` `↓` để chọn, `Enter` và `⇧Enter` để đi tới kết quả sau và trước, `Esc` để đóng. Tìm theo tên page thì vẫn dùng kính lúp ở mục **Pages**.
- **Phóng to, thu nhỏ:** `⌘` + lăn chuột hoặc chụm hai ngón trên trackpad, cùng độ nhạy ở editor và trang PSD. Trong editor, bật **Preferences > Zoom with scroll wheel** thì lăn chuột không cần `⌘`.
- **Ảnh:** `⇧⌘K`, kéo thả hoặc dán PNG, JPG, WebP, GIF; chế độ Fill, Fit, Crop, Tile trong color picker.
- **Chữ:** phím `T`, gõ tiếng Việt, định dạng từng đoạn; font Inter, Be Vietnam Pro, Noto Sans và Noto Color Emoji được phục vụ từ chính app.
- **Copy chữ:** `⌘C` trên layer chữ (cả trong frame hoặc group, cả ở trang xem PSD) rồi dán ra chat, code hay Excel, mỗi chữ một dòng; dán trong Layerly vẫn ra layer. Menu chuột phải có **Copy text** và **Copy name**. Comment và tên, kích thước ở panel phải thì bôi đen để copy.
- **Pen và Pencil:** phím `P` và `⇧P`; `Enter` hoặc double-click vào hình để sửa từng điểm.
- **Comment:** phím `C` để ghim, trả lời, nhắc tên bằng `@`, resolve; `⇧C` để ẩn hoặc hiện. Góp ý đã xong thì mờ đi, nằm dưới góp ý chưa xong và ở cuối danh sách.
- **Link công khai hoặc riêng tư:** chủ file bấm **Share** trong file, hoặc **Share and access…** ở menu của file, rồi chọn **Public – anyone with the link** hoặc **Private – only you**. File mới là Public: ai có tài khoản và có link đều mở và sửa được. Với Private, chỉ chủ file mở được, kể cả admin cũng không; người đang mở bị ngắt ngay, thay đổi chưa kịp lưu nằm lại trong tab của họ, và file có hình ổ khóa ở trang file. File thiết kế mở từ PSD là của cả team nên luôn Public.
- **Export:** PNG, JPG, SVG, PDF trong panel Export hoặc `⇧⌘E`; `⇧⌘C` để copy thành PNG.
- **Component:** làm một lần, đặt nhiều nơi, sửa bản chính thì mọi nơi đổi theo; variants, property, thay và tách instance; xem [phần dưới](#component).
- **Giao diện:** bảng lệnh `⌘K`, bảng phím tắt, menu chuột phải, giao diện sáng và tối.
- **Kho PSD:** tải PSD lên, xem layer, xuất ảnh, sửa bằng Photoshop rồi để app tự cập nhật cho cả team, đưa layer vào file thiết kế, sửa cả PSD ngay trên web rồi lưu ngược lại; xem phần dưới.

Chưa có: auto layout, boolean, prototype và Present, variables, import SVG/PDF, video, lịch sử phiên bản, và chọn từng người được mở file.

## Vai trò

Mỗi tài khoản có một vai trò. Admin chọn ở cột **Role** của trang **Accounts**. Người mới đăng ký là Art cho tới khi admin đổi. Đổi xong là có hiệu lực ngay, không cần đăng nhập lại.

| Được làm gì                                                  | Admin (người 1) | Boss (2) | Lead (3) | Dev (4) | Art (5) |
| ------------------------------------------------------------ | --------------- | -------- | -------- | ------- | ------- |
| Quản lý tài khoản, vai trò, mã mời                           | có              |          |          |         |         |
| Vẽ và sửa file thiết kế công khai                            | có              | có       | có       | có      | có      |
| Mở góp ý mới, ở file thiết kế và ở file PSD                  | có              | có       | có       | có      |         |
| Trả lời, đánh dấu đã xong, mở lại góp ý                      | có              | có       | có       | có      | có      |
| Xóa góp ý của người khác                                     | có              | có       | có       |         |         |
| Tải lên, lưu bản mới, khôi phục, đổi tên, chuyển, xóa ở kho  | có              | có       | có       |         | có      |
| Lưu file thiết kế vào PSD (**Save to PSD**)                  | có              | có       | có       |         | có      |
| Thêm, sửa, xóa hiệu ứng động trên PSD                        | có              | có       | có       |         | có      |
| Xem và export hiệu ứng động                                  | có              | có       | có       | có      | có      |
| Xem, tải về, xuất ảnh, đưa layer PSD vào file thiết kế       | có              | có       | có       | có      | có      |
| Chọn phiên bản PSD để giữ, các bản khác bị xóa sau 3 ngày    | có              | có       | có       |         |         |
| Báo developer có thay đổi (**Change**)                       | có              | có       | có       |         | có      |
| Báo đã thay hình xong (**Replaced**)                         | có              | có       | có       | có      | có      |
| Trang **Reviews**                                            | có              | có       | có       |         |         |

Ai cũng sửa và xóa được lời của chính mình. Không bỏ được vai trò Admin của admin cuối cùng.

Lần chạy đầu, demo tự tạo file `.env` ở gốc repository (quyền 600, ngoài git) với mật khẩu PostgreSQL ngẫu nhiên. Mọi biến được giải thích trong `.env.example`. Ảnh, PSD và tài liệu được lưu vào MinIO chạy trên chính máy này (`brew install minio`), giống S3 của bản deploy; xem [storage.md](storage.md).

Demo chỉ mở được trên chính máy này. Muốn đồng nghiệp cùng dùng, xem [share.md](share.md).

## Component

Component là bản chính của một nút, một khung hay một ô vật phẩm. Mỗi bản đặt ra từ nó là một **instance**. Sửa component thì mọi instance đổi theo, kể cả ở trang khác và trên máy người khác. Component và instance có màu tím.

| Muốn                             | Cách làm                                                                                                    |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Tạo component                    | Chọn các layer rồi bấm `⌥⌘K`, hoặc nút **Create component** ở panel phải. Nhiều layer thành một component.  |
| Mỗi layer thành một component    | Chọn nhiều layer, bấm nút đó rồi chọn **Create multiple components**.                                       |
| Đặt một instance                 | Mở **Assets** ở thanh trái, kéo vào canvas hoặc bấm. Hoặc giữ `⌥` kéo component, hoặc copy rồi dán.         |
| Sửa riêng một instance           | Bấm đúp để vào trong, hoặc giữ `⌘` rồi bấm vào layer. Đổi chữ, màu, viền, ảnh, độ mờ, ẩn hoặc hiện.         |
| Bỏ phần đã sửa riêng             | Mục **Changes** ở panel phải: bỏ từng thay đổi. Menu chuột phải, **Reset all changes**: bỏ hết.             |
| Tìm bản chính                    | **Go to main component** ở panel phải hoặc menu chuột phải.                                                 |
| Thay bằng component khác         | Bấm tên component ở panel phải của instance rồi chọn.                                                       |
| Tách thành layer thường          | `⌥⌘B`. Hình giữ nguyên, từ đó không còn đổi theo component.                                                 |

**Nhiều trạng thái của một nút (variants).** Chọn component, bấm **Add variant**, rồi sửa hình của variant mới. Chọn cả bộ để đổi tên property và giá trị ở panel phải, ví dụ `State` với `Default`, `Pressed`, `Disabled`. Có sẵn nhiều component thì chọn hết rồi dùng **Combine as variants**. Ở instance, chọn trạng thái trong danh sách của `State`; chữ và màu đã sửa riêng được giữ cho layer cùng tên.

**Property.** Chọn một layer trong component, bấm **+** ở **Component properties** để instance đổi được chữ, ẩn hoặc hiện layer đó, hay thay icon, ngay ở panel phải mà không cần vào trong.

**Đổi kích thước.** Mục **Constraints** của layer trong component cho biết layer bám vào đâu khi instance to hoặc nhỏ đi. Lúc tạo component, app tự đặt sẵn: nền giãn theo, layer ở giữa thì giữ ở giữa.

Cần biết:

- Chữ trên nút nên đặt **Text align center**. Khi đó chữ dài ra hai bên và vẫn nằm giữa.
- Trong instance không thêm, xóa hay đổi thứ tự layer được. Bấm Delete một layer bên trong thì layer đó bị ẩn. Cần khác hẳn thì tách instance ra.
- Xóa component thì các instance vẫn giữ hình. Panel phải báo việc này và có nút **Restore** để lấy lại component.
- Dán instance sang file khác mà không copy cả component thì nó thành frame thường, và app báo cho bạn. Copy cả component thì instance vẫn nối với nó.
- Component không thể chứa chính nó. App chặn khi thả vào; nếu hai người cùng lúc tạo ra vòng như vậy thì phần lặp không được vẽ.
- Trong lúc cả team chưa tải lại trang sau khi cập nhật app, tab cũ thấy instance là khung trống. Dữ liệu không mất; tải lại trang là thấy.
- Chưa có: dùng chung component giữa các file, slot, và đẩy phần sửa riêng ngược về component.

## Kho PSD

Kho PSD nằm ở mục **PSD Library** của trang file. Tạo folder rồi kéo thả file PSD hoặc PSB vào để tải lên. Mở một file để xem, bật/tắt layer, rồi xuất layer, group, một vùng hoặc cả canvas ra PNG, JPG hoặc WebP ở 1x, 2x, 3x. Xuất nhiều ảnh thì nhận một file zip.

Trên trang xem PSD có thể sắp xếp lại layer để xuất ảnh theo ý mình. Đây là sắp xếp tạm: file trong kho không đổi, người khác không thấy, và rời trang thì mất (app hỏi lại trước khi rời).

| Muốn                                   | Cách làm                                                                                              |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Di chuyển layer hoặc group             | Kéo trên canvas. Muốn kéo cả group thì chọn group trong danh sách trước. Giữ ⇧ để đi thẳng một chiều. |
| Nhích từng pixel                       | Phím mũi tên, thêm ⇧ để đi 10 pixel. Hoặc nhập X, Y ở panel phải.                                     |
| Đổi thứ tự, đưa vào hoặc ra khỏi group | Kéo trong danh sách layer.                                                                            |
| Chọn một vùng để xuất                  | Kéo từ chỗ trống hoặc từ layer bị khóa. Giữ ⌘ (Ctrl trên Windows) thì bắt đầu ở đâu cũng được.        |
| Hoàn tác, làm lại                      | ⌘Z, ⇧⌘Z. Nút **Reset** đưa mọi layer về chỗ cũ.                                                       |
| Lấy một layer ra Desktop               | Kéo dòng của layer, hoặc thẻ ảnh dưới nút Export, ra ngoài cửa sổ.                                    |

Layer có biểu tượng khóa là layer bị khóa trong Photoshop. Kéo trên canvas và phím mũi tên không làm nó di chuyển, nhưng X, Y thì có.

Kéo ra Desktop chỉ có trên Chrome, Edge và các trình duyệt cùng nhân, mỗi lần một layer hoặc group. Trình duyệt khác dùng nút tải trên thẻ ảnh. Group đã bị sắp xếp hoặc ẩn/hiện bên trong cũng chỉ tải bằng nút, vì ảnh phải ghép lại trước.

### Folder con và chuyển file

Trong một folder, bấm **New folder** để tạo folder con, tối đa 8 cấp. Trang folder hiện folder con trước, file sau; đường dẫn ở đầu trang (PSD Library / A / B) bấm được từng phần. Trang đầu của kho chỉ hiện folder ngoài cùng, số file và ảnh bìa tính cả những gì nằm trong folder con.

**Tìm trong kho:** ô **Search all folders and PSD files** nằm ở đầu trang kho và đầu mỗi folder. Gõ một phần tên là ra cả folder lẫn file PSD ở mọi cấp, không cần gõ dấu hay chữ hoa: `bang hoi` tìm ra `Bang hội`. Mỗi kết quả có ảnh, tên và đường dẫn folder. Bấm đúp để mở; menu của file có **Open its folder**. Khi đang ở trong một folder, kết quả của folder đó hiện trước, phần còn lại nằm dưới **In other folders**. File và folder đã xóa không hiện.

| Muốn                               | Cách làm                                                                                           |
| ---------------------------------- | -------------------------------------------------------------------------------------------------- |
| Chọn nhiều file                    | ⌘ (Ctrl trên Windows) rồi bấm từng file, ⇧ để chọn một dãy, ⌘A để chọn hết. Esc để bỏ chọn.        |
| Chuyển file sang folder khác       | Menu của file hoặc nút trên thanh chọn, **Move to…**. Hoặc kéo file thả lên một folder ở trang đó. |
| Tải file từ máy vào một folder con | Thả file lên folder con đó, hoặc mở nó rồi thả vào trang.                                          |

File chuyển đi giữ nguyên phiên bản, góp ý, hiệu ứng, file đã nối trên máy, file thiết kế, liên kết Plane và địa chỉ. Nếu folder kia đã có file trùng tên thì chưa file nào được chuyển: bạn chọn giữ cả hai (file chuyển đến được thêm số), chỉ chuyển các file khác, hoặc thôi. App không bao giờ ghi đè.

Xóa một folder thì mọi thứ bên trong bị ẩn theo, ở mọi cấp, và hiện lại khi khôi phục. Thứ gì đã bị xóa riêng từ trước thì vẫn ở trạng thái xóa. Chưa chuyển được một folder vào folder khác.

### Sửa bằng Photoshop, cả team tự cập nhật

App nối file PSD trên máy bạn với file trong kho. Bấm Save trong Photoshop thì kho có bản mới, và file trên máy của những người đã nối cũng được cập nhật. App chuyển nguyên từng byte của file Photoshop lưu, không tự sửa PSD.

Cần Chrome hoặc Edge trên máy tính, và Layerly phải đang mở ở một tab, trang nào cũng được. Firefox và Safari vẫn tải lên, tải xuống và xem phiên bản được, nhưng không nối file.

**Lấy file về sửa**

1. Trong menu của file, hoặc ở panel phải khi mở file, bấm **Edit in Photoshop**.
2. Lần đầu, chọn một thư mục làm việc trên máy. App nhớ thư mục này và chia thư mục con giống trong kho.
3. App lưu bản mới nhất vào đó và cho biết tên file cùng thư mục. Trình duyệt không mở được Photoshop, nên bạn tự mở file.
4. Sửa rồi bấm Save như thường. Xong việc thì bấm **Done editing**.

Trong lúc đó cả team thấy "… is editing" ở file. Người khác vẫn sửa được nếu cố ý bấm **Edit anyway**. Dấu này tự tắt sau 2 giờ không Save.

**Nối file đã có trên máy**

| Muốn                              | Cách làm                                                                                    |
| --------------------------------- | ------------------------------------------------------------------------------------------- |
| Nối ngay khi tải lên              | Kéo file vào folder hoặc bấm **Upload**. File được nối luôn.                                |
| Nối với PSD đã có trong kho       | Menu của file, **Link to a file on this computer…**                                         |
| Nối cả một thư mục                | Mở folder trong kho, bấm **Link a folder**. File mới trong thư mục đó cũng tự lên kho.      |
| Xem mọi file đã nối               | Nút hình mắt xích ở trang file.                                                             |
| Chỉ gửi lên, không sửa file ở máy | Tắt **Also update the file on this computer** lúc nối hoặc trong menu của file ở danh sách. |

Trình duyệt sẽ hỏi quyền sửa file. Chọn **Allow on every visit** để không bị hỏi lại. Không ai khác thấy bạn nối file nào hay file nằm ở đâu.

**Trạng thái của file**

| Trạng thái                   | Nghĩa là                                                                                 |
| ---------------------------- | ---------------------------------------------------------------------------------------- |
| Synced                       | File trên máy và trong kho giống nhau.                                                   |
| Uploading                    | Đang gửi bản vừa Save lên kho.                                                           |
| Changed on this computer     | File đang được ghi dở hoặc chưa trọn vẹn. App chờ rồi mới gửi.                           |
| Newer version in the library | Kho có bản mới hơn, máy này chưa được cập nhật.                                          |
| Conflict                     | Có hai bản cùng sửa từ một bản cũ. App giữ cả hai và hỏi bạn chọn bản nào.               |
| Not connected                | Mất mạng, chưa có quyền, hoặc file đã bị chuyển chỗ hay xóa. Dòng bên dưới nói rõ lý do. |
| Not synced                   | Có lỗi khi gửi hoặc cập nhật. Dòng bên dưới nói rõ lý do.                                |
| Paused                       | Vai trò của bạn không được lưu vào kho, nên file không đồng bộ theo cả hai chiều.         |

Cần biết:

- Khi app báo file trên máy vừa được cập nhật mà file đang mở trong Photoshop, hãy **đóng rồi mở lại**. Photoshop không tự nạp bản mới. Nếu lỡ Save từ bản cũ, app báo Conflict chứ không đè lên bản của người khác.
- App chỉ ghi vào file trên máy khi file đó vẫn đúng là bản đã đồng bộ gần nhất. Bản bị thay luôn còn trong lịch sử của kho.
- Tắt app hoặc tắt máy thì không sao: lần sau mở app, mọi file tự bắt kịp.
- Đôi khi app không chắc bạn đã sửa từ bản nào, ví dụ với file không có layer. Khi đó app hỏi, không tự đoán.
- Đổi địa chỉ của app thì trình duyệt quên các file đã nối. Bấm nút hình mắt xích, **Reconnect**, rồi chọn thư mục chứa file; app tìm lại theo tên và nội dung.

**Phiên bản cũ**

Bấm **Versions** ở menu của file để xem ai lưu bản nào, lúc nào, so ảnh với bản mới nhất, tải về hoặc khôi phục. Khôi phục tạo một bản mới giống bản cũ, và cũng xuống máy của mọi người đã nối. Thay file bằng **Replace** cũng giữ bản trước. Kho giữ 20 bản gần nhất trong 90 ngày, và giữ thêm bản còn góp ý chưa xong; người vận hành đổi được, xem [infra/README.md](../infra/README.md#kho-psd). Khi bản mà developer đang làm bị xóa, app vẫn giữ danh sách layer của nó để so sánh, chỉ không còn ảnh cũ.

**Chọn một phiên bản, xóa các bản còn lại**

Admin, Boss và Lead chọn một phiên bản trong hộp **Versions** (hoặc ở trang xem bản cũ), rồi bấm **Pick this version**. App nói trước sẽ xóa bao nhiêu bản, lúc nào, trống thêm ít nhất bao nhiêu, còn bao nhiêu góp ý chưa xong, và có bản nào mới hơn bản được chọn không, của ai.

- Bản được chọn có nhãn **Picked** cùng tên người chọn. Mọi bản khác có lúc đó, kể cả bản giữ lại từ xung đột, ghi **Deleted in 3 days** và bị xóa hẳn khi hết hạn, cùng mọi góp ý trên đó.
- Chọn một bản cũ thì bản đó thành bản mới nhất trước, và xuống máy của mọi người đã nối. Mục cũ của chính bản đó cũng hết hạn sau 3 ngày; nội dung thì còn vì bản mới dùng nó. Góp ý trên mục cũ không được chuyển sang.
- Trong 3 ngày đó vẫn xem, tải về, khôi phục hoặc chọn lại được. **Undo pick** hủy hẳn lịch xóa.
- Bản lưu sau khi chọn không bị xóa theo lần chọn đó. Chúng chờ tới lần chọn sau, hoặc tới khi quá giới hạn 20 bản/90 ngày. Bản đang dùng và bản được chọn không bao giờ bị xóa.
- Có người vừa lưu bản mới đúng lúc bấm chọn thì app không xóa gì và hỏi lại.
- Máy tắt quá 3 ngày vẫn an toàn: file chưa sửa thì nhận bản mới nhất, file đã sửa thì được giữ lại như một xung đột. File thiết kế đã lấy layer từ bản bị xóa vẫn còn đủ hình.
- Art và Dev thấy nhãn và ngày xóa, nhưng không chọn được.

**Khi vai trò đổi thành Dev**

Các file đã nối trên máy người đó chuyển sang **Paused**: app không gửi lên và cũng không ghi gì xuống, file trên máy giữ nguyên. Khi có lại quyền lưu, app so hai bên như thường lệ. Nếu cả hai bên đều có bản mới thì app hỏi chọn bản nào.

### Góp ý ngay trên file PSD

Mở PSD là thấy góp ý ghim ngay trên ảnh, và đọc, trả lời, đánh dấu đã xong ở luôn đó. Danh sách nằm ở tab **Comments** bên phải; số trên tab là số góp ý chưa xong. File còn góp ý chưa xong thì mở ra ở tab này.

| Muốn             | Cách làm                                                                                             |
| ---------------- | ---------------------------------------------------------------------------------------------------- |
| Chỉ vào một chỗ  | Bấm `C` hoặc nút **Comment** ở thanh công cụ, bấm vào chỗ đó rồi viết. Kéo để di chuyển ảnh.         |
| Góp ý chung      | **Add a general comment** ở cuối tab **Comments**. Dùng được cả khi file đang hoặc không xử lý được. |
| Đọc, trả lời     | Bấm vào ghim, hoặc bấm trong danh sách để ảnh tự đưa ghim đó vào tầm nhìn.                           |
| Báo đã sửa       | Mở góp ý, bấm dấu tích (**Resolve**). Bấm lần nữa để mở lại.                                         |
| Ẩn, hiện ghim    | `⇧C` hoặc nút hình mắt.                                                                              |
| Đóng, thôi góp ý | `Esc` lùi từng bước: đóng góp ý, cất công cụ, rồi bỏ chọn layer.                                     |

- **Lưu bản mới rồi vẫn thấy góp ý cũ:** góp ý chưa xong của bản trước vẫn nằm đúng chỗ trên bản mới, kèm nhãn như **Version 3**. Nếu bản mới có kích thước khác thì góp ý đó chỉ còn trong danh sách.
- **Có bản mới khi đang viết:** trang giữ nguyên bản bạn đang xem, và góp ý được gửi cho đúng bản đó. Gửi xong hoặc đóng góp ý thì trang tự sang bản mới. Muốn sang ngay thì bấm **Show new version**; chữ đang viết vẫn còn.
- Ghim đi theo ảnh, không theo layer: ẩn hay kéo layer không làm ghim đổi chỗ. Ghim không bao giờ có trong hình xuất ra.
- Art không có công cụ **Comment** vì vai trò này chỉ trả lời và đánh dấu đã xong.
- Góp ý không đụng tới file: PSD không đổi, không có phiên bản mới, máy đã nối không tải lại gì.
- Bấm thông báo ở chuông, dòng **unresolved** trên thẻ hoặc **Comments** trong menu của file đều mở chính file đó.

**Xem lại một bản cũ:** trong hộp **Versions**, chọn bản đó rồi bấm **Comments on version …**. Trang này có ảnh và mọi góp ý của bản cũ, kể cả đã xong; tab **All versions** gom góp ý của mọi bản. Bấm **Open the file** để về file. Ảnh ở đây là ảnh xem trước, cạnh dài tối đa 2048 pixel.

- Người đã lưu phiên bản đó, người đang trao đổi và người được nhắc bằng `@` nhận thông báo ở chuông. Góp ý đã xong không còn tính là chưa đọc.
- Bản còn góp ý chưa xong không bị dọn khi quá hạn 20 bản/90 ngày, nhưng vẫn bị xóa khi có người chọn bản khác. Bản chỉ còn góp ý đã xong thì được dọn như thường, cùng các góp ý đó.

**Reviews** ở thanh trái (Admin, Boss, Lead) liệt kê các bản vừa được lưu trong toàn kho, mới nhất ở trên. Nhãn **New** là bản của người khác từ sau lần bạn xem trước. Tab **With unresolved comments** chỉ hiện bản còn việc phải sửa. Bấm một dòng thì mở chính file đó; bản cũ không còn góp ý chưa xong thì mở ở trang riêng. Tab **Waiting for a pick** liệt kê các file có bản cũ chưa ai chọn và dung lượng chúng chiếm, nặng nhất ở trên.

### Báo cho developer khi PSD đổi

Cần nối Plane trước ở trang **Plugins** (Admin), và Plane phải là bản có tính năng này. Với Plane cũ hơn, phần này không hiện, mọi thứ khác vẫn chạy.

1. Mở PSD, ở mục **Plane task** bên phải bấm nút mắt xích rồi chọn task. Một PSD nối được nhiều task, mỗi task theo dõi riêng. Nối với task thiết kế cũng được: nếu task đó chặn (blocks) task ghép của developer thì app theo dõi và báo vào task ghép. Hai liên kết cùng dẫn tới một task ghép chỉ tính một lần.
2. Developer chuyển task sang trạng thái đang làm trong Plane. Trên PSD hiện **Taken by …** cùng số phiên bản lúc bắt đầu. Task có người làm từ trước khi nối thì tính bản lúc nối.
3. Lưu bản mới. Nút **Change** hiện ở đầu cột phải, ở mục **Plane task**, và trên thẻ của file trong folder. Không có ai khác để báo thì không có nút này.
4. Bấm **Change**. Hộp ghi rõ comment vào task nào, ai được báo, và liệt kê thay đổi theo folder ngoài cùng, kèm hình trước và sau. Lúc đầu chưa chọn gì: đánh dấu từng dòng, cả folder, hoặc **Select all**. Muốn nhắn thêm thì gõ một dòng, rồi Enter hoặc **Send to Plane**. App viết một comment chỉ gồm các dòng đã chọn và nhắc tên người đang làm. Mỗi phiên bản chỉ gửi được một lần. Bấm hai lần hay rớt mạng cũng chỉ có một comment.
5. Developer mở link trong comment: các chỗ đổi có khung màu trên ảnh, danh sách nằm bên phải. Bấm một dòng để tới đúng layer và xem hình trước, sau. Chỉ những thay đổi đã được chọn hiện ra; dòng **… other changes were not sent** có nút **Show all** để xem hết. **Download changed pictures** tải một file zip gồm hình mới và hình đã đổi của các dòng đang hiện.
6. Thay xong, developer bấm **Replaced**. Mọi người thấy **Replaced by …**. Trạng thái task trong Plane không đổi. Lần sau PSD đổi, danh sách chỉ tính từ bản này.

Lưu ý:

- Lưu lại mà không đổi gì thì app ghi **No visible changes**; khi đó cần viết một dòng mới gửi được. Đổi tên layer, đổi thứ tự layer không được liệt kê.
- File được tool ghi lại từ đầu vẫn so được, dù số hiệu layer đổi hết. Khi phần lớn file là mới, dòng đầu ghi **Most of the file is new**, và mỗi popup mới hoặc bị bỏ là một dòng.
- Danh sách luôn tính từ bản developer đang có, không phải từ lần báo trước.
- Task bị hủy (Cancelled) thì không có **Change**. Mở lại task thì app nhớ bản cũ.
- App hỏi Plane tối đa một lần mỗi phút cho mỗi task, và hỏi ngay khi có bản mới. Plane không trả lời thì trang vẫn dùng thông tin gần nhất.

### Đặt hiệu ứng động lên PSD

Mở PSD rồi thả file hiệu ứng vào ảnh, hoặc bấm **+** ở tab **Effects** bên phải. Mọi người đang mở file thấy hiệu ứng chạy ngay tại chỗ, không phải tải lại. Hiệu ứng không nằm trong PSD: file PSD, các phiên bản và máy đã nối không đổi gì.

App nhận bốn loại:

- **Ảnh động:** WebP, GIF hoặc APNG.
- **Chuỗi PNG đánh số**, ví dụ `glow_001.png`, `glow_002.png`. Thả cả thư mục cũng được. Số hình mỗi giây chọn lúc thêm, sửa sau được.
- **Spine 3.8 và 4.2:** thả cùng lúc `.skel`, `.skel.bytes` hoặc `.json`, `.atlas` hoặc `.atlas.txt`, và mọi ảnh của atlas. Thiếu ảnh hay sai phiên bản thì app nói rõ trước khi lưu.
- **File khác**, ví dụ `.unitypackage`: app chỉ giữ để tải về, và cần một ảnh động đi kèm để cho thấy nó trông thế nào.

| Muốn                          | Cách làm                                                                                                    |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Di chuyển                     | Kéo trên ảnh, dùng phím mũi tên (giữ `⇧` để đi 10 pixel), hoặc nhập X, Y.                                   |
| Phóng to, xoay                | Kéo góc hoặc núm tròn phía trên. Giữ `⇧` để xoay từng 15°.                                                  |
| Đặt xuống dưới một layer      | Kéo dòng **FX** màu tím trong danh sách layer bên trái tới chỗ cần, kể cả vào hay ra khỏi group.            |
| Lùi, tiến từng layer          | `⌘[` và `⌘]`, hoặc chuột phải. App bỏ qua layer không có gì ở chỗ hiệu ứng.                                  |
| Xuống dưới cùng, lên trên cùng | `[` và `]`.                                                                                                 |
| Chỉ đúng layer trên ảnh       | Bấm ô đang ghi **On top of everything**, chọn **Below a layer…** hoặc **Above a layer…**, rồi bấm vào layer. |
| Đổi độ mờ, cách hòa màu, tốc độ, độ trễ | Tab **Effects**, khi hiệu ứng đang được chọn. Spine có thêm animation và skin.                      |
| Nhân đôi, xóa, hoàn tác       | `⌘D`, `Delete`, `⌘Z`.                                                                                       |
| Tắt, bật hiệu ứng             | Nút **Effects** ở thanh công cụ, hoặc `P`. Chạy lại từ đầu khi đang bật: `⇧P`.                                |
| Lấy file cho game             | **Export** trong tab **Effects**.                                                                           |

- **File export** là một zip có đúng nội dung các file gốc, từng byte. Spine luôn ra `.skel`, `.atlas` và ảnh, dù lúc thả vào là `.skel.bytes` hay `.atlas.txt`; tên ảnh giữ nguyên vì atlas gọi theo tên. Cuối zip có `placement.txt`, đọc được bằng mắt, ghi vị trí, tỉ lệ, góc xoay, cách hòa màu, tốc độ, animation, skin, layer nằm ngay bên dưới và thứ tự vẽ. Đơn vị và gốc tọa độ được ghi ngay trong file đó. Giải nén rồi thả lại vào Layerly thì vẫn nhận.
- **Hiệu ứng được thả vào bằng JSON của Spine** thì export vẫn ra `.json`, vì app không đổi JSON thành `.skel`. Tab **Effects** và `placement.txt` nói rõ điều này. Muốn có `.skel`, export lại từ Spine ở dạng binary rồi thả vào.
- **PSD có phiên bản mới** thì hiệu ứng vẫn còn. Nếu layer mà hiệu ứng bám vào không còn, hiệu ứng nằm trên cùng và có dấu cảnh báo.
- Hiệu ứng trong một group chịu mask và độ mờ của group, và ẩn cùng group.
- Viền Spine quá tối hoặc quá sáng: đổi ô **Premultiplied colors**.
- **Tắt** thì mọi hiệu ứng đứng yên ở hình đầu tiên, kể cả hiệu ứng có độ trễ. **Bật** thì tất cả chạy lại từ đầu. Nút này chỉ đổi màn hình của chính bạn, ai cũng dùng được, kể cả Dev.
- Ai bật chế độ giảm chuyển động trong hệ điều hành thì hiệu ứng tắt sẵn lúc mở file.
- Dev xem và export được, nhưng không thêm hay sửa. Xóa nhầm thì bấm `⌘Z` khi trang còn mở. App xóa hẳn file của hiệu ứng sau 24 giờ.

### Sửa PSD trên web rồi lưu lại vào PSD

Bấm **Open as design file** trên trang xem PSD, hoặc trong menu của file ở folder. Mỗi PSD có **một** file thiết kế dùng chung cho cả team: ai bấm cũng vào đúng file đó. Sửa xong bấm **Save to PSD** hoặc `⌘S` (Ctrl+S trên Windows). Kho có phiên bản mới, và file PSD trên máy của những người đã nối cũng được cập nhật như khi có người Save bằng Photoshop.

| Muốn                               | Cách làm                                                                                                                       |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Sửa chữ                            | Bấm đúp vào chữ, hoặc chọn layer rồi sửa ở mục **Text** bên phải. `⌘Enter` để xong. Font, viền, bóng giữ nguyên.              |
| Đổi tên, ẩn/hiện, khóa, độ mờ      | Như trong file thiết kế thường.                                                                                                |
| Di chuyển, đổi thứ tự, group, xóa  | Như trong file thiết kế thường.                                                                                                |
| Thêm chữ mới                       | Phím `T`. Lưu xong là layer chữ thật, sửa tiếp được trong Photoshop.                                                           |
| Thêm hình, ảnh                     | Vẽ hoặc thả ảnh vào trong frame của PSD. Vào PSD, mỗi hình là một layer ảnh.                                                   |
| Biết còn gì chưa lưu               | Khung PSD ở đầu panel phải: số layer đã đổi, ai lưu lần cuối, lúc nào.                                                         |

Cần biết:

- **Không có gì mất âm thầm.** Nếu một layer sẽ thành ảnh hay khác đi trong Photoshop, app liệt kê trước khi lưu để bạn chọn **Save to PSD** hoặc **Cancel**. Cái gì không lưu được thì app nói rõ layer nào, vì sao, và chưa ghi gì cả.
- Chữ và smart object đổi cỡ, xoay được. Layer ảnh thường chỉ di chuyển được; panel phải ghi lý do.
- Chữ dọc, chữ uốn cong hoặc chữ dùng font mà máy chủ không có thì không sửa được, và app nêu lý do. Thiếu font thì nhờ người vận hành thêm vào.
- Chỉ những gì nằm **trong frame** mang tên PSD mới vào PSD. Phần đặt bên ngoài chỉ có trong file thiết kế, và khung PSD nhắc còn bao nhiêu layer như vậy.
- Frame phải giữ đúng kích thước của PSD.
- Dev sửa được file thiết kế nhưng không lưu vào PSD được.
- Lúc lưu, mỗi lần một file. File lớn mất khoảng nửa phút; trong lúc đó vẫn sửa tiếp được, phần sửa thêm sẽ nằm ở lần lưu sau.
- Trong **Versions**, bản lưu từ web ghi **Saved from the web design** cùng tên người lưu.
- Một số PSD không sửa được trên web (ví dụ không phải RGB 8 bit). File thiết kế vẫn mở để xem, nút lưu tắt và ghi lý do.

**Khi PSD có bản mới hơn** (có người Save bằng Photoshop chẳng hạn):

- File thiết kế chưa sửa gì thì tự chuyển sang bản mới.
- Đang có phần chưa lưu thì app hỏi. **Take version …** lấy bản mới, còn phần bạn đã sửa được giữ trong một file thiết kế riêng. **Save beside it** lưu phần của bạn thành một bản riêng trong **Versions**, bản mới kia vẫn là bản đang dùng. App không bao giờ đè lên bản của người khác.

**Copy to a new design file** trong menu tạo một file thiết kế riêng, không nối với PSD: sửa thoải mái mà không lưu ngược lại. Nếu đang sắp xếp tạm layer trên trang xem PSD thì **Open as design file** cũng tạo bản riêng như vậy, theo cách sắp xếp đó.

### Đưa PSD vào file thiết kế khác

**Cả file:** bấm **Copy to a new design file** trong menu của file. App tạo một file thiết kế mới mang tên PSD rồi mở luôn. Trong đó có một frame đúng kích thước, mỗi layer là một ảnh, group giữ nguyên, layer ẩn vẫn ẩn và layer khóa vẫn khóa.

**Từng layer:** trong editor, mở **Assets** ở thanh trái, chọn folder rồi chọn PSD.

| Muốn                       | Cách làm                                                               |
| -------------------------- | ---------------------------------------------------------------------- |
| Đặt layer hoặc group       | Kéo vào canvas. Thả lên frame thì thành con của frame.                 |
| Đặt vào giữa màn hình      | Bấm đúp.                                                               |
| Lấy nhiều layer một lần    | Giữ ⌘ hoặc ⇧ để chọn rồi kéo. Các layer giữ đúng khoảng cách với nhau. |
| Lấy cả PSD thành một frame | Kéo hoặc bấm đúp dòng **Whole file**.                                  |
| Tìm layer                  | Gõ tên vào ô tìm, không cần dấu.                                       |

Cần biết, với layer kéo vào và với bản copy:

- File thiết kế giữ ảnh riêng. Sửa, thay hoặc xóa PSD trong kho không làm nó thay đổi, kể cả khi PSD có bản mới từ Photoshop.
- Chữ cũng thành ảnh, không sửa nội dung được. Layer trống bị bỏ qua.
- Editor chưa vẽ được blend mode, mask của group và clipping. Phần dùng tới chúng được gộp thành một ảnh để hình vẫn đúng, và một thẻ trên canvas nêu tên các layer đã gộp. Layer có blend mode được gộp cùng các layer bên dưới mà nó trộn vào, nên một layer như vậy ở trên cùng có thể gộp gần hết file.
- Kéo riêng một layer có blend mode thì nó về Normal, vì không có nền để trộn. Thẻ trên canvas cũng báo việc này.

Kiểm thử tự động: khi demo đang chạy, `pnpm test:e2e` chạy trên Chromium, Firefox và WebKit.

Dừng sạch bằng `Ctrl+C`. Nếu còn sót tiến trình, chạy

```bash
pnpm demo:stop
```
