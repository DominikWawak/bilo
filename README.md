<img src="public/favicon.svg" width="64" align="left" style="margin-right:16px;margin-bottom:4px">

# Bilo Notes

[![CI](https://github.com/DominikWawak/bilo/actions/workflows/ci.yml/badge.svg)](https://github.com/DominikWawak/bilo/actions/workflows/ci.yml)
[![Release](https://github.com/DominikWawak/bilo/actions/workflows/release.yml/badge.svg)](https://github.com/DominikWawak/bilo/actions/workflows/release.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-black.svg)](LICENSE)
![Version](https://img.shields.io/badge/version-0.3.1-black)
![Platform](https://img.shields.io/badge/platform-macOS%20%7C%20Linux%20%7C%20Windows-black)

Local-first notes, calendar and focus app that your coding agent can read and write over MCP. Rich-text editor with slash commands, calendar, stand-up briefs, focus sessions, Jira tickets, and encrypted GitHub sync.

Built with **Tauri 2** (Rust) + **React** + **Tiptap**.

---

## Quick start

### Requirements

| Tool | Version |
|------|---------|
| Node.js | 20+ |
| Rust | stable (`rustup default stable`) |
| Cursor CLI or Kiro agent | For AI features |

macOS Reminders and the `@` reminder badge are macOS-only. All other features work on Linux and Windows.

### Linux — extra system dependencies

```bash
sudo apt-get install -y \
  libwebkit2gtk-4.1-dev libappindicator3-dev \
  librsvg2-dev patchelf libssl-dev libgtk-3-dev
```

### Install & run (development)

```bash
git clone https://github.com/DominikWawak/bilo.git
cd bilo
npm install
npm run tauri dev
```

Frontend-only (no Tauri shell — Jira, Reminders, and AI will not work):

```bash
npm run dev
# → http://localhost:1420
```

### Build

```bash
npm run tauri build
```

| Platform | Output |
|----------|--------|
| macOS | `.dmg` in `src-tauri/target/release/bundle/dmg/` |
| Linux | `.AppImage` + `.deb` in `src-tauri/target/release/bundle/` |
| Windows | `.msi` + NSIS installer in `src-tauri/target/release/bundle/` |

### Install from release

Push a version tag to trigger a release build for all three platforms:

```bash
git tag v0.1.0 && git push origin v0.1.0
```

GitHub Actions builds macOS (universal), Linux (AppImage + deb), and Windows (MSI + NSIS) and attaches all artifacts to a draft release.

### macOS — "Bilo Notes is damaged and can't be opened"

macOS Gatekeeper blocks unsigned apps downloaded from the internet. Run this once in Terminal after moving the app to `/Applications`:

```bash
xattr -cr "/Applications/Bilo Notes.app"
```

Or right-click the `.app` → **Open** to bypass the warning manually.

---

## What you can do

| Area | Capability |
|------|------------|
| Write | Blank canvas editor, dedicated title field, note timestamp |
| Structure | Sections (tree), fold/collapse, move notes between sections |
| Format | Headings, lists, todos, tables, code, quotes, dividers |
| Embed | Mermaid diagrams, images (resizable), PDFs (inline viewer), doodles, calculator |
| Calendar | Month / week / day views, auto-resize, `/log` blocks, `@` reminders |
| Search | Global palette (⌘K), in-note find (⌘F) |
| Agents | MCP server for Claude Code, Kiro, Cursor, Codex; editable skill file; stand-up briefs; focus sessions |
| Integrate | Jira ticket cards, macOS Reminders, GitHub sync |
| Zoom | Pinch / Ctrl+scroll on note canvas |

---

## UI tour

### Editor

Blank writing surface. Corner **≡** opens the sidebar. Each note has a title field and created/updated timestamp.

![Editor demo](https://github.com/DominikWawak/bilo/raw/main/docs/gifs/editor.gif)

### Slash commands

Type `/` anywhere in a note to open the command menu.

![Slash menu demo](https://github.com/DominikWawak/bilo/raw/main/docs/gifs/slash-menu.gif)

| Command | Action |
|---------|--------|
| `/h1` `/h2` `/h3` | Headings |
| `/list` | Bullet list |
| `/ordered` | Numbered list |
| `/todo` | Interactive checkbox list |
| `/table` | 3×3 table |
| `/code` | Code block |
| `/quote` | Blockquote |
| `/divider` | Horizontal rule |
| `/log` | Dated log block (shows on calendar) |
| `/diagram` | Mermaid diagram block |
| `/image` | Image from file picker (drag-resize handle) |
| `/pdf` | PDF attachment with inline viewer |
| `/doodle` | Freehand sketch canvas (pen/eraser, export PNG) |
| `/calculate` | Inline calculator (click or keyboard input) |
| `/jira` | Paste a Jira URL → inline ticket card |
| `/agent` | How your connected agent works with this note |

### Sidebar & sections

Create notes, organize into indented sections, fold sections, toggle **Show on calendar** per section, delete/rename from the section menu.

![Sidebar demo](https://github.com/DominikWawak/bilo/raw/main/docs/gifs/sidebar.gif)

### Calendar

Open from sidebar **Calendar** tab. Auto-switches month → week → day based on window width. Click a day to drill into day view. Shows:

- Notes in sections with **Show on calendar** enabled
- `/log` block entries on their log date
- `@` reminder badges from notes

![Calendar demo](https://github.com/DominikWawak/bilo/raw/main/docs/gifs/calendar.gif)

### Search

**⌘K** — search all notes (title + body, in-memory index).  
**⌘F** — find within the current note.

![Search demo](https://github.com/DominikWawak/bilo/raw/main/docs/gifs/search.gif)

### Rich blocks

Todo lists and tables via slash commands.

![Blocks demo](https://github.com/DominikWawak/bilo/raw/main/docs/gifs/blocks.gif)

### Settings

Full-page settings (⚙ in sidebar footer). Searchable sections for Agent (MCP, skill file, stand-up), Jira, GitHub sync, and import.

![Settings demo](https://github.com/DominikWawak/bilo/raw/main/docs/gifs/settings.gif)

---

## Agents (MCP)

Bilo is an MCP server for your coding agent. Claude Code, Kiro, Cursor, Codex or any MCP client can write notes, log work, manage tasks and calendar entries, run focus sessions, prepare your stand-up and work your Jira tickets. It runs over stdio on your machine: no API key, no network port.

### Setup

1. Open Bilo → **Settings → Agent** and turn on **Allow agents to use Bilo**. Keep Bilo open while the agent works.
2. Add Bilo to your agent. Settings → Agent shows the exact command for your machine; on macOS:

   ```sh
   claude mcp add --scope user bilo -- /Applications/Bilo.app/Contents/MacOS/app mcp
   ```

   Kiro (`~/.kiro/settings/mcp.json`), Cursor (`~/.cursor/mcp.json`) and Claude Desktop use:

   ```json
   { "mcpServers": { "bilo": { "command": "/Applications/Bilo.app/Contents/MacOS/app", "args": ["mcp"] } } }
   ```

3. In Settings → Agent, install the **skill file** (to `~/.claude/skills/bilo/SKILL.md`, `~/.kiro/skills/bilo/SKILL.md`, or a project folder). You can edit it there; connected agents also receive it as MCP instructions.

### What agents can do

32 tools (see `shared/contract.json`), including `bilo_get_context`, `bilo_create_note` / `bilo_append_markdown` for write-ups, `bilo_append_log_entry`, `bilo_append_tasks` / `bilo_set_task_checked`, `bilo_upsert_calendar_entry`, `bilo_get_standup_brief`, `bilo_start_focus` / `bilo_end_focus` / `bilo_capture_thought`, and `bilo_jira_*`. Prompts: `standup`, `plan-day`, `focus`, `wrap-up`, `ticket-writeup` (in Claude Code: `/mcp__bilo__standup`).

### Your controls

- Agent access is **off** until you turn it on.
- Share every note, or only chosen sections.
- Jira access for agents is **off**, **read**, or **read and write**. Bilo makes the Jira call; the agent never sees your token.
- Every call is listed under **Settings → Agent → Agent activity**.

### Stand-up and focus without an agent

The sidebar footer has **Stand-up** (builds today's brief into a dated note) and **Focus** (a timed session with a goal; park stray thoughts in your Inbox).

---

## Reminders (`@`)

Type `@` at the start of a line:

| Preset | Time |
|--------|------|
| Today | 5:00 PM |
| Tomorrow | 9:00 AM |
| This Friday | 9:00 AM |
| Next Monday | 9:00 AM |
| Pick date & time… | Custom picker overlay |

Creates a badge in the note and adds a **macOS Reminder** (syncs to iPhone via iCloud). Reminders also appear on the in-app calendar.

---

## Jira

**Settings → Jira**: Base URL, email, API token ([create at Atlassian](https://id.atlassian.com/manage-profile/security/api-tokens)).

- Paste a Jira link → auto-converts to inline ticket card
- `/jira` → paste URL in overlay
- Click ticket → opens in system browser

---

## GitHub sync

**Settings → GitHub Sync**

- Repository URL + personal access token (`repo` scope)
- **Push** / **Pull** notes + sections as JSON
- Auto-sync interval: manual, 5 min, 15 min, 1 hour

Data keys synced: `bilo-notes-store`, `bilo-sections-store`.

---

## Sync encryption

**Settings → Sync Encryption** — optional, off by default.

When enabled, your notes are encrypted **before** being uploaded to any cloud service (GitHub, Google Drive, OneDrive). Even if someone gains access to your repository or cloud storage, the data is unreadable without your passphrase.

### Algorithm

| Step | Detail |
|------|--------|
| Key derivation | PBKDF2-SHA-256, **600,000 iterations**, random 128-bit salt |
| Cipher | **AES-256-GCM** — authenticated encryption (tamper-proof) |
| IV | Random 96-bit, generated fresh on every push |
| Passphrase storage | **Never stored** — held in memory for the session only |

### What is uploaded

```json
{
  "encrypted": true,
  "salt": "<base64, random, not secret>",
  "iv": "<base64, random, not secret>",
  "ciphertext": "<base64 — your notes, unreadable without the passphrase>"
}
```

### How to use

1. Go to **Settings → Sync Encryption** and toggle **Encrypt synced data**
2. Enter a strong passphrase (the longer the better — it is never stored)
3. Push to any sync target — the uploaded file will be encrypted
4. On another device, toggle encryption on, enter the **same passphrase**, then Pull

> **Important:** if you forget your passphrase, the synced backup cannot be recovered. Store it in a password manager.

### Security properties

- Random salt + IV per push means identical notes produce different ciphertexts every time
- AES-GCM authentication detects any tampering — corrupted or modified data will fail to decrypt rather than silently producing garbage
- Key derivation (600k PBKDF2 iterations) makes brute-forcing the passphrase computationally expensive even with the full ciphertext
- The passphrase is cleared from memory when you close the settings panel or restart the app

---

## Google Drive sync

**Settings → Google Drive**

Sync your notes to a private file (`bilo_notes.json`) in your personal Google Drive.

### Setup (one-time)

1. Go to [Google Cloud Console → Credentials](https://console.cloud.google.com/apis/credentials)
2. Create a project → **Enable** the *Google Drive API*
3. Create an **OAuth 2.0 Client ID** → Application type: **Desktop app**
4. Under *OAuth consent screen*, set publishing status to **Testing** and add your email as a test user
5. Copy the **Client ID** and **Client Secret** into Settings → Google Drive → paste and click **Connect Google Drive**
6. Your browser opens for sign-in — return to the app when done

After connecting, use **↑ Push** to upload and **↓ Pull** to restore notes on any device.

> Tokens are stored locally at `~/.bilo/google_tokens.json` and refresh automatically.

---

## Import

**Settings → Import**

| Source | Description |
|--------|-------------|
| Notes JSON | Load from a file path (merge/replace by note ID) |

---

## Keyboard shortcuts

| Shortcut | Action |
|----------|--------|
| ⌘N | New note |
| ⌘K | Global search |
| ⌘F | Find in note |
| Esc | Close search / sidebar / settings |
| Ctrl + scroll | Zoom note canvas (0.5×–2.5×) |

---

## Data storage

All note data is stored locally in the Tauri webview's `localStorage`:

| Key | Contents |
|-----|----------|
| `bilo-notes-store` | Notes array |
| `bilo-sections-store` | Sections array |
| `bilo-ai-runtime-settings` | AI + Jira settings |
| `bilo-sync-*` | GitHub sync config |
| `bilo-automation-schedule` | Automation schedule |

No cloud unless you enable GitHub sync.

---

## Project structure

```
bilo/
├── src/                  React frontend
│   ├── App.tsx           Shell, routing, agent relay wiring
│   └── features/
│       ├── notes/        Tiptap editor, sidebar, stores
│       ├── calendar/     Month/week/day views
│       ├── agent/        MCP relay handler, skill file, agent settings
│       ├── document/     Pure document API (agent writes)
│       ├── focus/        Focus sessions and focus bar
│       ├── standup/      Stand-up brief builder
│       ├── settings/     Settings page
│       ├── search/       Search palette + index
│       ├── jira/         Ticket fetch + display
│       └── tasks/        Background task status bar
├── src-tauri/            Rust backend (Tauri commands, `mcp` stdio server, local relay)
├── shared/contract.json  Generated MCP tool catalog (npm run gen:contract)
├── docs/gifs/            README demo GIFs
└── scripts/              Utility scripts
```

---

## Scripts

```bash
npm run dev          # Vite dev server (port 1420)
npm run build        # Production frontend build
npm run tauri dev    # Full desktop app
npm run tauri build  # macOS .dmg
npm test             # Vitest unit tests
npm run lint         # ESLint
```

### Re-record README GIFs

Requires [gifski](https://gif.ski/) (`brew install gifski`) and Playwright (dev dependency).

```bash
npm run dev   # in one terminal
node scripts/capture-readme-gifs.mjs
```

The script clears `localStorage`, seeds demo data, captures frames, and writes GIFs to `docs/gifs/`. No personal notes are included.

---

## CI / releases

| Workflow | Trigger | Output |
|----------|---------|--------|
| `.github/workflows/ci.yml` | PR + push to `main`/`dev` | macOS build artifact |
| `.github/workflows/release.yml` | Tag `v*.*.*` | Draft release + universal `.dmg` |
| Dependabot | Weekly | npm, Cargo, GitHub Actions updates |

---

## Platform notes

| Feature | macOS | Linux | Windows |
|---------|-------|-------|---------|
| Rich text editor | ✓ | ✓ | ✓ |
| Calendar | ✓ | ✓ | ✓ |
| Jira tickets | ✓ | ✓ | ✓ |
| Search | ✓ | ✓ | ✓ |
| AI (Cursor/Kiro) | ✓ | ✓ | ✓ |
| GitHub sync | ✓ | ✓ | ✓ |
| Reminders (`@`) | ✓ macOS only | — | — |
| PDF inline viewer | ✓ | ✓ | ✓ |

**macOS**: If you see "damaged and can't be opened", run `xattr -cr "/Applications/Bilo Notes.app"` in Terminal.

**Agent says "Bilo is not running"**: open the Bilo app first; the agent's `mcp` process talks to it. If calls fail with "agent access is turned off", enable it in Settings → Agent.

---

## License

[MIT](LICENSE) © 2026 Dominik Wawak
