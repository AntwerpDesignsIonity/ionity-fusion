# Building & Releasing Ionity Fusion

## Toolchain used for this release

| Tool | Version / path |
| --- | --- |
| Node.js / npm | v24.19.0 / 11.17.0 |
| Rust | 1.99.0 stable, `x86_64-pc-windows-msvc` |
| Visual Studio | 2022 C++ build tools (MSVC linker) |
| Bun (only for OpenCode engine) | 1.4.4 at `tools/bun-1.4.4/bun-windows-x64/bun.exe` (the repo's build script rejects Bun 1.4.2) |
| Tauri CLI / API | `@tauri-apps/cli` 2.13.1, Tauri crate 2.13.x |
| NSIS | downloaded automatically by Tauri bundler |
| WebView2 | system runtime (Windows 11); installer bootstraps if missing |
| Python (brand art script) | 3.12 + Pillow |

## Commands

```powershell
cd ionity-fusion
npm install
npm run build              # tsc --noEmit && vite build -> dist/
cargo test --manifest-path src-tauri\Cargo.toml
npm run build:app          # tauri build --bundles nsis (release + NSIS)
```

Outputs:

- `src-tauri/target/release/ionity-fusion.exe` (portable app)
- `src-tauri/target/release/bundle/nsis/Ionity Fusion_1.0.0_x64-setup.exe`

`scripts/package.ps1` copies both to `../dist/`, writes `SHA256SUMS.txt` and prints sizes.

## Rebuilding brand art

```powershell
python scripts\make-assets.py
npx tauri icon src-tauri\icons\app-icon.png
```

`make-assets.py` reads the pulled `ionity-assets` repo: it crops the Ionity wordmark, creates the
navy tile app icon with the Ionity "Ai" mark, the `.ionity.ai` file icon, 150×57 installer header
BMP and 164×314 installer sidebar BMP, and copies brand files into `public/brand` and
`src-tauri/resources/brand`.

## Rebuilding the OpenCode engine

```powershell
$bun = "E:\.DeepSeek\.Ionity Fusion\tools\bun-1.4.4\bun-windows-x64\bun.exe"
cd ..\opencode
& $bun install --frozen-lockfile
cd packages\cli
& $bun run script/build.ts --single --skip-web-ui --skip-install --outdir=dist-fusion
Copy-Item dist-fusion\cli-windows-x64\bin\opencode.exe ..\..\..\ionity-fusion\src-tauri\resources\opencode\opencode.exe -Force
```

The build produces a single-file Windows x64 executable (~273 MB). `--skip-web-ui` skips the Rune
web bundle; Fusion does not need it.

## Installer branding and behaviour

- `src-tauri/tauri.conf.json` → `bundle.windows.nsis`
  - `installMode: currentUser` (per-user install into `%LOCALAPPDATA%\Ionity Fusion`, no UAC)
  - icons, header image, sidebar image, install mode, start menu folder `Ionity`
  - `installerHooks: installer/hooks.nsh`
  - `bundle.licenseFile: resources/legal/EULA.txt` → licence page with checkbox
- `installer/hooks.nsh`
  - defines MUI welcome copy, licence checkbox copy, finish copy
  - registers `IonityFusion.ai` ProgID, adds OpenWith entries for `.ai` and `.ionity.ai` without
    changing the default `.ai` handler; registers folder verbs "Open in Ionity Fusion" (folder and
    folder background); App Paths for `ionity-fusion.exe`
  - uninstaller removes all of the above
- NSIS compression: LZMA. The bundled engine compresses well; the resulting installer is large but
  self-contained.
- Resource layout: `resources/` in `tauri.conf.json` copies to `$INSTDIR` (legal, skills, brand,
  opencode). `find_resources` in `state.rs` handles both flat and nested layouts for dev/release.

## Code signing (not done here)

No Authenticode certificate was available. For public distribution:

```powershell
$env:TAURI_SIGNING_PRIVATE_KEY = "..."
# and configure bundle.windows.certificateThumbprint / digestAlgorithm / timestampUrl
npm run build:app
```

Until signed, Windows SmartScreen shows an "Unknown publisher" warning. Publish the SHA-256 hashes
from `dist/SHA256SUMS.txt` alongside the installer.

## Tests and checks performed

- `cargo test`: 12 tests (plus 1 ignored live MCP network test) — crypto roundtrip/wrong passphrase/portable export, `.ionity.ai`
  append-only HTML + chain verification, foreign-file adoption backup, tamper detection, local
  embedding determinism/normalization, retrieval ranking (docs + memories), chunk coverage,
  incremental indexer end-to-end (per-folder notes, RAG recall, modify/delete logging, skip
  node_modules), OpenCode config mapping, bundled engine presence.
- `npm run build`: TypeScript strict typecheck + Vite production build.
- Live GUI smoke test and installer screenshots: see `docs/QA.md`.
