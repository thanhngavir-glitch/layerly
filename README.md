<div align="center">

<img src="apps/web/public/favicon.svg" width="72" alt="">

# Layerly

**A realtime design editor for teams, with a shared Photoshop library.**

[![CI](https://github.com/thanhngavir-glitch/layerly/actions/workflows/ci.yml/badge.svg)](https://github.com/thanhngavir-glitch/layerly/actions/workflows/ci.yml)
![Node 22](https://img.shields.io/badge/node-22-3c873a)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)
[![License: MIT](https://img.shields.io/badge/license-MIT-555)](LICENSE)

[Features](#features) · [Quick start](#quick-start) · [Self-hosting](#self-hosting) · [Development](#development) · [Roadmap](#roadmap)

</div>

![Two people working on a game screen in the Layerly editor](docs/images/editor.png)

Layerly runs in the browser and on your own server. Several people can draw in the same file at once, and Photoshop files live next to the designs that use them. It was started for a team that makes user interfaces for games, where most of the artwork begins as a PSD.

## Features

### Design together

- **Live editing** with cursors, selections and offline changes that merge when you are back
- **Shapes, frames, sections and groups** with resizing, rotation, alignment, fills and strokes
- **Pen and pencil** with editing of single points
- **Text** with mixed formatting and self-hosted fonts that cover Vietnamese
- **Copy any text** out of a design, a PSD, a comment or a name, and paste it into other programs
- **Pictures** by drag and drop or paste, with fill, fit, crop and tile
- **Components** with instances, variants, properties and overrides
- **Recents** with every design and PSD you opened, also those that somebody shared with you by a link
- **Comments** pinned to layers, with replies and mentions
- **Export** to PNG, JPG, SVG and PDF
- **Public or private files.** The owner decides whether everyone with the link can open a design, or nobody else
- **Team roles** that decide who may comment, and who may save to the Photoshop library
- **Search** for text and layers on all pages of a design, also without typing the accents
- Command palette, keyboard shortcuts, light and dark theme

### Photoshop library

![A PSD opened in the browser with its layers](docs/images/psd-library.png)

- **Open PSD and PSB files in the browser**, browse their layers and export any layer, group or area
- **Folders in folders**, and files that move between them with their versions, comments and links
- **Edit in Photoshop, update everyone.** Link a file on your computer once. Each save becomes a new version in the library and reaches the linked computers of your team
- **Never overwrites unsaved work.** If two people change the same version, both are kept and you choose
- **Version history** with previews, downloads and restore
- **Feedback on every version**, pinned to the picture, without touching the file
- **Pick the version to keep** and let the others be deleted a few days later
- **Use PSD layers in a design** one by one, or open a whole PSD as a design file
- **Play animated effects on a PSD.** Drop a WebP, GIF, APNG, a PNG sequence or a Spine 3.8 or 4.2 export between its layers. Developers download the original files together with a description of where each effect belongs

Layerly stores and passes on the exact bytes that Photoshop saved. It does not modify PSD files.

## Quick start

You need [Node.js 22](https://nodejs.org), [PostgreSQL 17](https://www.postgresql.org) and [MinIO](https://min.io). On macOS:

```bash
brew install node@22 postgresql@17 minio

git clone https://github.com/thanhngavir-glitch/layerly.git
cd layerly
corepack enable
pnpm install
pnpm demo
```

The first run creates a `.env` file with random passwords. Then open:

- <http://localhost:4322> as the first person
- <http://localhost:4322/?as=2> in a private window as the second person

Linking files with Photoshop and dragging PSD layers out to the desktop need Chrome or Edge on a computer. Everything else also works in Firefox and Safari; for Safari, use the `https` address that the demo prints.

## Self-hosting

| Way | For | Guide |
| --- | --- | --- |
| `pnpm share` | A small team, from one Mac | [docs/share.md](docs/share.md) |
| Docker Compose | A server | [infra/README.md](infra/README.md) |

Files are stored on disk or in any S3-compatible storage; see [docs/storage.md](docs/storage.md). All settings come from environment variables, which [`.env.example`](.env.example) lists and explains.

> [!NOTE]
> The Docker setup and AWS S3 have not been tested in production yet. The S3 driver is tested against MinIO.

## How it works

```mermaid
flowchart LR
  subgraph Browser
    UI[React interface] --> Engine[Editor engine]
    Engine --> Canvas[CanvasKit renderer]
    Engine <--> Doc[Loro document]
    Link[PSD link]
  end
  PS[Photoshop] <--> Disk[File on your computer] <--> Link
  Doc <-->|WebSocket| Server[Fastify server]
  Link <-->|HTTP| Server
  Server --> DB[(PostgreSQL)]
  Server --> Files[(Disk or S3)]
  Server --> Worker[PSD worker]
```

- **Design files** are [Loro](https://loro.dev) CRDTs, so changes from several people merge without locking.
- **Drawing** uses [CanvasKit](https://skia.org/docs/user/modules/canvaskit/), the WebAssembly build of Skia.
- **PSD files** are identified by the SHA-256 of their content. The server accepts a new version only if it was made from the current one, and keeps it as a conflict otherwise.

| Folder | Contents |
| --- | --- |
| `apps/web` | The interface |
| `apps/server` | API, realtime sync, accounts, PSD library |
| `packages/document` | Document model and sync client |
| `packages/engine` | Scene, geometry, editor tools, import and export |
| `packages/renderer` | Renderer interface and its CanvasKit version |
| `infra` | Docker Compose and backups |
| `tests/acceptance` | Browser tests |

## Development

```bash
pnpm lint
pnpm typecheck
pnpm build
pnpm test        # needs PostgreSQL; keep `pnpm demo` running or set TEST_POSTGRES_URL
pnpm test:e2e    # Chromium, Firefox and WebKit; needs `pnpm demo` running
```

Install the browsers for the last one with `pnpm exec playwright install`. The tests for S3 run when MinIO is running, which `pnpm minio` starts on its own.

Secrets belong in `.env`, which is never committed. CI rejects commits that contain keys or `.env` files. To run the same check before each commit:

```bash
git config core.hooksPath .githooks
```

<details>
<summary>Why is there a <code>pnpmfile.cjs</code>?</summary>

The published `loro-crdt` 1.21.2 names a file in its `exports` that is not in the package. `pnpmfile.cjs` corrects that entry during installation and can go once this is fixed upstream.

</details>

### Contributing

Issues and pull requests are welcome. For larger changes, please open an issue first. Keep each pull request to one subject, add a test for changed behaviour, and use [conventional commits](https://www.conventionalcommits.org), such as `fix(psd): keep the layer order`.

## Roadmap

- Auto layout and boolean operations
- Shared styles and variables
- Prototypes and presentation mode
- Version history for design files

## Documentation

These guides are in Vietnamese for now: [using the demo and the PSD library](docs/demo.md), [sharing with a team](docs/share.md), [file storage](docs/storage.md), [running on a server](infra/README.md), [design guidelines](docs/design-guidelines.md) and [benchmarks](docs/benchmarks.md).

## License

[MIT](LICENSE). The fonts and icons in this repository keep their own licenses, which are next to them in [`apps/web/public`](apps/web/public).

**Spine is not covered by the MIT license.** To play Spine files, Layerly installs `@esotericsoftware/spine-core`, `@pixi-spine/base` and `@pixi-spine/runtime-3.8` from npm. They are under the [Spine Runtimes License](apps/web/public/licenses/spine-runtimes.txt), which asks that everyone who uses a product with these runtimes has a [Spine license](https://esotericsoftware.com/spine-purchase) of their own. None of their code is in this repository, and browsers only load it when a PSD has a Spine effect. Without a Spine license, take out these packages, the folder [`psd-effects/spine`](apps/web/src/features/psd-effects/spine) and the two places that load it before you use or pass on a build.
