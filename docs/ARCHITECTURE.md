# Architecture & Developer Guide

This document explains how SmoothyApp is structured, how its processes and editor bridges communicate, and how to build, test, and contribute from source.

---

## 1. Repository Layout

```text
smoothyapp/                        # Public repository root (alibahrawy/smoothyapp)
├── README.md                      # Main GitHub landing page
├── docs/                          # User, editor, agent, architecture & credit docs
│   ├── FEATURES.md                # Complete tool-by-tool guide
│   ├── EDITORS.md                 # Premiere Pro CEP & DaVinci Resolve Free setup
│   ├── AGENT-BRIDGE.md            # Local MCP server & 15-tool reference
│   ├── ARCHITECTURE.md            # This developer & build guide
│   ├── OPEN-SOURCE.md             # Full credits for libraries, models, fonts, SFX & archives
│   ├── NPM-DEPENDENCIES.md        # Complete 521-package locked npm inventory
│   └── images/                    # Hero banner & 3.6.0 showcase screenshots
├── smoothyapp/                    # Electron desktop application
│   ├── package.json               # Dependencies, scripts & electron-builder config
│   ├── electron.vite.config.js    # Main / preload / renderer Vite build config
│   ├── native/vision/main.swift   # macOS Apple Vision helper (smoothy-vision)
│   ├── resources/sfx/             # 26 bundled WAV sound effects + library.json
│   ├── build/                     # App icons, entitlements, NSIS hooks & model licenses
│   ├── scripts/                   # Build, icon generation, vision & dev helper scripts
│   ├── src/
│   │   ├── main/                  # Electron main process (TypeScript)
│   │   │   ├── index.ts           # App lifecycle, IPC registration & window setup
│   │   │   ├── nle-router.ts      # Routes actions between Premiere CEP & Resolve Lua
│   │   │   ├── websocket-server.ts# Authenticated Premiere CEP WebSocket (:3456)
│   │   │   ├── autocut/           # Multicam, VAD, silence removal, retake detection & XML
│   │   │   ├── captions/          # Whisper/MoulSot/VAD managers, formatting, .mogrt & fonts
│   │   │   ├── compressor/        # FFmpeg hardware-accelerated video compression
│   │   │   ├── resolve/           # DaVinci Resolve Free Lua connector & XML handoff
│   │   │   ├── shortscuts/        # Hotkeys, presets, LAN deck server & QR generator
│   │   │   ├── agent/             # Loopback MCP server (:3778), headless editor & pipeline
│   │   │   ├── local-audio-*.ts   # Python audio-separator runtime & worker management
│   │   │   ├── assets-*.ts        # Sharp, BiRefNet & Real-ESRGAN ONNX image worker
│   │   │   ├── stock-footage*.ts  # Commons, Internet Archive, NASA, Coverr & Pixabay
│   │   │   ├── sfx-library.ts     # Bundled SFX search & import
│   │   │   └── audio-*.ts         # Audio Library archive, favorites & playback helpers
│   │   ├── preload/               # Context-isolated preload bridge
│   │   ├── renderer/              # Desktop UI (HTML, modular JS/CSS, fonts, icons)
│   │   └── shared/                # Shared validation, catalogs & icon registries
│   └── tests/                     # Node.js built-in test runner suite (node --test)
└── smoothyapp-cep/                # Bundled Adobe Premiere Pro CEP extension (v1.6.8)
    ├── CSXS/manifest.xml          # CEP 11.0 extension manifest (Premiere 22.0+)
    ├── index.html                 # Panel UI
    ├── js/bridge.js               # Authenticated WebSocket client & staged payload handoff
    ├── js/CSInterface.js          # Adobe CEP host interface
    ├── jsx/host.jsx               # Premiere Pro ExtendScript API integration
    ├── mogrt/                     # 4 animated caption templates (Outline, Box, Rise, Slide)
    └── fonts/                     # Bundled Inter Display & Plus Jakarta Sans (SIL OFL 1.1)
```

---

## 2. Process & Communication Architecture

```text
┌───────────────────────────────────────────────────────────────────────────┐
│                         SmoothyApp (Electron)                             │
│  ┌──────────────────────┐       IPC        ┌───────────────────────────┐  │
│  │   Renderer Process   │ ◄──────────────► │       Main Process        │  │
│  │  (UI, Live Previews, │                  │  • Multicam / Silence /   │  │
│  │   Review Markup)     │                  │    Retakes / Captions     │  │
│  └──────────────────────┘                  │  • Local FFmpeg / Whisper │  │
│                                            │  • ONNX / Python Audio    │  │
│                                            │  • NLE Router             │  │
│                                            └─────┬───────┬───────┬─────┘  │
└──────────────────────────────────────────────────┼───────┼───────┼────────┘
                                                   │       │       │
            ┌──────────────────────────────────────┘       │       └───────────────────────┐
            ▼                                              ▼                               ▼
┌───────────────────────┐                    ┌───────────────────────────┐    ┌──────────────────────────┐
│  Premiere Pro CEP     │                    │ DaVinci Resolve Free      │    │ External AI Agents / LAN │
│  ws://127.0.0.1:3456  │                    │ Lua Scripts/Utility       │    │ • MCP :3778/mcp (loopback│
│  (CEP v1.6.8, .mogrt) │                    │ (XML/SRT/Media + Receipt) │    │ • ShortsCuts LAN Phone   │
└───────────────────────┘                    └───────────────────────────┘    └──────────────────────────┘
```

### Local Runtime & Model Storage
Downloaded AI engines and weights are cached per-user under Electron's `app.getPath('userData')` so installers remain lean and models persist across app updates:
- **Captions:** GGML Whisper models, `ggml-silero-v6.2.0.bin`, `whisper-cli`, MoulSot v0.3 GGUF/mmproj, and `llama-mtmd-cli` (SHA-256 verified).
- **Audio Cleanup:** Isolated Python 3.12 virtual environment (`python-audio-separator`, PyTorch, ONNX Runtime, `librosa`) + UVR model weights.
- **Assets:** `BiRefNet-general-epoch_244.onnx` and `real_esrgan_x4plus` ONNX weights (SHA-256 verified).
- **Agent Bridge:** `agent/agent.json`, `agent/token` (`0600`), `agent/review.json`, `agent/projects/`, and frame caches.

---

## 3. Prerequisites & Local Development

### Requirements
- **Node.js 20+** and **npm**
- **macOS builds:** Xcode Command Line Tools (`swiftc` is required by `npm run build:vision` to compile `native/vision/main.swift` into `resources/vision/smoothy-vision`).
- **Windows builds:** Windows x64 host for NSIS packaging (`electron-builder --win`).
- **Linux builds:** Native Linux x64 or ARM64 host so native modules (`sharp`, `onnxruntime-node`, `ffmpeg-static`) match the target architecture.

### Install & Run in Development
```bash
cd smoothyapp
npm install
npm run dev
```

### Run Tests & Typechecks
```bash
cd smoothyapp
npm run typecheck
npm test
```
Tests run via Node's native test runner (`node --test tests/*.test.mjs`). Note that a small number of monorepo-only integration tests skip cleanly when running inside the standalone public repository.

---

## 4. Building Installers from Source

Run on the matching host OS:

```bash
cd smoothyapp

# macOS Apple Silicon (DMG + ZIP updater; signing/notarization requires your own Apple Developer credentials)
npm run build:mac

# Windows x64 (NSIS installer)
npm run build:win

# Linux (AppImage + .deb on matching x64 or arm64 host)
npm run build:linux
```

### Environment Variables

| Variable | Purpose |
| --- | --- |
| `SMOOTHY_STOCK_SERVICE_URL` | Optional HTTPS proxy endpoint for Pixabay search (`q`, `page`, `size` → `{ totalHits, hits }`), keeping provider API keys server-side. Official releases set `https://smoothyedit.com/api/stock/pixabay`. |
| `SMOOTHY_PIXABAY_API_KEY` | Alternative direct Pixabay key for private local builds (place in a gitignored `.env` or shell environment; never commit). Ignored if `SMOOTHY_STOCK_SERVICE_URL` is set. |
| `SMOOTHY_TELEMETRY=0` | Disables anonymous feature-count telemetry completely. |
| `APPLE_KEYCHAIN_PROFILE` | Saved `notarytool` keychain profile for signed/notarized macOS builds. |

> **Stock source builds:** Without `SMOOTHY_STOCK_SERVICE_URL` or `SMOOTHY_PIXABAY_API_KEY`, Pixabay is hidden automatically while Wikimedia Commons, Internet Archive, and NASA remain available out of the box.

---

## 5. Privacy & Telemetry

- Local editing tools require **no account** and never upload your video, audio, transcripts, filenames, or file paths.
- Anonymous feature usage counts respect `SMOOTHY_TELEMETRY=0` and never collect content, search queries, file paths, or account details.
- Audio Library favorites remain local; optional anonymous favorite sharing can be toggled off in **Licenses & credits**.

---

## 6. Contributing

Contributions, bug reports, and documentation improvements are welcome:
1. Fork `alibahrawy/smoothyapp` and create a focused feature or fix branch.
2. Run `npm run typecheck` and `npm test` inside `smoothyapp/` before opening a pull request.
3. If you add a new third-party dependency, model, font, or media asset, update [`docs/OPEN-SOURCE.md`](OPEN-SOURCE.md) and [`docs/NPM-DEPENDENCIES.md`](NPM-DEPENDENCIES.md) with accurate license attribution.
4. Keep local tools functional without requiring an account or cloud credentials.
