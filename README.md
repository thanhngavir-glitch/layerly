# Design Studio

Nền tảng thiết kế realtime nội bộ, dùng TypeScript, Loro và CanvasKit. Phase nền móng cung cấp document model, scene graph, renderer API và trang đo hiệu năng.

## Cài đặt

```bash
corepack enable
pnpm install
pnpm test
pnpm build
```

`pnpmfile.cjs` chỉ điều chỉnh metadata `exports` của `loro-crdt 1.21.2` trong lúc cài đặt. Bản phát hành này có đường dẫn `src/index.ts` không tồn tại trong tarball, trong khi các entry `bundler`, `browser` và `nodejs` vẫn đầy đủ. Workaround giữ nguyên phiên bản đã chốt và sẽ được bỏ khi upstream sửa metadata.
