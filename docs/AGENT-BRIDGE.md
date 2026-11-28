# Smoothy Agent Bridge (MCP Reference)

![Agent Bridge and Timecoded Review](images/agent-bridge.png)

The **Smoothy Agent Bridge** (included in **Smoothy Pro**) embeds a local, loopback-only **Model Context Protocol (MCP)** server directly inside SmoothyApp (`http://127.0.0.1:3778/mcp`). It lets AI coding agents such as **Claude Code**, **Cursor**, or **Codex** inspect your edit, extract frames, run Smoothy's local media/AI engines, assemble full headless edits, export FCP7 XML to Premiere Pro, and respond to your timecoded frame markup notes.

---

## 1. Quick Start: Connect an AI Agent

1. Open SmoothyApp and navigate to the **Agent** tab.
2. Enable **Agent access** (requires Smoothy Pro).
3. Copy the one-click setup command or MCP JSON configuration from the panel.

### Claude Code Example
```bash
claude mcp add --transport http smoothy \
  http://127.0.0.1:3778/mcp \
  --header "Authorization: Bearer <your-token>"
```

### Generic MCP JSON Configuration
```json
{
  "mcpServers": {
    "smoothy": {
      "type": "http",
      "url": "http://127.0.0.1:3778/mcp",
      "headers": {
        "Authorization": "Bearer <your-token>"
      }
    }
  }
}
```

### Local Endpoints & Discovery Files
| Endpoint / File | Purpose |
| --- | --- |
| `http://127.0.0.1:3778/mcp` | MCP Streamable HTTP endpoint (JSON responses & SSE; falls back through ports `3778–3797` if busy) |
| `http://127.0.0.1:3778/health` | Unauthenticated liveness check |
| `http://127.0.0.1:3778/status` | Authenticated JSON snapshot for CLI/script clients |
| `http://127.0.0.1:3778/call` | Authenticated direct tool invocation endpoint |
| `http://127.0.0.1:3778/events` | Authenticated Server-Sent Events (SSE) activity stream |
| `<userData>/agent/agent.json` & `token` | Mode `0600` local discovery metadata and per-install bearer token |

Supported MCP protocol versions: `2024-11-05`, `2025-03-26`, `2025-06-18`, and `2025-11-25`.

---

## 2. Complete MCP Tool Surface (15 Tools)

Ask your agent to call `smoothy_status` first, followed by `smoothy_help` to load on-demand workflow playbooks (`engine`, `gotchas`, `workflow-longform`, `premiere`, `audio`).

| Tool | Actions / Capabilities |
| --- | --- |
| **`smoothy_status`** | Reports app version, active NLE connection, sequence metadata, bundled `ffmpeg`/`ffprobe`/`whisper-cli` paths & models, SFX folder, review counts, and preview target. |
| **`smoothy_help`** | Loads focused on-demand topic guides (`engine`, `gotchas`, `workflow-longform`, `premiere`, `audio`) without bloating MCP startup context. |
| **`smoothy_project`** | Inspects or refreshes the connected Premiere Pro / Resolve project and reads the Premiere ShortsCuts effect catalog. |
| **`smoothy_media`** | Probes media streams (`probe`), extracts individual cached JPEG frames (`frame`), or generates timecoded contact sheets (`sheet`). |
| **`smoothy_review`** | Sets a headless preview video (`preview`), reads editor timecoded notes & annotated frames (`list`), replies with changes (`reply`), opens review threads (`open`), or waits for editor feedback (`wait`). Creating and resolving notes is editor-only. |
| **`smoothy_timeline`** | Adds (`add`, up to 200) or clears (`clear`) sequence markers in the active NLE timeline (**approval required**). |
| **`smoothy_audio`** | Checks runtime state (`state`), installs the local Python audio engine (`setup`, approval required), measures noise floor/SNR/LUFS (`diagnose`), and runs neural `denoise`, `separate`, or `isolate` with strength blending, optional broadcast voice chain, lossless video muxing, or direct swap into a `smoothy_edit` timeline (`apply: true`). |
| **`smoothy_edit`** | Manages local headless multi-track JSON projects (`V1`/`V2`, `A1`/`A2`, `T1`): `new` (creates `Edit/Media/Graphics/Work`), `list`, `open`, `show`, `import`, atomic `ops` (`add`, `trim`, `split`, `move`, `remove`, `set`, `text`, `captions`, `cut`, `ripple_gaps`), `region` (virtual crop preserving source timecode), `undo`/`redo` (40 steps), `snapshot`/`versions`/`restore`, `cut_silence`, `multicam`, `transcribe`, `music_bed` (−33.5 LUFS under speech / −24 LUFS lifts), `sfx`, and `sfx_search`. |
| **`smoothy_render`** | Composites preview `frame` or `sheet` (preserving PNG/ProRes 4444 alpha), runs loudness/silence `analyze`, renders draft `proxy` MP4s (`Work/proxy/`), or exports final H.264/AAC MP4s (`export`, approval required). |
| **`smoothy_library`** | Searches YouTube Audio Library archive (`music`), stock video providers (`stock`), and Wikimedia Commons (`photo`, CC0/PD default or `cc-by` with author attribution); downloads after approval (`add`) and maintains `Edit/CREDITS.txt` (`credits`). |
| **`smoothy_engine`** | Runs bundled `ffmpeg`, `ffprobe`, or installed `whisper-cli` directly without a shell, strictly guarded against network URLs, unsafe filter plugins (`ladspa`/`lv2`/`frei0r`/`zmq`), and unapproved write paths; supports result caching and job progress/ETA. |
| **`smoothy_analyze`** | Runs long-form analysis jobs with caching: `transcribe_words` (Whisper DTW token onsets −0.15 s with filler flags), `envelope` (10 ms native-channel RMS dB + silence map), `loudness` (EBU R128 per range), `scene_cuts`, `glitch_check` (black/corrupt frame QA), `vision_faces` & `vision_hands_on_face` (macOS Apple Vision helper `smoothy-vision`), `layout_scan` (speaker-tile / share-screen region classifier), `models`, and `install_model`. |
| **`smoothy_cut`** | Resolves structured story cut lists (`cut_phrases` — silence-snapped, pause-tightened, filler-guarded, frame-accurate at source fps), verifies rendered audio against expected words (`verify_edit` via Whisper DTW + sequence diff), generates `.srt` captions (`captions`), and writes YouTube chapters + marker JSON (`chapters`). |
| **`smoothy_nle`** | Premiere Pro round-trip tools: `export_xml` (FCP7 `xmeml` v4 with Basic Motion eye-anchored zoom, Crop regions, linked A/V, chapter markers, and `.smoothy.json` state record — never overwrites prior versions), `import_xml` (verifies zero offline media, approval-gated import as a new sequence), and `live_diff` (reads the editor's live trims/splits/removals from Premiere and optionally rebuilds the headless edit after a snapshot). |
| **`smoothy_jobs`** | Lists (`list`), inspects (`status`), waits with ETA (`wait`), or cancels (`cancel`) background jobs. |

MCP resources exposed: `smoothy://status`, `smoothy://project`, `smoothy://capabilities`, and `smoothy://review`.

---

## 3. Timecoded Review & Markup

The **Agent** tab doubles as a real-time review player:
- Streams either the **connected Premiere/Resolve sequence** or any **headless agent preview file** over `smoothy-preview://` with byte-range seeking, frame stepping (`-1f` / `+1f`), mute, and fullscreen.
- Preserves native aspect ratios (vertical `9:16` clips are centered, never cropped).
- Draw **box, arrow, or freehand pen markup** on any frame and attach a timecoded note for the AI.
- The agent reads your notes via `smoothy_review`, makes the requested edit, and replies in the thread so you can verify and resolve each item.

---

## 4. Security & Privacy Model

- **Loopback only:** Binds exclusively to `127.0.0.1` — never exposed on your LAN or the internet.
- **DNS-rebinding protection:** Validates `Host` (`127.0.0.1`, `localhost`, `[::1]`) and rejects requests carrying a browser `Origin` header.
- **Per-install bearer token:** Every route except `/health` requires the secret token stored with `0600` permissions; payloads are capped at 2 MB.
- **No shell access:** `smoothy_engine` executes only the bundled `ffmpeg`, `ffprobe`, and installed `whisper-cli` binaries directly (`shell: false`), blocking all network protocols/URLs and unsafe filter plugins.
- **Path sandboxing:** Reads are restricted to media files inside home, app data, temp, or mounted volumes; writes are restricted to the open project directory, agent data folder, temp, or editor-approved folders.
- **Explicit approvals:** Mutating timeline actions, XML imports, model/runtime downloads, library downloads, external write folders, and final exports trigger an approval dialog inside SmoothyApp (supporting one-time or revocable per-session approval in **Settings → Agent**).
- **100% local media:** The Agent Bridge never uploads your footage, audio, or transcripts to Smoothy servers.
