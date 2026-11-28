# Open-Source Credits & Attributions

SmoothyApp is built on the work of extraordinary open-source maintainers, researchers, model authors, designers, sound creators, and public media archives. This document credits **every library, local AI engine, model, binary, font, icon pack, sound effect, stock archive, and editor/protocol integration** used in SmoothyApp **3.6.0**.

Versions and license labels below are taken from the checked-in lockfile, bundled license notices, and installed package metadata. Each upstream project remains the authoritative source for its terms.

---

## 1. Direct Desktop Runtime Libraries

| Project | Version (`package.json`) | Role in SmoothyApp | License |
| --- | --- | --- | --- |
| [@xmldom/xmldom](https://github.com/xmldom/xmldom) | `0.9.12` | FCP7 / timeline XML parsing and serialization (Premiere Pro & DaVinci Resolve) | MIT |
| [adm-zip](https://github.com/cthackers/adm-zip) | `0.5.16` | Extracting downloaded local model & binary archives | MIT |
| [electron-store](https://github.com/sindresorhus/electron-store) | `^8.1.0` | Persistent local preferences, mappings, and ShortsCuts decks | MIT |
| [electron-updater](https://github.com/electron-userland/electron-builder) | `^6.7.3` | Automatic desktop updates via GitHub Releases manifests | MIT |
| [ffmpeg-static](https://github.com/eugeneware/ffmpeg-static) | `^5.3.0` | Bundled FFmpeg binary for compression, audio extraction, captions & Agent rendering | GPL-3.0-or-later |
| [ffprobe-static](https://github.com/joshwnj/ffprobe-static) | `^3.1.0` | Bundled FFprobe binary for media stream and timeline inspection | MIT |
| [mammoth](https://github.com/mwilliamson/mammoth.js) | `1.13.0` | Extracting text from `.docx` files attached in Studio / Chat | BSD-2-Clause |
| [onnxruntime-node](https://github.com/microsoft/onnxruntime) | `1.23.2` | Local ONNX inference for BiRefNet background removal & Real-ESRGAN upscaling | MIT |
| [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) | `^2.0.4` | QR code generation for pairing phones to the ShortsCuts touch deck over LAN | MIT |
| [sharp](https://github.com/lovell/sharp) | `0.34.5` | High-speed SVG/image conversion, resizing, and compositing (powered by libvips) | Apache-2.0 |
| [unpdf](https://github.com/unjs/unpdf) | `1.8.1` | Extracting text from PDF files attached in Studio / Chat | MIT |
| [ws](https://github.com/websockets/ws) | `^8.14.2` | Local WebSocket servers (Premiere CEP bridge `:3456`, ShortsCuts remote) and relay client | MIT |

---

## 2. Build, Runtime & Testing Tooling

| Project | Version (`package.json`) | Role | License |
| --- | --- | --- | --- |
| [Electron](https://github.com/electron/electron) | `^41.1.0` | Cross-platform desktop application runtime (Chromium + Node.js) | MIT |
| [electron-builder](https://github.com/electron-userland/electron-builder) | `^24.9.1` | macOS DMG/ZIP, Windows NSIS, and Linux AppImage/`.deb` packaging | MIT |
| [electron-vite](https://github.com/alex8088/electron-vite) | `^2.0.0` | Build tooling for Electron main, preload, and renderer bundles | MIT |
| [Vite](https://github.com/vitejs/vite) | `^5.0.0` | Frontend bundler and development server | MIT |
| [Fengari](https://github.com/fengari-lua/fengari) | `0.1.5` | Lua VM used in automated tests for the DaVinci Resolve Free connector | MIT |

---

## 3. Local AI Engines, Runtimes & Models

Models and optional local runtimes are downloaded on demand and checksum-verified (SHA-256) rather than bloated into the base installer.

### Speech-to-Text & Voice Activity Detection

| Project | Role / Source | License / Notes |
| --- | --- | --- |
| [OpenAI Whisper](https://github.com/openai/whisper) | Multilingual and English speech-recognition models (`tiny`, `base`, `small`, `medium`, `large-v3-turbo`) in GGML format hosted via [ggerganov/whisper.cpp](https://huggingface.co/ggerganov/whisper.cpp). | MIT |
| [whisper.cpp](https://github.com/ggml-org/whisper.cpp) | Native local Whisper inference engine (`whisper-cli`, token-level DTW timestamps); prebuilt cross-platform binary distributions sourced from [sjoerdteunisse/whisper.cpp](https://github.com/sjoerdteunisse/whisper.cpp) and mirrored for SmoothyApp releases. | MIT |
| [Silero VAD](https://github.com/snakers4/silero-vad) | Voice Activity Detection model (`ggml-silero-v6.2.0.bin` via [ggml-org/whisper-vad](https://huggingface.co/ggml-org/whisper-vad)) for clean speech boundary detection during transcription. | MIT |
| [MoulSot v0.3](https://huggingface.co/atlasia/moulsot.v0.3) (AtlasIA) | Moroccan Darija ASR model based on Qwen3-ASR; SmoothyApp downloads the SHA-256 verified [mradermacher/moulsot.v0.3-GGUF](https://huggingface.co/mradermacher/moulsot.v0.3-GGUF) (`Q5_K_M` + `mmproj-Q8_0`). | Apache-2.0 |
| [Qwen3-ASR](https://github.com/QwenLM/Qwen3-ASR) | Base speech-recognition architecture powering MoulSot v0.3. | Apache-2.0 |
| [llama.cpp](https://github.com/ggml-org/llama.cpp) | Local multimodal GGUF inference runtime (`llama-mtmd-cli`) used to run MoulSot v0.3 locally; official per-platform release binaries are downloaded and checksum-verified. | MIT |
| [Whisper Small Darija (DoRA)](https://huggingface.co/ehyoussef/whisper-small-darija-ext) (`ehyoussef`) | Compact Moroccan Darija Whisper Small fine-tune (merged DoRA weights in native GGML format, pinned revision and SHA-256 verified). | See upstream model card |

### Local Audio Cleanup (Denoise, Stem Separation & Dialogue Isolation)

| Project | Role / Source | License / Notes |
| --- | --- | --- |
| [python-audio-separator](https://github.com/nomadkaraoke/python-audio-separator) (Nomad Karaoke) | Local neural audio separation and denoising engine (pinned to `0.30.2`). | MIT |
| [Ultimate Vocal Remover (UVR)](https://github.com/Anjok07/ultimatevocalremovergui) | Pretrained separation and denoising models used via `audio-separator`: `UVR-MDX-NET-Inst_HQ_3.onnx` and `UVR-DeNoise-Lite.pth`. | See upstream model notices |
| [PyTorch](https://github.com/pytorch/pytorch), [torchaudio](https://github.com/pytorch/audio), [torchvision](https://github.com/pytorch/vision) | Neural runtime for local audio processing across CPU, CUDA, Apple MPS, and DirectML. | BSD-3-Clause |
| [ONNX Runtime](https://github.com/microsoft/onnxruntime) | Cross-platform inference runtime for both Node image tools and Python audio backends (CPU, CUDA, DirectML, CoreML). | MIT |
| [DirectML](https://github.com/microsoft/DirectML) | Optional Windows GPU acceleration for AMD and Intel graphics cards. | MIT |
| [librosa](https://github.com/librosa/librosa) | Audio analysis and signal processing library (pinned to `0.10.2.post1`). | ISC |
| [Python](https://github.com/python/cpython), [pip](https://github.com/pypa/pip), [uv](https://github.com/astral-sh/uv) | Isolated local Python 3.12 runtime and fast package installer for the audio cleanup environment. | PSF / MIT / Apache-2.0 |

### Local Image Processing & Computer Vision

| Project | Role / Source | License / Notes |
| --- | --- | --- |
| [BiRefNet](https://github.com/ZhengPeng7/BiRefNet) (ZhengPeng) | Local high-resolution background removal using the official general v1 ONNX export (`BiRefNet-general-epoch_244.onnx`, SHA-256 verified). | MIT |
| [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN) (Xintao Wang) | Local 4× image upscaling (`real_esrgan_x4plus`). | BSD-3-Clause |
| [Qualcomm AI Hub Models](https://huggingface.co/qualcomm/Real-ESRGAN-x4plus) | Official ONNX export (`v0.63.0`) of `Real-ESRGAN-x4plus` used by SmoothyApp's local upscaler. | BSD-3-Clause |
| [FFmpeg / FFprobe](https://ffmpeg.org/) | Core media decoding, hardware-accelerated video compression, audio metering (`ebur128`, `astats`), and frame extraction. See [FFmpeg legal information](https://ffmpeg.org/legal.html). | LGPL / GPL (per build) |
| **Apple Vision Framework** (macOS) | System framework invoked by the native macOS Swift helper [`native/vision/main.swift`](../smoothyapp/native/vision/main.swift) (`smoothy-vision`) for Agent Bridge face/eye-anchor framing and hand-on-face detection. | Apple macOS system framework |

Full retained license texts for BiRefNet, Real-ESRGAN, and Qualcomm AI Hub Models ship inside the desktop package in [`smoothyapp/build/local-image-models-LICENSES.txt`](../smoothyapp/build/local-image-models-LICENSES.txt).

---

## 4. Fonts & Typography

### Bundled Animated Caption Template Fonts (`smoothyapp-cep/fonts/`)

| Font | Author / Source | Used By | License |
| --- | --- | --- | --- |
| [Inter Display](https://github.com/rsms/inter) (Inter 4.1 — Bold & ExtraBold) | Rasmus Andersson | **Outline**, **Word Rise**, and **Word Slide** Premiere Pro `.mogrt` caption templates & live preview | SIL OFL 1.1 ([`Inter-OFL.txt`](../smoothyapp-cep/fonts/Inter-OFL.txt)) |
| [Plus Jakarta Sans](https://github.com/tokotype/PlusJakartaSans) (ExtraBold) | Tokotype | **Box Highlight** Premiere Pro `.mogrt` caption template & live preview | SIL OFL 1.1 ([`PlusJakartaSans-OFL.txt`](../smoothyapp-cep/fonts/PlusJakartaSans-OFL.txt)) |

### Desktop Interface Fonts (`smoothyapp/src/renderer/fonts/`)

| Font | Role in UI | License |
| --- | --- | --- |
| [Bricolage Grotesque](https://github.com/ateliertriay/bricolage) | Display headings and Smoothy brand wordmark | SIL OFL 1.1 |
| [Onest](https://github.com/cyrealtype/Onest) | Primary desktop interface sans-serif | SIL OFL 1.1 |
| [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono) | Timecodes, MCP commands, and technical readouts | SIL OFL 1.1 |
| [Rubik](https://github.com/googlefonts/rubik) | Arabic & Moroccan Darija caption text rendering | SIL OFL 1.1 |
| [Montserrat](https://fonts.google.com/specimen/Montserrat) & [Caveat](https://fonts.google.com/specimen/Caveat) | Referenced via Google Fonts for optional styling | SIL OFL 1.1 |
| **Bunch** | Bundled legacy display font assets (retain applicable font permissions) | Proprietary / font terms apply |

---

## 5. Icons & Brand Assets

| Asset Pack | Role | Source & License |
| --- | --- | --- |
| [Phosphor Icons](https://github.com/phosphor-icons/core) (`@phosphor-icons/core`, fill weight) | Sidebar navigation & tool icons | MIT — see [`tool-icons/SOURCES.json`](../smoothyapp/src/renderer/tool-icons/SOURCES.json) and [`tool-icons/LICENSE.txt`](../smoothyapp/src/renderer/tool-icons/LICENSE.txt) |
| [Lucide Icons](https://github.com/lucide-icons/lucide) | Inline editing controls, buttons, and status icons | ISC |
| **Editor Logos** (Premiere Pro, DaVinci Resolve) | Editor switcher and connection indicators | See [`editor-logos/SOURCES.json`](../smoothyapp/src/renderer/editor-logos/SOURCES.json). Trademarks remain the property of Adobe Inc. and Blackmagic Design Pty. Ltd. |
| **AI Model Provider Logos** | Studio / AI Photos provider indicators | See [`model-logos/SOURCES.json`](../smoothyapp/src/renderer/model-logos/SOURCES.json). Logos remain their respective owners' trademarks. |

---

## 6. Bundled Sound Effects (SFX Library)

SmoothyApp bundles **26 ready-to-use sound effects** in [`smoothyapp/resources/sfx/`](../smoothyapp/resources/sfx/) (`library.json`): **20 original synthesized effects** created by SmoothyEdit, plus **6 public-domain (CC0) sound effects** generously shared by the following creators:

| Sound Effect | Author | Source | License |
| --- | --- | --- | --- |
| Camera shutter (DSLR) | `ristooooo1` | [Freesound #539136](https://freesound.org/s/539136/) | CC0 1.0 |
| Camera shutter (film) | `hmilleo` | [Freesound #409093](https://freesound.org/s/409093/) | CC0 1.0 |
| Page turn | `Kenney` | [Remotion SFX Docs](https://www.remotion.dev/docs/sfx/page-turn) | CC0 1.0 |
| Mouse click | `Pixeliota` | [Freesound #678248](https://freesound.org/s/678248/) | CC0 1.0 |
| Whip swish | `JW_Audio` | [Freesound #838766](https://freesound.org/s/838766/) | CC0 1.0 |
| Whoosh | `1bob` | [Freesound #831936](https://freesound.org/s/831936/) | CC0 1.0 |

---

## 7. Stock Footage, Photo & Audio Archives

| Source | Used For | Notes & Licensing |
| --- | --- | --- |
| [Wikimedia Commons](https://commons.wikimedia.org/) | Public-domain / CC0 stock footage & Agent Bridge photo sourcing (CC0/PD default; optional CC BY with attribution written to `CREDITS.txt`) | Per-item Creative Commons / Public Domain license |
| [Internet Archive](https://archive.org/) | Public-domain & CC0 stock footage search | Per-item Public Domain / CC0 mark |
| [NASA Image and Video Library](https://images.nasa.gov/) | Public-domain space, Earth, and science stock video | [NASA Media Usage Guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) |
| [Coverr](https://coverr.co/) | Free stock B-roll footage search | [Coverr License](https://coverr.co/license) |
| [Pixabay](https://pixabay.com/) | Stock footage search (via configurable proxy service) | [Pixabay Content License](https://pixabay.com/service/license-summary/) |
| [YouTube-Free-Audio-Library-API](https://github.com/ThibaultJanBeyer/YouTube-Free-Audio-Library-API) (Thibault Jan Beyer) | Unofficial Audio Library track index (SmoothyEdit is not affiliated with or endorsed by YouTube) | Check each track's original license before publishing |
| [youtube-audio-library-download-all](https://github.com/operator-name/youtube-audio-library-download-all) (`operator-name`) | Supplementary genre/mood metadata tagging index | See upstream repository |

---

## 8. Editor & Protocol Integrations

- **Adobe Premiere Pro & Adobe CEP (`CSInterface.js`)** — Bundled Premiere Pro CEP extension (`smoothyapp-cep/`, v1.6.8) and After Effects Motion Graphics Templates (`.mogrt`) for animated word-by-word captions. Adobe, Premiere Pro, and After Effects are trademarks of Adobe Inc.
- **Blackmagic Design DaVinci Resolve** — Local Lua Scripts connector (`Workspace → Scripts → Smoothy Connector`) using the DaVinci Resolve Scripting API. DaVinci Resolve is a trademark of Blackmagic Design Pty. Ltd.
- **[Model Context Protocol (MCP)](https://modelcontextprotocol.io/)** — Streamable HTTP transport specification implemented by SmoothyApp's local Agent Bridge (`http://127.0.0.1:3778/mcp`).

Integrating with Premiere Pro, DaVinci Resolve, cloud AI providers, Pixabay, Coverr, or other third-party media services does not make their proprietary software, models, or media open source. Always review each item's license before publishing.

---

## 9. Complete Locked npm Dependency Inventory

See **[`NPM-DEPENDENCIES.md`](NPM-DEPENDENCIES.md)** for the full table of all **521** direct and transitive desktop packages resolved in [`smoothyapp/package-lock.json`](../smoothyapp/package-lock.json), including build-only and platform-specific optional dependencies. This credits document supplements upstream license notices and does not replace them.
