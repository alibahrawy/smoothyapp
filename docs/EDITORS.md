# Editor Setup & Integration Guide

SmoothyApp integrates directly with **Adobe Premiere Pro** (macOS & Windows) and **DaVinci Resolve Free** (macOS, Windows & Linux). You can switch between editors at any time from the bottom-left editor selector inside SmoothyApp.

---

## 1. Adobe Premiere Pro

### Supported Versions
- **Premiere Pro 25.x and 26+** on macOS (Apple Silicon) and Windows (x64).
- Connects via the bundled **CEP Extension (`com.smoothyedit.autocut`, v1.6.8)** over an authenticated loopback WebSocket (`ws://127.0.0.1:3456`).

### Automatic Installation
1. Install and launch **SmoothyEdit** (`SmoothyApp`).
2. On startup, SmoothyApp automatically installs or updates the bundled CEP extension into your system/user CEP extensions folder and ensures the Premiere `PlayerDebugMode` flag is enabled if needed.
3. Open **Adobe Premiere Pro**.
4. Open the panel via **Window → Extensions → SmoothyEdit Bridge**.
5. The bottom-left status indicator in SmoothyApp will switch to **Premiere Pro · Connected**.

### After Updating SmoothyApp
Whenever SmoothyApp updates to a new version (especially when CEP updates, such as **1.6.8** in 3.6.0):
1. Quit and restart **Premiere Pro** so it loads the refreshed CEP host script and `.mogrt` templates.
2. Reopen **Window → Extensions → SmoothyEdit Bridge**.
3. Click **Refresh** inside SmoothyApp to re-read your active sequence.

### How Premiere Workflows Work
- **Multicam:** SmoothyApp duplicates your active sequence first, binds the job to that duplicate across tab switches, and performs **video-only native clip moves** (capability protocol v2). The speaking camera moves to the top selected video track with the alternate angle enabled underneath; continuous audio (`A1`/`A2`), direct clip effects, keyframes, and nested sequences are preserved.
- **Animated Word-by-Word Captions (`.mogrt`):** SmoothyApp copies the required bundled OFL font (`Inter Display` or `Plus Jakarta Sans`) into your user font directory (and registers it under `HKCU` on Windows) before the first send. Restart Premiere once if a font was newly installed. The first caption imports the `.mogrt` template; subsequent captions copy that template item cleanly on the `Smoothy Captions` track.
- **ShortsCuts:** Reads your Premiere effects, transitions, and presets catalog through the CEP panel and applies actions directly to your selected timeline clips.
- **Stock, SFX & Assets:** Downloads/converts media locally and imports assets straight into your active Premiere Pro project.

### Troubleshooting Premiere Pro
| Symptom | Fix |
| --- | --- |
| Panel doesn't appear under `Window → Extensions` | Restart SmoothyApp once (to reinstall CEP), then fully quit and relaunch Premiere Pro. |
| Status stays `Not connected` | Make sure the **SmoothyEdit Bridge** panel is actually open and visible in Premiere Pro (Premiere only runs a CEP extension while its panel is open). |
| Animated caption font falls back to a system font | SmoothyApp installs `Inter Display` / `Plus Jakarta Sans` on the first send. Quit and reopen Premiere Pro once so Premiere refreshes its font list. |
| Port `3456` conflict | Close duplicate SmoothyApp instances and verify no local firewall blocks `127.0.0.1:3456`. |

---

## 2. DaVinci Resolve Free

### Supported Versions & Platforms
- **DaVinci Resolve Free** (and Studio) on **macOS**, **Windows**, and **Linux** (x64 & ARM64).
- Connects through **local Lua helper scripts** — no paid Resolve Studio Python/External API license required.

### Setup Steps
1. Open SmoothyApp and switch the editor selector at the bottom-left to **Resolve**.
2. Follow the in-app prompt to install the Smoothy Lua connector into Resolve's `Scripts/Utility` folder.
3. Open **DaVinci Resolve** and open your project/timeline.
4. Once per Resolve session, start the connector from the menu bar:
   **Workspace → Scripts → Smoothy Connector**
5. SmoothyApp will detect the active Resolve timeline and exchange file-backed receipts automatically.

For a step-by-step walkthrough, see the online guide: **[Smoothy Connector for DaVinci Resolve Free](https://smoothyedit.com/blog/smoothy-connector-resolve-free)**.

### How Resolve Free Handoffs Work
- SmoothyApp exchanges **file-backed assets** with the Lua connector: FCP7 timeline XML, `.srt` subtitle files, transparent `.png` assets, `.mp4` media, and `.mp3`/`.wav` audio.
- Every send is gated on a native receipt from the Resolve connector so SmoothyApp confirms the import succeeded.

### Known Resolve Free Limitations
Because Resolve Free's timeline interchange is XML-based:
- Generated timelines accurately carry **cuts, source in/out timing, camera angles, and selected audio channels**.
- **Color grades, Fusion/OpenFX effects, transforms, audio fades, automation, and Fairlight mixer processing are not copied** into the newly generated XML timeline.
- Always review the imported timeline alongside your original before continuing to grade or mix.

---

## 3. Standalone (No Editor Required)

You can use many SmoothyApp tools without opening Premiere Pro or DaVinci Resolve at all:
- **Captions:** Drop any local audio or video file to transcribe locally and export `.srt` / `.vtt`.
- **Local Audio Cleanup:** Drop any audio/video file to denoise, separate stems, preview Solo/Mute, and export WAVs.
- **Video Compressor:** Batch-compress any local video file.
- **Assets:** Convert SVGs, remove backgrounds (BiRefNet), and 4× upscale images (Real-ESRGAN) to local PNGs.
- **Agent Bridge (Pro):** Build complete headless multi-track edits (`smoothy_edit`), render review proxies (`smoothy_render`), and optionally export FCP7 XML later when ready for Premiere Pro.
