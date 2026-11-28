# SmoothyApp 3.6.0 — Complete Feature Guide

Every core editing tool in SmoothyApp runs **locally on your computer** with no account required and stays **free forever**. Optional **Smoothy Pro** unlocks customizable animated caption styles, unlimited ShortsCuts keys, and the local MCP Agent Bridge; optional **Studio** cloud tools use credits.

---

## Table of Contents

1. [Multicam Auto-Switch](#1-multicam-auto-switch)
2. [Silence Removal & Retake Detection](#2-silence-removal--retake-detection)
3. [Captions & Animated Word-by-Word Captions](#3-captions--animated-word-by-word-captions)
4. [Local Audio Cleanup](#4-local-audio-cleanup)
5. [ShortsCuts & Phone Touch Remote](#5-shortscuts--phone-touch-remote)
6. [Video Compressor](#6-video-compressor)
7. [Assets (SVG, Background Removal & 4× Upscaling)](#7-assets-svg-background-removal--4-upscaling)
8. [Stock Footage, Bundled SFX & Audio Library](#8-stock-footage-bundled-sfx--audio-library)
9. [Agent Bridge & Timecoded Review (Pro)](#9-agent-bridge--timecoded-review-pro)
10. [Community & Optional Studio Cloud](#10-community--optional-studio-cloud)
11. [Free vs. Smoothy Pro vs. Studio Credits](#11-free-vs-smoothy-pro-vs-studio-credits)

---

## 1. Multicam Auto-Switch

![Multicam Auto-Switch Workspace](images/multicam-workspace.png)

Switch multi-camera interviews, podcasts, and talking-head shoots automatically based on who is speaking — **100% locally**.

- **Non-destructive by design:** SmoothyApp duplicates your active sequence first, leaving your original timeline untouched.
- **Native clip preservation (Premiere Pro):** Uses video-only clip moves rather than overwriting project items. The active speaking camera is placed on the top selected track, with the alternate/reverse angle enabled directly underneath for effortless manual tweaks. Continuous audio tracks (`A1`/`A2`), direct clip effects, keyframes, and nested sequences are preserved.
- **Tunable pacing controls:**
  - **Minimum cut duration** — prevents rapid back-and-forth chatter cuts.
  - **Hold time** — keeps the camera steady across brief pauses.
  - **J-cut offset** — lets the incoming camera lead or lag naturally around speech transitions.
- **Remembered mappings:** Camera-to-microphone mappings are remembered for your next edit.
- **Supports both Premiere Pro and DaVinci Resolve Free.** See [Editor Setup & Architecture](EDITORS.md) for Resolve XML limits.

---

## 2. Silence Removal & Retake Detection

Tighten raw talking-head timelines in seconds without uploading your footage.

### Silence Removal
- Analyzes audio energy locally via bundled FFmpeg (`astats` / RMS level detection).
- Adjustable **silence threshold (dB)**, **minimum silence duration**, and **padding** around speech so consonants and breaths are never clipped.
- Applies cuts cleanly to Premiere Pro and DaVinci Resolve Free sequences.

### Retake Detection (Local Whisper)
- Uses your locally installed **Whisper** model (`whisper.cpp`) to detect repeated sentences and stumbled false starts.
- Keeps the clean final take and flags earlier false starts so you can review and remove them before committing to the timeline.
- Runs **100% locally** — no cloud AI or credits required.

---

## 3. Captions & Animated Word-by-Word Captions

![Animated Word-by-Word Caption Styles](images/captions-styles.png)

Transcribe any Premiere/Resolve sequence or standalone local audio/video file directly on your machine.

### Local Speech-to-Text Models (11 Built-In + Custom GGML)

| Model | Engine | Size | Languages / Best Use |
| --- | --- | --- | --- |
| **MoulSot v0.3** | `llama.cpp` (Qwen3-ASR GGUF) | 1.6 GB | Recommended local model for **Moroccan Darija** |
| **Whisper Small Darija (DoRA)** | `whisper.cpp` (GGML) | 488 MB | Compact local fine-tune for **Moroccan Darija** |
| **Tiny** (`.en` / multilingual) | `whisper.cpp` | 75 MB | Fastest draft transcription |
| **Base** (`.en` / multilingual) | `whisper.cpp` | 142 MB | Fast everyday transcription |
| **Small** (`.en` / multilingual) | `whisper.cpp` | 466 MB | Balanced speed and accuracy |
| **Medium** (`.en` / multilingual) | `whisper.cpp` | 1.5 GB | High accuracy |
| **Large v3 Turbo** (multilingual) | `whisper.cpp` | 1.6 GB | Highest accuracy across languages |

- Uses **Silero VAD v6.2.0** (`ggml-silero-v6.2.0.bin`) for clean voice activity segmentation.
- Supports loading **custom GGML Whisper models** from disk.
- **Formatting & editing:** Inline transcript editor, configurable max characters per line (default 34), max lines (default 1), max duration (default 9.0 s), **Remove punctuation**, and **Close gaps** (holds each caption smoothly until the next one starts).
- **Exports:** Standard `.srt`, `.vtt`, Premiere Pro native caption import, or **Word-by-Word Animated Captions**.

### Animated Word-by-Word Captions (Premiere Pro `.mogrt`)

Every animated caption lands on a dedicated `Smoothy Captions` track as an editable **Motion Graphics Template** clip in Premiere's Essential Graphics panel — reusing the template project item after the first clip for fast imports.

| Style | Availability | Font (Bundled OFL) | Description |
| --- | --- | --- | --- |
| **Outline** | **Free** (position adjustable; full styling in Pro) | Inter Display ExtraBold | Crisp white lettering with a dark stroke; the active spoken word highlights in Smoothy Lime (`#92F388`). |
| **Box Highlight** | **Smoothy Pro** | Plus Jakarta Sans ExtraBold | High-contrast pill box with word-by-word reveal and subtle fade-in after pauses. |
| **Word Rise** | **Smoothy Pro** | Inter Display Bold | Each word fades and rises smoothly from below on exact spoken timings. |
| **Word Slide** | **Smoothy Pro** | Inter Display Bold | Editorial horizontal reveal where each word glides in from the right. |

- **Live 16:9 preview:** Preview every style over video inside the Captions tab before sending to Premiere.
- **Automatic font installation:** `Inter Display` and `Plus Jakarta Sans` ship inside SmoothyApp (`smoothyapp-cep/fonts/`) and are copied automatically to your user fonts folder (and registered in `HKCU` on Windows) before the first send. Restart Premiere once after initial font installation so Premiere picks up the new fonts.

---

## 4. Local Audio Cleanup

Clean dialogue and split audio stems locally with neural models — no subscriptions, uploads, or per-minute fees.

- **Three processing modes:**
  - **Denoise** — Removes fan noise, hiss, hum, AC, and room ambience (`UVR-DeNoise-Lite.pth`) without touching music separation, keeping voices natural.
  - **Separate** — Splits a recording or track into independent **Speech** and **Music** WAV stems (`UVR-MDX-NET-Inst_HQ_3.onnx`).
  - **Isolate** — Strips both background music and room noise in one pass for clean dialogue.
- **Interactive preview:** Built-in stem player with **Solo / Mute** and **Original comparison**, plus adjustable **Strength** blending so you can keep natural room tone.
- **Hardware acceleration:** Automatically detects and configures **Apple MPS (CoreML/Metal)** on macOS, **CUDA** on NVIDIA GPUs, **DirectML** on Windows AMD/Intel GPUs, and falls back cleanly to **CPU**.
- Powered by an isolated local Python 3.12 runtime running `python-audio-separator` (`0.30.2`), PyTorch, and ONNX Runtime.

---

## 5. ShortsCuts & Phone Touch Remote

![ShortsCuts Desktop Deck and Phone Touch Remote](images/shortscuts-showcase.png)

Turn repetitive Premiere Pro clicks into single-key hotkeys or tap-to-apply buttons on your phone.

- **Action types:** Apply Premiere **video effects**, **audio effects**, **video/audio transitions** (with edge & duration controls), **saved presets**, or **multi-action combos** (run several actions in sequence with one trigger).
- **Desktop hotkeys:** Assign global keyboard shortcuts directly to any key in your deck.
- **Phone touch deck over Wi-Fi:** Scan the generated QR code from your phone or tablet on the same local network to open a live, responsive touch deck — no app store install or cloud account required.
- **Folders & search:** Organize keys into folders (e.g., *Looks*, *Audio*, *Transitions*) and filter instantly.
- **Plan limits:** **6 keys free forever**; **unlimited keys** with Smoothy Pro.

---

## 6. Video Compressor

Compress exports and review drafts locally using bundled FFmpeg with automatic hardware encoder detection:

- **Hardware encoders:** Apple **VideoToolbox** (`h264_videotoolbox` / `hevc_videotoolbox`) on macOS, **NVENC / AMF / QSV** on Windows, **VAAPI / NVENC** on Linux, plus software `libx264` / `libx265` fallback.
- **Flexible targets:** Compress by **target file size (MB)**, quality preset, or resolution scaling for Discord, Slack, social uploads, or client review links.

---

## 7. Assets (SVG, Background Removal & 4× Upscaling)

Prepare graphics and cutouts locally and send them straight to Premiere Pro:

- **SVG & Image to PNG:** Convert vectors and raster formats to high-resolution transparent PNGs with `sharp`.
- **Local Background Removal:** Powered by **BiRefNet general v1** (ONNX, SHA-256 verified, downloaded once on first use) via `onnxruntime-node`.
- **Local 4× Image Upscaling:** Powered by **Real-ESRGAN x4plus** (Qualcomm AI Hub ONNX export v0.63.0, SHA-256 verified).
- **One-click NLE handoff:** Send processed PNGs directly into your Premiere Pro project bin.

---

## 8. Stock Footage, Bundled SFX & Audio Library

### Stock Footage
Search and import royalty-free B-roll directly into your project:
- **Always included (no keys needed):** [Wikimedia Commons](https://commons.wikimedia.org/), [Internet Archive](https://archive.org/), and [NASA Image and Video Library](https://images.nasa.gov/).
- **Official builds also include:** [Coverr](https://coverr.co/) and [Pixabay](https://pixabay.com/) (served via `SMOOTHY_STOCK_SERVICE_URL` so provider API keys never ship in the client).
- Every clip surfaces its creator, source link, and license summary before import.

### Bundled Sound Effects (26 Ready-to-Use WAVs)
- Ships directly inside the desktop installer — works 100% offline.
- Categories: **Whooshes & swipes**, **Hits & impacts**, **Risers & drops**, **Pops & clicks**, **Chimes & UI**, **Glitch & digital**, and **Foley**.
- Includes 20 SmoothyEdit original synthesized SFX and 6 CC0 sounds from Freesound & Kenney (see [Open-Source Credits](OPEN-SOURCE.md#6-bundled-sound-effects-sfx-library)).

### Audio Library
- Browse, filter by genre/mood, preview, save MP3s, and send tracks to Premiere from an unofficial YouTube Audio Library archive index.
- Favorites stay local by default; optional anonymous archive favorite sharing can be toggled off in **Licenses & credits** (no local filenames or audio are ever shared).
- Always verify each track's original license and attribution terms before publishing.

---

## 9. Agent Bridge & Timecoded Review (Pro)

![Agent Bridge and Timecoded Review](images/agent-bridge.png)

Connect **Claude Code**, **Cursor**, **Codex**, or any **Model Context Protocol (MCP)** client directly to your local edit via a secure, loopback-only server (`http://127.0.0.1:3778/mcp`).

- **15 local MCP tools** covering project inspection, media probing, contact sheets, neural audio cleanup, Whisper DTW word transcription, phrase-based cut lists, edit verification diffs, headless multi-track timelines, macOS Apple Vision face/hand analysis, Wikimedia photo sourcing with `CREDITS.txt`, music beds, SFX placement, and FCP7 XML round-trips to Premiere Pro.
- **Timecoded Review UI:** Scrub your Premiere sequence or headless agent render, draw **box / arrow / pen markup** directly on frames, and attach timecoded notes for your AI agent to address and reply to.
- **Approval-gated security:** Every destructive or write action requires explicit approval in the desktop app.

Read the complete technical guide in **[`AGENT-BRIDGE.md`](AGENT-BRIDGE.md)**.

---

## 10. Community & Optional Studio Cloud

![Editors Community Chat](images/community-chat.png)

- **Community Chat (Free):** Built-in real-time chat room for Premiere Pro and DaVinci Resolve editors — share presets, ask workflow questions, and troubleshoot without leaving the app (guest or signed-in profiles, text-only moderation rules).
- **Optional Cloud Studio (Credits):** Sign in with a Smoothy account (free accounts include **100 monthly Studio credits**) for optional cloud AI tools — shorts discovery, hooks, titles, descriptions, AI Photos, and Chat. Studio can be hidden or ignored completely if you only use local tools.

---

## 11. Free vs. Smoothy Pro vs. Studio Credits

SmoothyApp is **open-source (MIT)**. Every tool that is free today stays free forever:

| Capability | Free Forever | Smoothy Pro | Studio Credits |
| --- | :---: | :---: | :---: |
| Multicam Auto-Switch (Premiere & Resolve Free) | ✅ | ✅ | — |
| Silence Removal & Local Retake Detection | ✅ | ✅ | — |
| Local Captions (11 Whisper / Darija models, SRT/VTT) | ✅ | ✅ | — |
| Animated Word-by-Word Captions — **Outline** (+ screen position) | ✅ | ✅ | — |
| Animated Word-by-Word Captions — **Box, Rise, Slide & full custom styling** | — | ✅ | — |
| Local Audio Cleanup (Denoise, Separate, Isolate) | ✅ | ✅ | — |
| Video Compressor & Local Assets (SVG, BiRefNet, Real-ESRGAN) | ✅ | ✅ | — |
| Stock Footage, Bundled SFX & Audio Library | ✅ | ✅ | — |
| ShortsCuts Desktop Deck & Phone Remote | Up to **6 keys** | **Unlimited** | — |
| Agent Bridge (Local MCP Server & Long-Form Pipeline) | — | ✅ | — |
| Community Chat | ✅ | ✅ | — |
| Cloud Studio (Shorts AI, Chat, AI Photos) | 100 credits/mo | 2,000 credits/mo | Uses credits |
