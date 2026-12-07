'use strict';

const vscode = require('vscode');
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const lib = require('./lib');

let view;
let status;
let sessionNames = new Map();
let stateStore = null;
let wsStateStore = null;
let sessionWatcher = null;

class WsProvider {
  constructor() {
    this._onDidChange = new vscode.EventEmitter();
    this.onDidChangeTreeData = this._onDidChange.event;
    this._data = null;
  }

  refresh() {
    this._data = null;
    this._onDidChange.fire(undefined);
    updateStatus();
  }

  load() {
    if (this._data) return this._data;
    const cfg = vscode.workspace.getConfiguration('claudeWs');
    let wsFile = cfg.get('workspaceFile');
    let wsRoot = cfg.get('workspaceRoot');
    // 没配置时依次回退：记住的 workspace 文件 → 当前打开的 .code-workspace →
    // 当前目录 / 上一级目录里的 *.code-workspace → 第一个工作区文件夹
    if (!wsFile && stateStore) {
      const remembered = stateStore.get('workspaceFile');
      if (remembered && fs.existsSync(remembered)) wsFile = remembered;
    }
    if (!wsFile && vscode.workspace.workspaceFile) {
      wsFile = vscode.workspace.workspaceFile.fsPath;
    }
    if (!wsFile && !wsRoot && vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders.length) {
      const root = vscode.workspace.workspaceFolders[0].uri.fsPath;
      wsFile = lib.findWorkspaceFile(root) || lib.findWorkspaceFile(path.dirname(root)) || '';
      if (!wsFile) wsRoot = root;
    }
    const projectsDir = lib.expandHome(cfg.get('projectsDir') || lib.defaultProjectsDir());

    const hidden = new Set((cfg.get('hiddenWorkspaces') || []).map((n) => String(n).toLowerCase()));
    const allWorkspaces = lib.readWorkspaces(wsFile, wsRoot);
    const workspaces = allWorkspaces.filter((w) => !hidden.has(String(w.name).toLowerCase()));
    const sessions = lib.readSessions(projectsDir);
    // 按「全部工作区」分组：被 hiddenWorkspaces 隐藏的工作区，其会话也不该落到「其他位置」
    const grouped = lib.groupSessions(sessions, allWorkspaces);
    const currentRoot = getCurrentRoot();

    const items = workspaces.map((w) => ({
      kind: 'workspace',
      ws: w,
      current: currentRoot ? lib.norm(currentRoot) === lib.norm(w.path) : false,
      sessions: grouped.get(lib.norm(w.path)) || [],
    }));

    // 不属于任何工作区的会话单独收一组，别让它们凭空消失（默认隐藏，见 claudeWs.showOtherSessions）
    const mapped = new Set();
    for (const list of grouped.values()) for (const s of list) mapped.add(s.file);
    const orphans = sessions.filter((s) => !mapped.has(s.file));
    if (orphans.length && cfg.get('showOtherSessions') !== false) {
      items.push({
        kind: 'other',
        ws: { name: '其他位置', path: '' },
        isOther: true,
        current: false,
        sessions: orphans,
      });
    }

    // 当前选中的工作区置顶（其余保持原顺序），切换后一眼能看出来
    items.sort((a, b) => (b.current ? 1 : 0) - (a.current ? 1 : 0));

    this._data = { workspaces, items };
    updateStatus();
    return this._data;
  }

  getTreeItem(element) {
    if (element.kind === 'workspace' || element.kind === 'other') {
      const n = element.sessions.length;
      const item = new vscode.TreeItem(
        element.ws.name,
        n > 0 ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.None
      );
      item.id = 'ws:' + element.ws.path;
      item.contextValue = 'claudeWorkspace';
      const colored = (element.current && !element.isOther) ? currentWorkspaceIcon() : null;
      item.iconPath = colored || new vscode.ThemeIcon(element.current ? 'folder-active' : 'folder');
      item.description = element.current ? '当前' : '';
      item.tooltip = element.isOther ? '会话的工作目录不在任何工作区下面' : element.ws.path;
      if (!element.isOther) {
        item.command = {
          command: 'claudeWs.workspaceActions',
          title: '工作区操作',
          arguments: [element],
        };
      }
      return item;
    }

    // 占位节点（该工作区还没有会话）
    if (element.kind === 'empty') {
      const item = new vscode.TreeItem('（暂无会话）', vscode.TreeItemCollapsibleState.None);
      item.contextValue = 'claudeEmpty';
      item.iconPath = new vscode.ThemeIcon('circle-slash');
      item.command = { command: 'claudeWs.newSession', title: '新建会话' };
      return item;
    }

    // 「还有 N 个」提示节点（超出 maxSessionsPerWorkspace 的部分）
    if (element.kind === 'more') {
      const item = new vscode.TreeItem('还有 ' + element.rest + ' 个会话…', vscode.TreeItemCollapsibleState.None);
      item.iconPath = new vscode.ThemeIcon('ellipsis');
      item.tooltip = '调大 claudeWs.maxSessionsPerWorkspace 可显示更多';
      item.command = {
        command: 'workbench.action.openSettings',
        title: '打开设置',
        arguments: ['claudeWs.maxSessionsPerWorkspace'],
      };
      return item;
    }

    // session
    const s = element.session;
    const custom = sessionNames.get(s.id);
    const item = new vscode.TreeItem(custom || s.title, vscode.TreeItemCollapsibleState.None);
    item.id = 's:' + s.file;
    item.contextValue = 'claudeSession';
    item.iconPath = new vscode.ThemeIcon('circle-outline');
    const cwdExists = lib.dirExists(s.cwd);
    const descParts = [];
    const timeText = lib.relativeTime(s.mtime);
    if (timeText) descParts.push(timeText);
    if (!cwdExists) descParts.push('原目录已不存在');
    item.description = descParts.length ? '(' + descParts.join(' · ') + ')' : '';
    item.tooltip = [
      s.title,
      '',
      '目录：' + (s.cwd || element.ws.path) + (cwdExists ? '' : '（已不存在）'),
      '修改：' + new Date(s.mtime).toLocaleString(),
      '会话 ID：' + s.id,
    ].join('\n');
    item.command = {
      command: 'claudeWs.resume',
      title: '恢复会话',
      arguments: [element],
    };
    return item;
  }

  getChildren(element) {
    const data = this.load();
    // 根节点直接平铺工作区分组（不再套 Pinned 外壳）
    if (!element) return data.items;
    if (element.kind === 'workspace' || element.kind === 'other') {
      const max = Math.max(1, vscode.workspace.getConfiguration('claudeWs').get('maxSessionsPerWorkspace') || 8);
      const list = element.sessions.slice(0, max).map((s) => ({
        kind: 'session',
        session: s,
        ws: element.ws,
      }));
      if (list.length === 0) return [{ kind: 'empty', ws: element.ws }];
      if (element.sessions.length > max) {
        list.push({ kind: 'more', ws: element.ws, rest: element.sessions.length - max });
      }
      return list;
    }
    return [];
  }

  getParent() {
    return undefined;
  }
}

function getCurrentRoot() {
  // 软切换选中的工作区优先（重排模式下这个值会被清空）
  if (selectedWsPath) return selectedWsPath;
  const folders = vscode.workspace.workspaceFolders;
  // 多根工作区：以第一个文件夹为准（官方 Claude 面板的新会话目录也取它）
  if (folders && folders.length > 1) return folders[0].uri.fsPath;
  const ed = vscode.window.activeTextEditor;
  if (ed) {
    const f = vscode.workspace.getWorkspaceFolder(ed.document.uri);
    if (f) return f.uri.fsPath;
  }
  if (folders && folders.length === 1) return folders[0].uri.fsPath;
  return null;
}

function currentLabel() {
  const root = getCurrentRoot();
  if (root) return path.basename(root);
  const wf = vscode.workspace.workspaceFile;
  if (wf) return path.basename(wf.fsPath, '.code-workspace');
  const folders = vscode.workspace.workspaceFolders;
  if (folders && folders.length) return folders[0].name;
  return '未打开工作区';
}

function updateStatus() {
  if (!status) return;
  let text = '$(folder) ' + currentLabel();
  try {
    // 状态栏附带当前工作区的会话数（数据来自已加载的树，不触发额外扫描）
    const data = provider && provider._data;
    const cur = data && data.items ? data.items.find((i) => i.current) : null;
    if (cur) text += '  ' + ((cur.sessions && cur.sessions.length) || 0);
  } catch (e) { /* 数字失败不影响状态栏主体 */ }
  status.text = text;
  status.tooltip = 'Claude 工作空间：点击切换';
}

function openTerminal(cwd, name) {
  // 开成编辑器标签页（不是底部面板），看起来更接近"会话面板"
  const loc = vscode.TerminalLocation ? vscode.TerminalLocation.Editor : undefined;
  const term = vscode.window.createTerminal({ name: 'Claude · ' + name, cwd, location: loc });
  term.show(true);
  return term;
}

function officialExtension() {
  try {
    return vscode.extensions.getExtension('anthropic.claude-code');
  } catch (e) {
    return undefined;
  }
}

/** 官方扩展的 editor.open 吃会话 ID，能把该会话直接开成编辑器标签页。 */
async function openInOfficialPanel(sessionId) {
  const cfg = vscode.workspace.getConfiguration('claudeWs');
  if (cfg.get('preferOfficialPanel') === false) return false;
  if (!officialExtension()) return false;
  try {
    await vscode.commands.executeCommand('claude-vscode.editor.open', sessionId);
    return true;
  } catch (e) {
    return false;
  }
}

async function workspaceActions(entry) {
  if (!entry || !entry.ws) return;
  const ws = entry.ws;
  const pick = await vscode.window.showQuickPick(
    [
      { label: '$(add) 在此新建会话', action: 'new' },
      { label: '$(terminal) 在此新建会话（终端·锁定此目录）', action: 'newTerminal' },
      { label: '$(link-external) 在新窗口打开工作区', action: 'newWindow' },
      { label: '$(window) 在当前窗口打开工作区', action: 'sameWindow' },
      { label: '$(folder-opened) 在资源管理器中显示', action: 'explorer' },
      { label: '$(clippy) 复制路径', action: 'copy' },
    ],
    { title: ws.name, placeHolder: ws.path }
  );
  if (!pick) return;
  const uri = vscode.Uri.file(ws.path);
  switch (pick.action) {
    case 'new':
      await newSessionIn(ws);
      break;
    case 'newTerminal':
      await newSessionIn(ws, { terminal: true });
      break;
    case 'newWindow':
      await vscode.commands.executeCommand('vscode.openFolder', uri, true);
      break;
    case 'sameWindow':
      await vscode.commands.executeCommand('vscode.openFolder', uri, {
        forceNewWindow: false,
        forceReuseWindow: true,
      });
      break;
    case 'explorer':
      await vscode.commands.executeCommand('revealInExplorer', uri);
      break;
    case 'copy':
      await vscode.env.clipboard.writeText(ws.path);
      vscode.window.setStatusBarMessage('已复制：' + ws.path, 3000);
      break;
    default:
      break;
  }
}

/**
 * 新建会话：默认走官方扩展的对话面板（不是终端）。
 * 官方 newConversation 不接受目录参数，面板自己决定目录；想要锁死某个目录时才用终端。
 */
async function newSessionIn(ws, opts) {
  const usePanel = !(opts && opts.terminal);
  if (usePanel) {
    const cfg = vscode.workspace.getConfiguration('claudeWs');
    if (cfg.get('newSessionUsesPanel') !== false && officialExtension()) {
      // 官方面板按「第一个工作区文件夹」决定新会话目录。单文件夹窗口里目标不是该文件夹、
      // 或多根窗口里挪不动文件夹时，面板会把会话建到别处 —— 改走终端，锁定目标目录。
      const folders = vscode.workspace.workspaceFolders || [];
      let canPanel;
      if (!folders.length) canPanel = true;
      else if (folders.length === 1) canPanel = lib.norm(folders[0].uri.fsPath) === lib.norm(ws.path);
      else canPanel = await focusWorkspaceFolder(ws);
      if (canPanel) {
        try {
          await vscode.commands.executeCommand('claude-vscode.sidebar.open');
          await vscode.commands.executeCommand('claude-vscode.newConversation');
          return;
        } catch (e) {
          // 官方命令变了就退回终端
        }
      } else {
        vscode.window.setStatusBarMessage('该工作区不是面板当前目录，已改用终端锁定目录新建：' + ws.name, 5000);
      }
    }
  }
  const term = openTerminal(ws.path, ws.name);
  term.sendText('claude', true);
}

async function newSessionInTerminal(entry) {
  const ws = (entry && entry.ws) || provider.load().items.find((i) => i.current)?.ws;
  if (!ws) {
    vscode.window.showWarningMessage('没有可用的工作区。');
    return;
  }
  await newSessionIn(ws, { terminal: true });
}

async function newSession() {
  const data = provider.load();
  if (!data.items.length) {
    vscode.window.showWarningMessage('没有找到工作区，请检查 claudeWs.workspaceFile 配置。');
    return;
  }
  const current = data.items.find((i) => i.current);
  if (current) {
    await newSessionIn(current.ws);
    return;
  }
  const pick = await vscode.window.showQuickPick(
    data.items.map((i) => ({ label: i.ws.name, description: i.ws.path, ws: i.ws })),
    { title: '在哪个工作区新建会话？' }
  );
  if (pick) await newSessionIn(pick.ws);
}

async function pickWorkspace() {
  const data = provider.load();
  const list = (data.items || []).filter((i) => i.ws && i.ws.path);
  if (!list.length) {
    vscode.window.showWarningMessage('没有找到工作区，请检查 claudeWs.workspaceFile 配置。');
    return;
  }
  const pick = await vscode.window.showQuickPick(
    list.map((i) => ({
      label: (i.current ? '$(folder-active) ' : '$(folder) ') + i.ws.name,
      description: (i.current ? '当前 · ' : '') + i.sessions.length + ' 个会话',
      detail: i.ws.path,
      entry: i,
    })),
    { title: '切换到哪个工作区？', matchOnDescription: true, matchOnDetail: true }
  );
  if (!pick) return;
  const ws = pick.entry.ws;
  const cfg = vscode.workspace.getConfiguration('claudeWs');
  const reorder = cfg.get('reorderOnSwitch') !== false;
  const folders = vscode.workspace.workspaceFolders || [];
  const idx = folders.findIndex((f) => lib.norm(f.uri.fsPath) === lib.norm(ws.path));
  // 只有多根窗口、且目标就在文件夹列表里，才能靠重排真正「切换」；
  // 单文件夹窗口或目标不在列表里时自动降级为软切换，不再报「切换失败」。
  const canReorder = reorder && folders.length > 1 && idx >= 0;
  const effectiveRoot = canReorder
    ? (folders[0] ? folders[0].uri.fsPath : '')
    : (selectedWsPath || getCurrentRoot() || '');
  const isCurrent = !!effectiveRoot && lib.norm(effectiveRoot) === lib.norm(ws.path);
  if (isCurrent) {
    vscode.window.setStatusBarMessage('已经是当前工作区：' + ws.name, 3000);
    return;
  }
  if (canReorder) {
    // 把目标工作区挪到工作区列表第一位：官方 Claude 面板新建会话时以第一个文件夹为 cwd，
    // 这样切换后新建的会话才真正在目标目录里工作。四个工作区一个都不少。
    const moved = await focusWorkspaceFolder(ws);
    selectedWsPath = null;
    if (wsStateStore) wsStateStore.update('selectedWorkspace', '');
    provider.refresh();
    view.description = currentLabel();
    updateStatus();
    if (moved) {
      vscode.window.setStatusBarMessage('已切换到工作区：' + ws.name + '（新会话将在此目录创建）', 4000);
    } else {
      vscode.window.setStatusBarMessage('切换失败：未能调整文件夹顺序（' + ws.name + '）', 5000);
    }
  } else {
    // 软切换：只改扩展内的当前标记，不改工作区文件
    selectedWsPath = ws.path;
    if (wsStateStore) wsStateStore.update('selectedWorkspace', selectedWsPath);
    provider.refresh();
    view.description = currentLabel();
    updateStatus();
    const why = reorder ? '当前窗口只有一个文件夹，' : '';
    vscode.window.setStatusBarMessage('已标记当前工作区：' + ws.name + '（' + why + '未改写工作区文件）', 4000);
  }
}

/**
 * 把某个工作区文件夹挪到 VS Code 工作区文件夹列表的第一位。
 * 官方 Claude 扩展用「第一个工作区文件夹」作为新会话的工作目录。
 * 做法：先移除再插到最前（API 不支持直接重排；两次调用之间需等变更事件）。
 */
function waitFoldersChange(timeoutMs) {
  return new Promise((resolve) => {
    let done = false;
    const sub = vscode.workspace.onDidChangeWorkspaceFolders(() => {
      if (done) return;
      done = true;
      sub.dispose();
      resolve(true);
    });
    setTimeout(() => {
      if (done) return;
      done = true;
      sub.dispose();
      resolve(false);
    }, timeoutMs || 1500);
  });
}

async function focusWorkspaceFolder(ws) {
  if (!ws || !ws.path) return false;
  const folders = vscode.workspace.workspaceFolders || [];
  if (folders.length <= 1) return false;
  const idx = folders.findIndex((f) => lib.norm(f.uri.fsPath) === lib.norm(ws.path));
  if (idx < 0) return false;
  if (idx === 0) return true;
  const target = folders[idx];
  const spec = { uri: target.uri, name: target.name };
  try {
    if (!vscode.workspace.updateWorkspaceFolders(idx, 1)) return false;
    await waitFoldersChange();
    if (!vscode.workspace.updateWorkspaceFolders(0, 0, spec)) {
      vscode.workspace.updateWorkspaceFolders(0, 0, spec);
      return false;
    }
    await waitFoldersChange();
    const first = (vscode.workspace.workspaceFolders || [])[0];
    return !!first && lib.norm(first.uri.fsPath) === lib.norm(ws.path);
  } catch (e) {
    try { vscode.workspace.updateWorkspaceFolders(0, 0, spec); } catch (e2) { /* 尽力恢复 */ }
    return false;
  }
}

/**
 * 官方面板默认只解析「窗口第一个工作区文件夹」对应的项目目录（外加它的 git worktree）。
 * repatch.js 给官方 extension.js 打了跨目录补丁后，其它工作区文件夹也能解析；
 * 补丁不在时，那些目录的会话点进面板会变成空白新会话，只能走终端。
 * 返回 '' 表示判断不了（没有工作区文件夹），此时保持原逻辑。
 */

let crossDirPatchCache = null;

/** 官方 extension.js 里有没有 repatch.js 的跨目录补丁标记（按 mtime+size 缓存）。 */
function officialResolvesCrossFolder() {
  const ext = officialExtension();
  if (!ext) return false;
  try {
    const file = path.join(ext.extensionPath, 'extension.js');
    const st = fs.statSync(file);
    const key = st.mtimeMs + ':' + st.size;
    if (crossDirPatchCache && crossDirPatchCache.key === key) return crossDirPatchCache.ok;
    const ok = fs.readFileSync(file, 'utf8').indexOf('CC-CROSS-DIR-PATCH') >= 0;
    crossDirPatchCache = { key, ok };
    return ok;
  } catch (e) {
    return false;
  }
}

function sessionInPanelScope(s) {
  const folders = vscode.workspace.workspaceFolders;
  if (!folders || !folders.length || !s || !s.cwd) return true;
  const cwd = lib.norm(s.cwd);
  if (cwd === lib.norm(folders[0].uri.fsPath)) return true;
  if (officialResolvesCrossFolder()) {
    return folders.some((f) => lib.norm(f.uri.fsPath) === cwd);
  }
  return false;
}

async function resumeSession(entry) {
  if (!entry || !entry.session) return;

  // 面板加载不到的会话（不属于任何工作区文件夹，或官方扩展没打跨目录补丁）：
  // 直接在它自己的目录里用终端恢复。
  if (!sessionInPanelScope(entry.session)) {
    resumeInTerminal(entry);
    vscode.window.setStatusBarMessage(
      '会话目录 ' + (entry.session.cwd || '未知') + ' 不在当前工作区文件夹内（或官方扩展未打跨目录补丁），已在终端中恢复',
      8000
    );
    return;
  }

  // 优先：官方扩展把它开成编辑器标签页（真正的对话面板）
  if (await openInOfficialPanel(entry.session.id)) return;

  resumeInTerminal(entry);
}

function resumeInTerminal(entry) {
  const s = entry.session;
  const cwd = lib.nearestExistingDir(s.cwd, entry.ws.path) || entry.ws.path || process.cwd();
  const name = path.basename(cwd) || entry.ws.name;
  const term = openTerminal(cwd, name);
  term.sendText('claude --resume ' + s.id, true);
}

function openInExplorer(entry) {
  if (!entry || !entry.ws) return;
  vscode.commands.executeCommand('revealInExplorer', vscode.Uri.file(entry.ws.path));
}

function projectsDirResolved() {
  const cfg = vscode.workspace.getConfiguration('claudeWs');
  return lib.expandHome(cfg.get('projectsDir') || lib.defaultProjectsDir());
}

function saveNames() {
  if (stateStore) stateStore.update('sessionNames', Object.fromEntries(sessionNames));
}

async function renameSession(entry) {
  if (!entry || !entry.session) return;
  const s = entry.session;
  const cur = sessionNames.get(s.id) || '';
  const name = await vscode.window.showInputBox({
    title: '重命名会话',
    prompt: '留空 = 恢复原名（第一条提问）',
    value: cur,
  });
  if (name === undefined) return;
  const trimmed = name.trim();
  if (trimmed) sessionNames.set(s.id, trimmed);
  else sessionNames.delete(s.id);
  saveNames();
  provider.refresh();
}

async function deleteSession(entry) {
  if (!entry || !entry.session) return;
  const s = entry.session;
  const title = sessionNames.get(s.id) || s.title;
  const ok = await vscode.window.showWarningMessage(
    '删除会话「' + title + '」？',
    { modal: true, detail: '不真删：会话文件会挪到 .claude/projects/.trash，想恢复用工具栏的「从回收站恢复」。超过保留期（默认 14 天）后会自动移入 Windows 回收站。' },
    '删除'
  );
  if (ok !== '删除') return;
  try {
    // 先杀掉仍在往该会话文件写入的 claude.exe 进程（--resume <id> 或 --resume=<id>），
    // 否则文件会被重建、Sessions 面板也不会同步消失。
    killClaudeProcessForSession(s.id);
    const dest = lib.moveSessionToTrash(s.file, projectsDirResolved());
    sessionNames.delete(s.id);
    saveNames();
    provider.refresh();
    vscode.window.setStatusBarMessage('已移到回收站：' + dest, 6000);
  } catch (e) {
    vscode.window.showErrorMessage('删除失败：' + (e && e.message));
  }
}

/**
 * 查找并终止恢复自当前会话的 claude.exe 进程。
 * 官方面板与终端两种写法的命令行都要匹配：--resume=<id> 和 --resume <id>。
 * 没有匹配进程时静默返回，不报错。
 */
function killClaudeProcessForSession(sessionId) {
  // 会话 ID 是 UUID；不符合就别拼进命令行
  if (!/^[0-9A-Za-z-]+$/.test(String(sessionId || ''))) return;
  try {
    // 用 execFileSync + 参数数组，不经过 cmd.exe（taskkill 不认 bash 风格的 //PID）
    const out = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        "Get-CimInstance Win32_Process -Filter \"name='claude.exe'\" | " +
          "Where-Object { $_.CommandLine -like '*--resume=" + sessionId + "*' -or " +
          "$_.CommandLine -like '*--resume " + sessionId + "*' } | " +
          'Select-Object -ExpandProperty ProcessId',
      ],
      { encoding: 'utf8', timeout: 5000, windowsHide: true }
    );
    const pids = out.trim().split(/\r?\n/).map(Number).filter((n) => n > 0);
    for (const pid of pids) {
      try {
        execFileSync('taskkill', ['/PID', String(pid), '/F'], {
          encoding: 'utf8',
          timeout: 5000,
          windowsHide: true,
        });
      } catch (_) {}
    }
  } catch (_) {
    // 无匹配进程 / 查询失败，静默跳过
  }
}

async function copySessionId(entry) {
  if (!entry || !entry.session) return;
  await vscode.env.clipboard.writeText(entry.session.id);
  vscode.window.setStatusBarMessage('已复制会话 ID：' + entry.session.id, 4000);
}

/** 从 .trash 捞回来：按 jsonl 里的 workingDirectory 还原到正确的项目目录。 */
async function restoreFromTrash() {
  const dir = projectsDirResolved();
  const items = lib.listTrash(dir);
  if (!items.length) {
    vscode.window.showInformationMessage('回收站是空的：' + lib.trashDir(dir));
    return;
  }
  const picks = await vscode.window.showQuickPick(
    items.map((t) => ({
      label: '$(history) ' + (t.cwd ? path.basename(t.cwd) : '(未知目录)'),
      description: '删除于 ' + lib.formatRelative(t.mtime) + ' · ' + (t.cwd || ''),
      detail: t.name,
      file: t.file,
    })),
    { title: '从回收站恢复会话（可多选）', canPickMany: true, matchOnDetail: true }
  );
  if (!picks || !picks.length) return;
  let ok = 0;
  const fails = [];
  for (const p of picks) {
    try {
      lib.restoreFromTrash(p.file, dir);
      ok++;
    } catch (e) {
      fails.push((e && e.message) || String(e));
    }
  }
  provider.refresh();
  if (fails.length) vscode.window.showWarningMessage('恢复 ' + ok + ' 个，失败 ' + fails.length + ' 个：' + fails[0]);
  else vscode.window.setStatusBarMessage('已恢复 ' + ok + ' 个会话', 5000);
}

function revealSession(entry) {
  if (!entry || !entry.session) return;
  vscode.commands.executeCommand('revealInExplorer', vscode.Uri.file(entry.session.file));
}

let provider;
let ctx = null;
// 关闭 reorderOnSwitch 时的「软切换」选择：只改扩展内的当前标记，不改工作区文件
let selectedWsPath = null;

// —— 强调色：编辑器字符串 / 标签 / 聊天行内代码 ——
const ACCENT_GROUPS = [
  { title: '蓝', colors: [
    { hex: '#00bfff', name: '深天蓝' },
    { hex: '#4fc1ff', name: '电光浅蓝' },
    { hex: '#3794ff', name: 'VS Code 链接蓝' }
  ] },
  { title: '青绿', colors: [
    { hex: '#7ee787', name: '亮绿' },
    { hex: '#4ec9b0', name: '青' }
  ] },
  { title: '紫粉', colors: [
    { hex: '#bd93f9', name: 'Dracula 紫' },
    { hex: '#d2a8ff', name: '浅紫' },
    { hex: '#ff7eb6', name: '粉' }
  ] },
  { title: '橙黄', colors: [
    { hex: '#ffa657', name: '暖橙' },
    { hex: '#ffd866', name: '亮黄' }
  ] },
  { title: '红灰', colors: [
    { hex: '#ff7b72', name: '红' },
    { hex: '#c9d1d9', name: '浅灰' }
  ] }
];
const ACCENT_TAG_SCOPE = 'meta.tag, entity.other.attribute-name';
const ACCENT_RE = /^#[0-9a-fA-F]{6}$/;

let swatchDir = null;
function ensureSwatchDir() {
  if (!swatchDir) {
    const base = (ctx && ctx.globalStorageUri && ctx.globalStorageUri.fsPath)
      || path.join(require('os').tmpdir(), 'claude-ws-swatches');
    swatchDir = path.join(base, 'swatches');
    fs.mkdirSync(swatchDir, { recursive: true });
  }
  return swatchDir;
}

/** 给 QuickPick 生成颜色小圆点图标（SVG 文件缓存到扩展存储目录）。 */
function swatchIcon(hex) {
  try {
    const dir = ensureSwatchDir();
    const file = path.join(dir, 'swatch-' + hex.replace('#', '').toLowerCase() + '.svg');
    if (!fs.existsSync(file)) {
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16">' +
        '<circle cx="8" cy="8" r="7" fill="' + hex + '" stroke="#888" stroke-width="1"/></svg>';
      fs.writeFileSync(file, svg, 'utf8');
    }
    return vscode.Uri.file(file);
  } catch (e) {
    return undefined;
  }
}

/** 当前工作区的图标：文件夹 + 对勾，用强调色（默认 #00bfff）着色。 */
function currentWorkspaceIcon() {
  try {
    const cfg = vscode.workspace.getConfiguration('claudeWs');
    let hex = String(cfg.get('accentColor') || '#00bfff').trim();
    if (!ACCENT_RE.test(hex)) hex = '#00bfff';
    const dir = ensureSwatchDir();
    const file = path.join(dir, 'current-ws-' + hex.replace('#', '').toLowerCase() + '.svg');
    if (!fs.existsSync(file)) {
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16">' +
        '<path d="M1.5 3.5A1.5 1.5 0 0 1 3 2h3l1.5 1.5h5.5A1.5 1.5 0 0 1 14.5 5v7A1.5 1.5 0 0 1 13 13.5H3A1.5 1.5 0 0 1 1.5 12z" fill="' + hex + '"/>' +
        '<path d="M5 8.4l2 2 4-4" fill="none" stroke="#ffffff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      fs.writeFileSync(file, svg, 'utf8');
    }
    return vscode.Uri.file(file);
  } catch (e) {
    return undefined;
  }
}

function currentColorTheme() {
  return vscode.workspace.getConfiguration('workbench').get('colorTheme') || '';
}

function cloneJson(v) {
  try { return JSON.parse(JSON.stringify(v)); } catch (e) { return {}; }
}

/**
 * 把 claudeWs.accentColor 写入用户 settings.json（Global）：
 *   1) editor.tokenColorCustomizations —— strings + meta.tag/entity.other.attribute-name
 *   2) workbench.colorCustomizations —— textPreformat.foreground（聊天、预览里的行内代码）
 * scope = currentTheme 时写入 `[当前主题名]` 子对象；切换主题后由配置监听自动补到新主题。
 * 先读-合并-写，且与现值相同就不写盘，避免每次启动都产生 settings 变更。
 */
async function applyAccentColor() {
  const cfg = vscode.workspace.getConfiguration('claudeWs');
  const color = String(cfg.get('accentColor') || '').trim();
  if (!ACCENT_RE.test(color)) return false;
  const scopeAll = cfg.get('accentColorScope') === 'allThemes';
  const theme = currentColorTheme();
  const key = (!scopeAll && theme) ? '[' + theme + ']' : null;

  const edCfg = vscode.workspace.getConfiguration('editor');
  const edIns = edCfg.inspect('tokenColorCustomizations') || {};
  const token = cloneJson(edIns.globalValue) || {};
  const tokenTarget = key
    ? (token[key] && typeof token[key] === 'object' ? token[key] : (token[key] = {}))
    : token;
  tokenTarget.strings = color;
  if (!Array.isArray(tokenTarget.textMateRules)) tokenTarget.textMateRules = [];
  const rule = tokenTarget.textMateRules.find((r) => r && r.scope === ACCENT_TAG_SCOPE);
  if (rule) rule.settings = Object.assign({}, rule.settings, { foreground: color });
  else tokenTarget.textMateRules.push({ scope: ACCENT_TAG_SCOPE, settings: { foreground: color } });
  if (JSON.stringify(token) !== JSON.stringify(edIns.globalValue || {})) {
    await edCfg.update('tokenColorCustomizations', token, vscode.ConfigurationTarget.Global);
  }

  const wbCfg = vscode.workspace.getConfiguration('workbench');
  const wbIns = wbCfg.inspect('colorCustomizations') || {};
  const wb = cloneJson(wbIns.globalValue) || {};
  const wbTarget = key
    ? (wb[key] && typeof wb[key] === 'object' ? wb[key] : (wb[key] = {}))
    : wb;
  wbTarget['textPreformat.foreground'] = color;
  if (JSON.stringify(wb) !== JSON.stringify(wbIns.globalValue || {})) {
    await wbCfg.update('colorCustomizations', wb, vscode.ConfigurationTarget.Global);
  }
  return true;
}

async function pickAccentColor() {
  const cfg = vscode.workspace.getConfiguration('claudeWs');
  const current = String(cfg.get('accentColor') || '').toLowerCase();
  const items = [];
  for (const group of ACCENT_GROUPS) {
    items.push({ label: group.title, kind: vscode.QuickPickItemKind.Separator });
    for (const p of group.colors) {
      items.push({
        label: p.hex + '  ' + p.name,
        description: p.hex.toLowerCase() === current ? '当前' : '',
        iconPath: swatchIcon(p.hex),
        hex: p.hex
      });
    }
  }
  items.push({ label: '自定义颜色…', description: '输入十六进制，如 #66ccff', iconPath: new vscode.ThemeIcon('pencil'), hex: '' });
  const pick = await vscode.window.showQuickPick(items, {
    placeHolder: '选择强调色（编辑器字符串 / 标签 / 聊天行内代码）',
    matchOnDescription: true
  });
  if (!pick) return;
  let hex = pick.hex;
  if (!hex) {
    const input = await vscode.window.showInputBox({
      prompt: '输入十六进制颜色',
      value: current || '#00bfff',
      validateInput: (v) => (ACCENT_RE.test(String(v).trim()) ? '' : '格式应为 #RRGGBB')
    });
    if (!input) return;
    hex = String(input).trim();
  }
  await cfg.update('accentColor', hex, vscode.ConfigurationTarget.Global);
  try { await applyAccentColor(); } catch (e) { /* 应用失败不影响命令本身 */ }
}


function activate(context) {
  ctx = context;
  provider = new WsProvider();
  stateStore = context.globalState;
  // 软切换的选择按窗口存（workspaceState），避免一个窗口的标记串到另一个窗口
  wsStateStore = context.workspaceState;
  const saved = (stateStore && stateStore.get('sessionNames')) || {};
  sessionNames = new Map(Object.entries(saved));
  selectedWsPath = (wsStateStore && wsStateStore.get('selectedWorkspace')) || null;
  // 记住当前的多根工作区文件，窗口切成单文件夹后也能找回完整列表
  if (stateStore && vscode.workspace.workspaceFile) {
    stateStore.update('workspaceFile', vscode.workspace.workspaceFile.fsPath);
  }

  view = vscode.window.createTreeView('claudeWs.view', {
    treeDataProvider: provider,
    showCollapseAll: true,
  });
  view.description = currentLabel();
  context.subscriptions.push(view);

  status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  status.command = 'claudeWs.pickWorkspace';
  status.show();
  updateStatus();

  const reg = (id, fn) => context.subscriptions.push(vscode.commands.registerCommand(id, fn));
  reg('claudeWs.refresh', () => {
    provider.refresh();
    view.description = currentLabel();
  });
  reg('claudeWs.newSession', () => newSession());
  reg('claudeWs.newSessionTerminal', (entry) => newSessionInTerminal(entry));
  reg('claudeWs.pickWorkspace', () => pickWorkspace());
  reg('claudeWs.workspaceActions', (entry) => workspaceActions(entry));
  reg('claudeWs.resume', (entry) => resumeSession(entry));
  reg('claudeWs.resumeTerminal', (entry) => resumeInTerminal(entry));
  reg('claudeWs.renameSession', (entry) => renameSession(entry));
  reg('claudeWs.deleteSession', (entry) => deleteSession(entry));
  reg('claudeWs.copySessionId', (entry) => copySessionId(entry));
  reg('claudeWs.restoreFromTrash', () => restoreFromTrash());
  reg('claudeWs.revealSession', (entry) => revealSession(entry));
  reg('claudeWs.openInExplorer', (entry) => openInExplorer(entry));

  const onCtx = () => {
    provider.refresh();
    view.description = currentLabel();
  };
  context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(onCtx));
  context.subscriptions.push(vscode.workspace.onDidChangeWorkspaceFolders(onCtx));

  // 文件变化后自动刷新（会话写入时）
  provider.refresh();
  restartSessionWatch();

  // Claude Code 扩展升级后自动恢复本地补丁（右对齐 / 药丸加宽 / 刻度条 / 汉化）。
  // 版本没变时零开销；变了才跑 repatch.js，并自动重载 webview。
  const autorepatch = require('./autorepatch');
  reg('claudeWs.repatchNow', () => autorepatch.check(context, { force: true }));
  try { autorepatch.startEnvGuard(); } catch (e) { /* 守护失败不影响扩展本体 */ }
  try { autorepatch.startGlobalSyncWatch(); } catch (e) { /* 同步监视失败不影响扩展本体 */ }
  try { autorepatch.startProjectBackup(); } catch (e) { /* 备份失败不影响扩展本体 */ }
  try { autorepatch.startTrashPrune(); } catch (e) { /* 回收站清理失败不影响扩展本体 */ }

  // 强调色：启动时应用到当前主题；设置或主题变化时自动重新应用。
  // 其它 claudeWs.* 设置变了也要刷树（hiddenWorkspaces / maxSessions / showOtherSessions 等），
  // projectsDir 变了还要把文件 watcher 挪到新目录。
  reg('claudeWs.pickAccentColor', () => pickAccentColor());
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((e) => {
    if (e.affectsConfiguration('claudeWs.projectsDir')) restartSessionWatch();
    if (e.affectsConfiguration('claudeWs.trashKeepDays') ||
        e.affectsConfiguration('claudeWs.trashPruneScript')) {
      try { autorepatch.startTrashPrune(); } catch (err) { /* ignore */ }
    }
    if (e.affectsConfiguration('claudeWs')) {
      provider.refresh();
      if (view) view.description = currentLabel();
      updateStatus();
    }
    if (e.affectsConfiguration('claudeWs.accentColor') ||
        e.affectsConfiguration('claudeWs.accentColorScope') ||
        e.affectsConfiguration('workbench.colorTheme')) {
      applyAccentColor().catch(() => {});
    }
  }));
  applyAccentColor().catch(() => {});
  setTimeout(() => {
    try { autorepatch.check(context); } catch (e) { /* 补丁失败不影响扩展本体 */ }
  }, 3000);
}

/**
 * 监听 ~/.claude/projects 下的 jsonl：新建对话、删对话、对话续写都自动刷树。
 * 带 1.5s 去抖 + 指纹比对，避免对话每写一行就重排一次树。
 * 返回 disposable；projectsDir 设置变化时由 restartSessionWatch() 重建。
 */
function restartSessionWatch() {
  if (sessionWatcher) {
    try { sessionWatcher.dispose(); } catch (e) { /* ignore */ }
  }
  sessionWatcher = watchSessions();
}

function watchSessions() {
  let timer = null;
  let lastSig = '';
  const sig = () => {
    const dir = projectsDirResolved();
    const out = [];
    const walk = (d) => {
      let list = [];
      try {
        list = fs.readdirSync(d, { withFileTypes: true });
      } catch (e) {
        return;
      }
      for (const e of list) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) {
          if (!e.name.startsWith('.')) walk(p);
        } else if (e.name.endsWith('.jsonl')) {
          try {
            out.push(e.name + ':' + fs.statSync(p).mtimeMs);
          } catch (err) {}
        }
      }
    };
    walk(dir);
    return out.sort().join('|');
  };
  const kick = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      const now = sig();
      if (now === lastSig) return;
      lastSig = now;
      provider.refresh();
      if (view) view.description = currentLabel();
    }, 1500);
  };
  lastSig = sig();
  let watcher;
  try {
    const root = vscode.Uri.file(projectsDirResolved());
    const pattern = new vscode.RelativePattern(root, '**/*.jsonl');
    watcher = vscode.workspace.createFileSystemWatcher(pattern, false, true, false);
    watcher.onDidCreate(kick);
    watcher.onDidDelete(kick);
  } catch (e) {
    watcher = undefined;
  }
  const folderWatcher = (() => {
    try {
      const root = vscode.Uri.file(projectsDirResolved());
      const p = new vscode.RelativePattern(root, '*');
      return vscode.workspace.createFileSystemWatcher(p, false, true, false);
    } catch (e) {
      return undefined;
    }
  })();
  if (folderWatcher) {
    folderWatcher.onDidCreate(kick);
    folderWatcher.onDidDelete(kick);
  }
  const disposable = {
    dispose() {
      if (timer) clearTimeout(timer);
      timer = null;
      if (watcher) watcher.dispose();
      if (folderWatcher) folderWatcher.dispose();
    },
  };
  return disposable;
}

function deactivate() {
  if (sessionWatcher) {
    try { sessionWatcher.dispose(); } catch (e) { /* ignore */ }
    sessionWatcher = null;
  }
  try { require('./autorepatch').stop(); } catch (e) { /* ignore */ }
  if (status) status.dispose();
}

module.exports = { activate, deactivate };
