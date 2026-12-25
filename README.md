# Design Studio

Nền tảng thiết kế realtime nội bộ, dùng TypeScript, Loro và CanvasKit. Phase nền móng cung cấp document model, scene graph, renderer API và trang đo hiệu năng.

## Cài đặt

```bash
corepack enable
pnpm install
pnpm demo
```

`pnpm demo` cần PostgreSQL 17 và MinIO (`brew install postgresql@17 minio`), tự tạo cấu hình ở lần đầu và in ra địa chỉ để mở. Kiểm tra code bằng `pnpm lint`, `pnpm typecheck`, `pnpm build` và `pnpm test`.

Test của server dùng PostgreSQL trong `TEST_POSTGRES_URL` hoặc `DATABASE_URL`, với database riêng. Demo đã ghi sẵn `DATABASE_URL` vào `.env`, nên chỉ cần để demo chạy, hoặc trỏ `TEST_POSTGRES_URL` tới một PostgreSQL khác. Test với S3 chạy khi có MinIO: `brew install minio`, rồi `pnpm minio`.

## Cấu hình và thông tin bí mật

Mọi mật khẩu, khóa và địa chỉ thật nằm trong `.env`, không bao giờ nằm trong git. `.env.example` liệt kê đủ biến. CI chặn commit có khóa hoặc file `.env`; bật kiểm tra ngay trên máy bằng một lệnh:

```bash
git config core.hooksPath .githooks
```

## Tài liệu

- [Demo trên một máy](docs/demo.md)
- [Cho cả team dùng chung](docs/share.md)
- [Nơi để file: ổ đĩa hoặc S3](docs/storage.md)
- [Vận hành với Docker](infra/README.md)
- [Số đo hiệu năng](docs/benchmarks.md)

## Ghi chú về cài đặt

`pnpmfile.cjs` chỉ điều chỉnh metadata `exports` của `loro-crdt 1.21.2` trong lúc cài đặt. Bản phát hành này có đường dẫn `src/index.ts` không tồn tại trong tarball, trong khi các entry `bundler`, `browser` và `nodejs` vẫn đầy đủ. Workaround giữ nguyên phiên bản đã chốt và sẽ được bỏ khi upstream sửa metadata.
