# Claude 工作空间 / Claude Workspace Sidebar

<p align="center">
  <img src="media/icon.svg" width="96" height="96" alt="Claude Workspace Sidebar">
</p>

<p align="center">
  <a href="https://github.com/Su-1003/claude-ws-sidebar"><img src="https://img.shields.io/github/license/Su-1003/claude-ws-sidebar?label=license&labelColor=333&color=00897B" alt="License"></a>
  <a href="#安装"><img src="https://img.shields.io/badge/platform-VS_Code-007ACC?labelColor=333" alt="Platform"></a>
  <img src="https://img.shields.io/badge/language-JavaScript-F7DF1E?labelColor=333" alt="Language">
  <img src="https://img.shields.io/badge/engine-VS_Code_1.85%2B-2c3e6b?labelColor=333" alt="VS Code Engine">
  <img src="https://img.shields.io/badge/build_step-none-8e44ad?labelColor=333" alt="Build Step">
  <img src="https://img.shields.io/badge/extension-local%2Fsideload-blue?labelColor=333" alt="Extension Type">
</p>

<p align="center">
  给 VS Code 的 Claude Code 扩展加一个工作区会话管理侧栏 ——<br>
  像 Codex、DSH、Claude 桌面端一样按工作区分组显示会话，一键切换工作区。
</p>

<p align="center">
  <a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a>
</p>

---

### 这是什么

一个 **VS Code 侧栏扩展**，把 Claude Code CLI 的本地会话按多根工作区（multi-root workspace）分组显示，支持一键恢复和切换。

| license | MIT | dependencies | none | build step | none |
|---|---|---|---|---|---|
| **platform** | VS Code | **engine** | 1.85+ | **tested on** | Windows 11 |

### 功能

- **侧边栏工作区树** — 活动栏出现图标，工作区直接平铺在根节点：
  - 工作区名 + 会话数，**当前工作区**标 `当前`，图标换成强调色「文件夹 + 对勾」
  - 展开显示最近会话：标题（取自第一条用户消息）、相对时间
- **切换工作区** — 把目标工作区挪到 VS Code 工作区文件夹列表的**第一位**（写回 `*.code-workspace`）。官方 Claude 面板新建会话时以第一个文件夹为工作目录，因此切换后**新会话就落在目标目录**；四个工作区始终都在树上，随时可再切
- **状态栏** — 常驻显示当前工作区，点击可切换
- **强调色** — 工具栏调色盘按钮或命令「选择强调色」：
  - 内置 12 个候选色（蓝 / 青绿 / 紫粉 / 橙黄 / 红灰，带颜色圆点），支持自定义十六进制
  - 统一应用到编辑器字符串、HTML/XML 标签、聊天与预览里的行内代码；默认只对当前主题生效
  - 当前工作区图标同步使用强调色
- **一键恢复会话** — 点击会话优先用官方 Claude Code 扩展打开编辑器标签页（`claude-vscode.editor.open`）；官方扩展未安装或调用失败时，回退为「在该会话目录开终端 + `claude --resume <id>`」
- **右键菜单** — 恢复会话 / 终端打开 / 重命名 / 复制会话 ID / 在文件夹中显示 / 删除会话
  - 重命名仅保存在侧栏（扩展 globalState），不修改 Claude 的 jsonl 文件
  - 删除是**移入** `<projects>/.trash/`（文件名加时间戳前缀），不真删，可从工具栏恢复；超过 `trashKeepDays`（默认 14 天）的条目会在启动时移入 Windows 回收站
- **新建会话** — 可在任意工作区下新建，支持终端模式或官方对话面板
- **工作区操作** — 点击工作区弹出菜单：新建会话 / 新窗口打开 / 当前窗口打开 / 资源管理器定位 / 复制路径
- **标题栏按钮** — 新建会话、切换工作区、刷新、从回收站恢复、选择强调色

### 数据来源

- **工作区列表**：优先读取设置里的 `workspaceFile`；为空时依次回退：上次记住的工作区文件 → 当前打开的 `*.code-workspace` → 当前目录或上一级目录里的 `*.code-workspace` → 第一个工作区文件夹
- **会话列表**：扫描 `~/.claude/projects/*/*.jsonl`，取第一条用户文本作为标题、会话的 `cwd`（消息行顶层 `cwd`，没有时回退 `environment.snapshot.workingDirectory`）作为所属目录
- **分组规则**：按「会话目录位于哪个工作区目录下」归组（取最长路径前缀匹配）
- 不属于任何工作区的会话可收在 **其他位置** 分组（默认隐藏）
- 会话记录的目录被改名/删除时，行尾标注 `· 原目录已不存在`

<a id="install"></a>
### 安装

#### 方式一：从本地文件夹安装（开发/自用）

1. 克隆本仓库到任意位置
2. VS Code 中 `Ctrl+Shift+P` → 输入并执行 `Developer: Install Extension from Location...`
3. 选择克隆后的文件夹
4. `Developer: Reload Window` 重新加载
5. 活动栏底部出现新图标

#### 方式二：从 VSIX 安装

```bash
npm install -g @vscode/vsce   # 首次需要
cd claude-ws-sidebar
vsce package                   # 生成 .vsix 文件
```

然后在 VS Code 中 `Extensions` → `⋯` → `Install from VSIX...`，选择生成的 `.vsix` 文件。

卸载：扩展视图找到 `Claude 工作空间` → 卸载。

### 设置项

| 键 | 默认值 | 说明 |
|---|---|---|
| `claudeWs.workspaceFile` | `""` | 多根工作区文件路径；为空时自动扫描 `workspaceRoot` |
| `claudeWs.workspaceRoot` | `""` | 工作区文件为空时的回退扫描目录；为空则使用当前工作区根目录 |
| `claudeWs.hiddenWorkspaces` | `[]` | 不显示的目录名（大小写不敏感） |
| `claudeWs.showOtherSessions` | `false` | 显示「其他位置」分组 |
| `claudeWs.projectsDir` | `""` | Claude Code 会话目录，留空 = `~/.claude/projects` |
| `claudeWs.maxSessionsPerWorkspace` | `8` | 每个工作区最多显示的会话数 |
| `claudeWs.preferOfficialPanel` | `true` | 优先用官方扩展打开会话；关闭后一律开终端 |
| `claudeWs.newSessionUsesPanel` | `true` | 新建会话使用官方对话面板；关闭后用终端 |
| `claudeWs.guardModelEnv` | `false` | 守护 `~/.claude/settings.json` 中的模型 ID（按 `*_MODEL_NAME` 反推） |
| `claudeWs.repatchScript` | `""` | Claude 扩展 UI 补丁恢复脚本路径（为空则不启用） |
| `claudeWs.syncGlobalOnChange` | `false` | 监听 CLAUDE.md 变化并同步到桌面端（需配置脚本和镜像路径） |
| `claudeWs.syncGlobalScript` | `""` | 同步脚本绝对路径 |
| `claudeWs.syncGlobalDst` | `""` | 镜像目标 CLAUDE.md 路径 |
| `claudeWs.backupOnStart` | `false` | 启动时增量备份会话记录（需配置备份脚本） |
| `claudeWs.backupScript` | `""` | 备份脚本绝对路径 |
| `claudeWs.trashKeepDays` | `14` | 回收站会话保留天数：超过后启动时移到 Windows 回收站；`0` = 永久保留 |
| `claudeWs.trashPruneScript` | `""` | 回收站清理脚本（`prune-trash.ps1`）绝对路径；为空则不自动清理 |
| `claudeWs.accentColor` | `#00bfff` | 强调色：编辑器字符串、HTML/XML 标签、聊天行内代码、当前工作区图标 |
| `claudeWs.accentColorScope` | `currentTheme` | 强调色范围：`currentTheme` 只对当前主题生效；`allThemes` 对所有主题生效 |
| `claudeWs.reorderOnSwitch` | `true` | 切换工作区时把目标文件夹挪到第一位（会写回 `*.code-workspace`）；关闭后为软切换，不改工作区文件 |

**模型 ID 守护怎么工作：** Opus / Sonnet / Fable 三个角色的期望 ID 由各自的 `ANTHROPIC_DEFAULT_*_MODEL_NAME` 显示名反推（`Opus 5.5` → `claude-opus-5-5`；结尾的 `(1M)` / `[1M]` 和开头的 `Claude` 会被忽略）。显示名保持 `家族 + 主版本[.次版本]` 格式；解析不出来的角色不守护，并在输出通道写一条警告。

### 已知限制

- Claude **桌面端**（Cowork）的会话在云端，本地没有文件，因此只能列出 **Claude Code CLI** 的本地会话
- 官方 `anthropic.claude-code` 扩展是闭源的，本扩展是与其并排的独立侧栏，无法修改官方面板
- 会话标题取自第一条用户消息，不是 Claude 自动生成的标题
- 自动恢复补丁、全局同步、备份等功能需要额外配置脚本路径，开箱即用只包含会话浏览和切换
- 切换工作区依赖「官方 Claude 面板以第一个工作区文件夹作为新会话目录」这一实测行为；官方扩展升级后若改变，切换可能不再影响新会话目录。可把 `claudeWs.reorderOnSwitch` 设为 `false` 停止改写工作区文件，改用软切换


---

## License

MIT
