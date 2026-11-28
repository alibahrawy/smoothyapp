<p align="center">
  <img src="docs/images/github-banner.png" alt="SmoothyApp (SmoothyEdit) — Open-source local video-editing toolkit for Premiere Pro and DaVinci Resolve Free" width="100%">
</p>

<h1 align="center">SmoothyApp (SmoothyEdit)</h1>

<p align="center">
  <strong>Open-source desktop editing toolkit for Adobe Premiere Pro and DaVinci Resolve Free.</strong><br>
  Auto-switch multicam, cut silence &amp; retakes, generate local &amp; animated word-by-word captions, clean up audio, build phone shortcut decks, compress video, and connect AI agents to your edit — from one fast desktop app.
</p>

<p align="center">
  <a href="https://github.com/alibahrawy/smoothyapp/releases/latest"><img src="https://img.shields.io/github/v/release/alibahrawy/smoothyapp?label=Latest%20Release&color=92F388&labelColor=141414" alt="Latest Release"></a>
  <a href="smoothyapp/LICENSE"><img src="https://img.shields.io/badge/License-MIT-92F388?labelColor=141414" alt="MIT License"></a>
  <a href="https://smoothyedit.com"><img src="https://img.shields.io/badge/Website-smoothyedit.com-92F388?labelColor=141414" alt="Website"></a>
  <img src="https://img.shields.io/badge/Editors-Premiere%20Pro%20%7C%20Resolve%20Free-141414" alt="Premiere Pro and DaVinci Resolve Free">
  <img src="https://img.shields.io/badge/Platforms-macOS%20%7C%20Windows%20%7C%20Linux-141414" alt="macOS Windows Linux">
</p>

<p align="center">
  <a href="https://smoothyedit.com/api/download/mac"><strong>Download for macOS (Apple Silicon)</strong></a> ·
  <a href="https://smoothyedit.com/api/download/win"><strong>Download for Windows (x64)</strong></a> ·
  <a href="https://github.com/alibahrawy/smoothyapp/releases/latest"><strong>Linux (AppImage / .deb)</strong></a> ·
  <a href="https://smoothyedit.com/changelog"><strong>Changelog</strong></a>
</p>

---

> **Core local tools run on your machine and stay free forever — no account required.**
> Every download link above always resolves to the newest release, and installed builds include automatic updates.

---

## Downloads

| Platform | Package | Notes |
| --- | --- | --- |
| **macOS (Apple Silicon)** | **[Download DMG](https://smoothyedit.com/api/download/mac)** | Developer ID signed &amp; Apple notarized; includes automatic `.zip` updates |
| **Windows (x64)** | **[Download Setup EXE](https://smoothyedit.com/api/download/win)** | NSIS installer (unsigned); includes automatic updates |
| **Linux (x64 &amp; ARM64)** | **[AppImage &amp; `.deb`](https://github.com/alibahrawy/smoothyapp/releases/latest)** | Native experimental builds for DaVinci Resolve Free &amp; standalone tools |

---

## What SmoothyApp Does

| Tool | What It Does | Runs | Plan |
| --- | --- | --- | --- |
| **Multicam** | Voice-activity auto-switching on a duplicate of your source or nested sequence. Speaking camera stays on top with the alternate angle enabled underneath; continuous audio &amp; clip effects stay intact. | Local | **Free forever** |
| **Silence Removal &amp; Retakes** | Cut dead air with adjustable dB threshold &amp; padding, and detect repeated sentences/false starts locally with Whisper (keeping the final take). | Local | **Free forever** |
| **Captions &amp; Animated Word-by-Word** | Transcribe timelines or local files with **11 local models** (OpenAI Whisper, Silero VAD, Moroccan Darija MoulSot v0.3 &amp; DoRA, or custom GGML). Export SRT/VTT or send editable `.mogrt` word-by-word captions to Premiere Pro. | Local | **Outline free** · 4 customizable styles in Pro |
| **Audio Cleanup** | Neural **Denoise**, **Speech/Music Separation**, and **Dialogue Isolation** with Solo/Mute preview and automatic GPU acceleration (MPS / CUDA / DirectML / CPU). | Local | **Free forever** |
| **ShortsCuts &amp; Phone Remote** | Trigger Premiere effects, transitions, presets, and multi-action combos via desktop hotkeys or a QR-paired touch deck on your phone over Wi-Fi. | Local / LAN | **6 keys free** · Unlimited in Pro |
| **Video Compressor** | Hardware-accelerated FFmpeg compression (VideoToolbox, NVENC, AMF, QSV, VAAPI) with target-size and quality presets. | Local | **Free forever** |
| **Assets** | Convert SVGs &amp; images to PNG, remove backgrounds locally (**BiRefNet**), upscale 4× locally (**Real-ESRGAN**), and send directly to Premiere Pro. | Local | **Free forever** |
| **Stock, Bundled SFX &amp; Audio Library** | Search Wikimedia Commons, Internet Archive, NASA, Coverr &amp; Pixabay; use **26 bundled offline SFX**; browse and preview the Audio Library archive. | Local / Web | **Free forever** |
| **Agent Bridge &amp; Review** | Loopback-only **MCP server** (`127.0.0.1:3778/mcp`) with **15 tools** for Claude Code / Cursor / Codex, headless multi-track editing, Premiere XML round-trips, and timecoded frame markup. | Local | **Smoothy Pro** |
| **Community &amp; Studio** | Built-in real-time editors chat (free) and optional cloud Studio tools for shorts, titles, chat &amp; AI Photos (monthly credits). | Cloud (optional) | Free chat · Credits for Studio |

---

## Visual Tour

### Multicam Auto-Switch
Duplicates your sequence before touching a frame, keeping continuous audio, keyframes, and nested clips intact across Premiere Pro and DaVinci Resolve Free.

<p align="center">
  <img src="docs/images/multicam-workspace.png" alt="SmoothyApp Multicam Auto-Switch workspace" width="100%">
</p>

### Animated Word-by-Word Captions (Premiere Pro `.mogrt`)
Transcribe locally with 11 Whisper &amp; Moroccan Darija models, preview live over video, and send editable Essential Graphics clips with bundled `Inter Display` and `Plus Jakarta Sans` fonts.

<p align="center">
  <img src="docs/images/captions-styles.png" alt="SmoothyApp Word-by-Word Animated Caption Styles — Outline, Box Highlight, Word Rise, and Word Slide" width="100%">
</p>

### ShortsCuts Deck &amp; Phone Touch Remote
Bind Premiere effects, transitions, presets, and multi-actions to desktop hotkeys — or scan a QR code to turn any phone on your Wi-Fi into a tactile editing deck.

<p align="center">
  <img src="docs/images/shortscuts-showcase.png" alt="SmoothyApp ShortsCuts desktop deck and mobile touch remote" width="100%">
</p>

### Agent Bridge (MCP) &amp; Timecoded Review
Connect MCP-compatible AI agents to inspect sequences, clean audio, assemble long-form cuts, export FCP7 XML to Premiere Pro, and respond directly to your timecoded frame markup.

<p align="center">
  <img src="docs/images/agent-bridge.png" alt="SmoothyApp Agent Bridge MCP server and timecoded frame review UI" width="100%">
</p>

### Editors Community
Chat directly with other Premiere Pro and DaVinci Resolve editors inside the app — share workflows, presets, and troubleshooting tips.

<p align="center">
  <img src="docs/images/community-chat.png" alt="SmoothyApp built-in Editors Community chat" width="100%">
</p>

---

## Quick Start

1. **Install SmoothyApp** using the macOS, Windows, or Linux links above.
2. **Connect your editor** (or use standalone local tools right away):
   - **Adobe Premiere Pro (25.x / 26+):** SmoothyApp automatically installs/refreshes its bundled **CEP extension (`v1.6.8`)** on launch. Open **Window → Extensions → SmoothyEdit Bridge** inside Premiere Pro.
   - **DaVinci Resolve Free:** Switch the bottom-left selector to **Resolve**, install the Lua helpers, and run **Workspace → Scripts → Smoothy Connector** once per session ([setup guide](https://smoothyedit.com/blog/smoothy-connector-resolve-free)).
3. **After updating SmoothyApp:** Restart Premiere Pro, reopen the **SmoothyEdit Bridge** panel, and click **Refresh** in SmoothyApp so the latest CEP bridge, `.mogrt` templates, and bundled caption fonts load cleanly.

---

## Documentation

| Guide | What It Covers |
| --- | --- |
| **[Complete Feature Guide](docs/FEATURES.md)** | In-depth guide to every tool, all 11 speech models, caption styles, audio cleanup modes, ShortsCuts, SFX, stock providers, and Free vs. Pro breakdown. |
| **[Editor Setup &amp; Integration](docs/EDITORS.md)** | Step-by-step Premiere Pro CEP 1.6.8 &amp; DaVinci Resolve Free Lua connector setup, XML limitations, and troubleshooting. |
| **[Agent Bridge (MCP Reference)](docs/AGENT-BRIDGE.md)** | Connecting Claude Code / Cursor / Codex to `127.0.0.1:3778/mcp`, all 15 MCP tools, long-form pipeline, Premiere XML round-trip, and security boundaries. |
| **[Architecture &amp; Developer Guide](docs/ARCHITECTURE.md)** | Repository layout, Electron process architecture, local model storage, building from source, environment variables, tests, and contributing. |
| **[Open-Source Credits &amp; Attributions](docs/OPEN-SOURCE.md)** | Full attribution for every runtime library, AI engine, model, font, icon pack, CC0 sound effect creator, stock archive, and editor protocol we use. |
| **[Locked npm Dependency Inventory](docs/NPM-DEPENDENCIES.md)** | Complete table of all 521 direct and transitive packages resolved from `smoothyapp/package-lock.json`. |

---

## Repository Layout

| Path | Contents |
| --- | --- |
| [`smoothyapp/`](smoothyapp/) | Electron desktop app, local AI/media engines, macOS Apple Vision helper (`native/vision/`), bundled SFX (`resources/sfx/`), tests &amp; build config |
| [`smoothyapp-cep/`](smoothyapp-cep/) | Bundled Adobe Premiere Pro CEP panel (`v1.6.8`), ExtendScript host, 4 animated caption `.mogrt` templates, and OFL caption fonts |
| [`docs/`](docs/) | Complete documentation, screenshots, credits, and dependency inventory |

---

## Building from Source

```bash
cd smoothyapp
npm install
npm run dev          # Run in development
npm run typecheck    # TypeScript check
npm test             # Run Node.js test suite
```

Build installers on the matching host platform:

```bash
cd smoothyapp
npm run build:mac    # macOS Apple Silicon DMG + ZIP (requires Xcode CLT swiftc; signing needs Apple credentials)
npm run build:win    # Windows x64 NSIS installer
npm run build:linux  # Linux host only (native x64 or arm64 dependencies)
```

> **Stock Footage in Source Builds:** Wikimedia Commons, Internet Archive, and NASA work out of the box with zero configuration. To enable Pixabay in a source build, set `SMOOTHY_STOCK_SERVICE_URL` to your own HTTPS proxy endpoint (or `SMOOTHY_PIXABAY_API_KEY` in a gitignored `.env` for private local builds). Provider keys are never committed to source. See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md#4-building-installers-from-source).

---

## Credits & Acknowledgments

SmoothyApp stands on the shoulders of an incredible open-source ecosystem. Huge thanks to the maintainers, researchers, designers, and creators behind:

- **Core Runtime &amp; Media:** [Electron](https://github.com/electron/electron), [FFmpeg / FFprobe](https://ffmpeg.org/), [sharp](https://github.com/lovell/sharp) (libvips), [Vite](https://github.com/vitejs/vite), [electron-vite](https://github.com/alex8088/electron-vite), [electron-builder](https://github.com/electron-userland/electron-builder), [ws](https://github.com/websockets/ws), [@xmldom/xmldom](https://github.com/xmldom/xmldom), [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator), [Fengari](https://github.com/fengari-lua/fengari), [mammoth](https://github.com/mwilliamson/mammoth.js), [unpdf](https://github.com/unjs/unpdf)
- **Speech-to-Text &amp; VAD:** [OpenAI Whisper](https://github.com/openai/whisper), [whisper.cpp](https://github.com/ggml-org/whisper.cpp) &amp; [sjoerdteunisse/whisper.cpp](https://github.com/sjoerdteunisse/whisper.cpp), [Silero VAD](https://github.com/snakers4/silero-vad), [MoulSot v0.3](https://huggingface.co/atlasia/moulsot.v0.3) (AtlasIA) &amp; [mradermacher GGUF](https://huggingface.co/mradermacher/moulsot.v0.3-GGUF), [Qwen3-ASR](https://github.com/QwenLM/Qwen3-ASR), [llama.cpp](https://github.com/ggml-org/llama.cpp), [Whisper Small Darija (DoRA)](https://huggingface.co/ehyoussef/whisper-small-darija-ext) (`ehyoussef`)
- **Local Audio &amp; Vision AI:** [python-audio-separator](https://github.com/nomadkaraoke/python-audio-separator) (Nomad Karaoke), [Ultimate Vocal Remover](https://github.com/Anjok07/ultimatevocalremovergui), [PyTorch](https://github.com/pytorch/pytorch), [ONNX Runtime](https://github.com/microsoft/onnxruntime), [DirectML](https://github.com/microsoft/DirectML), [librosa](https://github.com/librosa/librosa), [uv](https://github.com/astral-sh/uv), [BiRefNet](https://github.com/ZhengPeng7/BiRefNet) (ZhengPeng), [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN) (Xintao Wang) &amp; [Qualcomm AI Hub Models](https://huggingface.co/qualcomm/Real-ESRGAN-x4plus)
- **Typography &amp; Icons:** [Inter Display](https://github.com/rsms/inter) (Rasmus Andersson), [Plus Jakarta Sans](https://github.com/tokotype/PlusJakartaSans) (Tokotype), [Bricolage Grotesque](https://github.com/ateliertriay/bricolage), [Onest](https://github.com/cyrealtype/Onest), [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono), [Rubik](https://github.com/googlefonts/rubik), [Phosphor Icons](https://github.com/phosphor-icons/core), [Lucide](https://github.com/lucide-icons/lucide)
- **Bundled CC0 Sound Effects &amp; Media Archives:** Freesound CC0 authors (`ristooooo1`, `hmilleo`, `Pixeliota`, `JW_Audio`, `1bob`), `Kenney` (via Remotion SFX), [Wikimedia Commons](https://commons.wikimedia.org/), [Internet Archive](https://archive.org/), [NASA Image and Video Library](https://images.nasa.gov/), [Coverr](https://coverr.co/), [Pixabay](https://pixabay.com/), [YouTube-Free-Audio-Library-API](https://github.com/ThibaultJanBeyer/YouTube-Free-Audio-Library-API) (Thibault Jan Beyer), and [youtube-audio-library-download-all](https://github.com/operator-name/youtube-audio-library-download-all)
- **Protocols &amp; Editor SDKs:** [Model Context Protocol (MCP)](https://modelcontextprotocol.io/), Adobe CEP (`CSInterface.js`), and DaVinci Resolve Scripting API

For complete license details, version tables, and individual attributions, read **[`docs/OPEN-SOURCE.md`](docs/OPEN-SOURCE.md)** and **[`docs/NPM-DEPENDENCIES.md`](docs/NPM-DEPENDENCIES.md)**.

---

## License

SmoothyApp and its bundled Premiere Pro CEP extension are licensed under the **[MIT License](smoothyapp/LICENSE)**.
