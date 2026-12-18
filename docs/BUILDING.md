# 网页与桌面构建

Tagger 保留网页版和 Tauri 桌面版，使用相同的项目、标注与导出功能。桌面安装包可独立完成本地标注，协作时连接团队的共享服务。

## 从 GitHub 构建

1. 在有操作权限的仓库打开 **Actions → Build desktop and web**。没有权限时先 Fork 仓库，并在自己的仓库启用 Actions。
2. 点击 **Run workflow**，选择分支并运行。
3. 等待构建完成，在本次运行页面的 **Artifacts** 下载所需产物。

| 产物 | 内容 |
| --- | --- |
| `Tagger-macOS-架构` | macOS DMG 安装包 |
| `Tagger-Windows-架构` | Windows NSIS 安装程序（EXE） |
| `Tagger-Linux-架构` | Linux DEB 与 AppImage |
| `Tagger-web` | 静态网页、协作服务与运行依赖清单 |

每次构建保留产物 14 天，不自动创建 Release。程序架构跟随构建机器，以产物名称为准。首次 Rust 编译耗时较长，后续运行会复用缓存。当前安装包未配置发行签名或 macOS 公证。

## 本地构建桌面版

准备 Node.js 22+（推荐 24）、[Rust stable](https://rustup.rs/) 和系统依赖：

| 系统 | 依赖 |
| --- | --- |
| macOS | Xcode Command Line Tools：`xcode-select --install` |
| Windows | Visual Studio Build Tools 的“使用 C++ 的桌面开发”及 Windows SDK；运行时需要 WebView2 |
| Ubuntu 22.04 / 24.04 | 下方的 WebKitGTK 等开发包 |

```bash
# 仅 Ubuntu 需要
sudo apt-get update
sudo apt-get install -y libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev librsvg2-dev libayatana-appindicator3-dev patchelf
```

在仓库根目录执行：

```bash
npm ci
npm run desktop:build
```

| 本地系统 | 安装包位置 |
| --- | --- |
| macOS | `src-tauri/target/release/bundle/macos/Tagger.app`、`bundle/dmg/*.dmg` |
| Windows | `src-tauri/target/release/bundle/nsis/*-setup.exe`、`bundle/msi/*.msi` |
| Linux | `src-tauri/target/release/bundle/deb/*.deb`、`bundle/appimage/*.AppImage`，以及 Tauri 默认生成的其他包 |

安装包在对应操作系统上构建。Windows 的默认构建会生成 MSI 与 NSIS，需要联网下载打包工具；仅需 EXE 时用 `npm run desktop:build -- --bundles nsis`。Linux AppImage 下载解压后需增加执行权限：`chmod +x Tagger*.AppImage`。

日常修改可用以下快捷命令：

```bash
npm run desktop:dev          # 开发窗口，前端热更新
npm run desktop:build:quick  # 快速编译调试版可执行文件，跳过安装包
```

快速编译输出 `src-tauri/target/debug/tagger`（Windows 为 `tagger.exe`），无需重复安装，也省去 release 优化的编译开销。macOS 如果需要可直接打开的 `.app`，但不需要 DMG，可运行 `npm run desktop:build -- --bundles app`。

桌面构建自动执行 `build:web`，将页面嵌入程序。无需先启动网页服务，也不会把 Node.js 协作服务打入安装包。

## 构建与运行网页版

网页版只需要 Node.js，不需要 Rust 或桌面系统依赖。

```bash
npm ci
npm run dev          # 本地开发：http://localhost:5173
```

只构建静态网页：

```bash
npm run build:web    # 输出 dist/
npm run preview     # 本机预览
```

`dist/` 可部署到静态 HTTP/HTTPS 服务。若使用邀请链接，托管服务需将 `/join` 回退到 `index.html`。本地单人标注不需要协作后端。

同时提供网页与协作服务：

```bash
npm run build       # 输出 dist/ 和 dist-server/
npm run server      # 默认 http://127.0.0.1:4317
```

下载 `Tagger-web` 产物后，在解压目录中执行 `npm ci --omit=dev` 和 `npm run server` 即可运行，无需重新构建。共享数据库默认保存在 `data/tagger.sqlite`，正式部署方法见 [协作服务指南](./COLLABORATION.md)。

请通过 HTTP/HTTPS 或桌面应用打开，不直接双击 `dist/index.html`。不同浏览器、设备和桌面应用的本地存储彼此独立，需要导出项目 ZIP 或连接同一个共享服务来交换项目。
