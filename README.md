# Claude Workspace Sidebar

<p align="center">
  <img src="media/icon.svg" width="96" height="96" alt="Claude Workspace Sidebar">
</p>

<p align="center">
  <a href="https://github.com/Su-1003/claude-ws-sidebar"><img src="https://img.shields.io/github/license/Su-1003/claude-ws-sidebar?label=license&labelColor=333&color=00897B" alt="License"></a>
  <a href="#install"><img src="https://img.shields.io/badge/platform-VS_Code-007ACC?labelColor=333" alt="Platform"></a>
  <img src="https://img.shields.io/badge/language-JavaScript-F7DF1E?labelColor=333" alt="Language">
  <img src="https://img.shields.io/badge/engine-VS_Code_1.85%2B-2c3e6b?labelColor=333" alt="VS Code Engine">
  <img src="https://img.shields.io/badge/build_step-none-8e44ad?labelColor=333" alt="Build Step">
  <img src="https://img.shields.io/badge/extension-local%2Fsideload-blue?labelColor=333" alt="Extension Type">
</p>

<p align="center">
  A workspace-aware session sidebar for Claude Code in VS Code —<br>
  groups sessions by workspace and switches the active workspace in one click, like Codex, DSH and Claude Desktop.
</p>

<p align="center">
  <a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a>
</p>

---

### What is this

A **VS Code sidebar extension** that groups your local Claude Code CLI sessions by multi-root workspace, with one-click resume and switching.

| license | MIT | dependencies | none | build step | none |
|---|---|---|---|---|---|
| **platform** | VS Code | **engine** | 1.85+ | **tested on** | Windows 11 |

### Features

- **Workspace tree in sidebar** — Activity bar icon shows workspaces flat at the root:
  - Workspace name + session count; **current workspace** marked `当前`, with an accent-colored folder-with-check icon
  - Expanded view shows recent sessions: title (from first user message) and relative timestamp
- **Switch workspace** — Moves the target workspace to the **first position** of the VS Code workspace folder list (persisted to the `*.code-workspace` file). The official Claude panel uses the first folder as the working directory for new sessions, so after switching, **new sessions start in the target directory**; all workspaces stay in the tree at all times
- **Status bar** — Always shows the current workspace; click to switch
- **Accent color** — Toolbar palette button or the "Choose Accent Color" command:
  - 12 built-in candidates (blue / teal-green / purple-pink / orange-yellow / red-gray, with color dots), plus custom hex input
  - Applied to editor strings, HTML/XML tags, and inline code in chat & previews; scoped to the current theme by default
  - The current-workspace icon uses the accent color too
- **One-click session resume** — Clicking a session prefers the official Claude Code extension (`claude-vscode.editor.open`); falls back to terminal + `claude --resume <id>` if unavailable
- **Context menu** — Resume / Open in terminal / Rename / Copy session ID / Reveal in folder / Delete
  - Rename only affects the sidebar (stored in extension globalState), not Claude's jsonl files
  - Delete **moves** to `<projects>/.trash/` (timestamp-prefixed filename) — not permanent, restore from the toolbar; entries older than `trashKeepDays` (14 days by default) are moved to the OS Recycle Bin on startup
- **New session** — Create in any workspace, via terminal or official panel
- **Workspace actions** — Click workspace for menu: new session / open in new window / open in current window / reveal in explorer / copy path
- **Title bar buttons** — New session, switch workspace, refresh, restore from trash, choose accent color

### Data Sources

- **Workspace list**: reads `workspaceFile` from settings; if empty, falls back in order: last remembered workspace file → the currently open `*.code-workspace` → a `*.code-workspace` in the current or parent directory → the first workspace folder
- **Sessions**: Scans `~/.claude/projects/*/*.jsonl`, using the first user message as title and the session's `cwd` (top-level `cwd` on message lines, falling back to `environment.snapshot.workingDirectory`) for grouping
- **Grouping**: Sessions grouped by which workspace directory contains their working directory (longest prefix match)
- Unmatched sessions can be shown in an **Other locations** group (hidden by default)
- Sessions whose directory was renamed/deleted are marked with `· Original directory no longer exists`

### Installation

#### Option 1: From local folder (development / personal use)

1. Clone this repository anywhere
2. In VS Code: `Ctrl+Shift+P` → `Developer: Install Extension from Location...`
3. Select the cloned folder
4. `Developer: Reload Window`
5. New icon appears at the bottom of the activity bar

#### Option 2: From VSIX

```bash
npm install -g @vscode/vsce   # first time only
cd claude-ws-sidebar
vsce package                   # generates .vsix file
```

Then in VS Code: `Extensions` → `⋯` → `Install from VSIX...`, select the generated `.vsix`.

Uninstall: Find `Claude 工作空间` in Extensions view → Uninstall.

### Settings

| Key | Default | Description |
|---|---|---|
| `claudeWs.workspaceFile` | `""` | Path to multi-root workspace file; empty = auto-scan `workspaceRoot` |
| `claudeWs.workspaceRoot` | `""` | Fallback scan directory; empty = use current workspace root |
| `claudeWs.hiddenWorkspaces` | `[]` | Directory names to hide (case-insensitive) |
| `claudeWs.showOtherSessions` | `false` | Show "Other locations" group |
| `claudeWs.projectsDir` | `""` | Claude Code sessions dir; empty = `~/.claude/projects` |
| `claudeWs.maxSessionsPerWorkspace` | `8` | Max sessions shown per workspace |
| `claudeWs.preferOfficialPanel` | `true` | Prefer official extension to open sessions; off = always terminal |
| `claudeWs.newSessionUsesPanel` | `true` | New session uses official panel; off = terminal |
| `claudeWs.guardModelEnv` | `false` | Guard model IDs in `~/.claude/settings.json` (derived from `*_MODEL_NAME`) |
| `claudeWs.repatchScript` | `""` | Path to UI repatch script (empty = disabled) |
| `claudeWs.syncGlobalOnChange` | `false` | Watch CLAUDE.md and sync to desktop mirror (requires script + dst) |
| `claudeWs.syncGlobalScript` | `""` | Sync script absolute path |
| `claudeWs.syncGlobalDst` | `""` | Mirror destination CLAUDE.md path |
| `claudeWs.backupOnStart` | `false` | Incremental backup on startup (requires backup script) |
| `claudeWs.backupScript` | `""` | Backup script absolute path |
| `claudeWs.trashKeepDays` | `14` | Move trashed sessions older than N days to the OS Recycle Bin on startup; `0` = keep forever |
| `claudeWs.trashPruneScript` | `""` | Trash-prune script (`prune-trash.ps1`) absolute path; empty = no auto-prune |
| `claudeWs.accentColor` | `#00bfff` | Accent color: editor strings, HTML/XML tags, chat inline code, current-workspace icon |
| `claudeWs.accentColorScope` | `currentTheme` | Accent scope: `currentTheme` applies to the current theme only; `allThemes` applies to all themes |
| `claudeWs.reorderOnSwitch` | `true` | Move the target workspace folder to the first position on switch (rewrites `*.code-workspace`); off = soft switch without touching the workspace file |

**How the model-ID guard works:** for each of Opus / Sonnet / Fable, the expected ID is derived from its `ANTHROPIC_DEFAULT_*_MODEL_NAME` display name (`Opus 5.5` → `claude-opus-5-5`; a trailing `(1M)` / `[1M]` and a leading `Claude` are ignored). Keep the display name in `Family Major[.Minor]` form; if a name cannot be parsed, that role is left untouched and a warning is written to the output channel.

### Known Limitations

- Claude **Desktop** (Cowork) sessions live in the cloud with no local files — this extension only lists **Claude Code CLI** local sessions
- The official `anthropic.claude-code` extension is closed-source; this is a separate sidebar running alongside it
- Session titles come from the first user message, not Claude's auto-generated title
- Auto-repatch, global sync, and backup features require external script configuration; out-of-the-box usage covers session browsing and switching only
- Switching relies on the observed behavior that the official Claude panel uses the first workspace folder as the new-session directory. If the official extension changes this, switching may stop affecting the new-session cwd. Set `claudeWs.reorderOnSwitch: false` to stop rewriting the workspace file and use the soft switch instead


---

## License

MIT
