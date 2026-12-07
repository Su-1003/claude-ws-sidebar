'use strict';

// 纯逻辑回归测试：会话 cwd 解析（新格式顶层 cwd / 老格式快照）与回收站恢复目标。
// 用法：node test/regress.js   失败时退出码 1。
const fs = require('fs');
const os = require('os');
const path = require('path');
const lib = require('../lib');

let failed = 0;
function check(name, cond, detail) {
  if (cond) {
    console.log('PASS', name);
  } else {
    failed++;
    console.log('FAIL', name, detail === undefined ? '' : '→', detail);
  }
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-ws-test-'));
try {
  const projects = path.join(root, 'projects');
  const projDir = path.join(projects, 'proj');
  fs.mkdirSync(projDir, { recursive: true });

  // 新格式：消息行带顶层 cwd
  fs.writeFileSync(
    path.join(projDir, 'new-format.jsonl'),
    [
      '{"type":"queue-operation","operation":"enqueue"}',
      '{"type":"user","cwd":"/fake/new-dir","message":{"content":[{"type":"text","text":"new format title"}]}}',
    ].join('\n') + '\n',
    'utf8'
  );

  // 老格式：只有 attachment.snapshot.workingDirectory
  fs.writeFileSync(
    path.join(projDir, 'old-format.jsonl'),
    [
      '{"type":"attachment","attachment":{"snapshot":{"workingDirectory":"/fake/old-dir"}}}',
      '{"type":"user","message":{"content":[{"type":"text","text":"old format title"}]}}',
    ].join('\n') + '\n',
    'utf8'
  );

  // 旧格式：message.content 直接是字符串（不是数组）
  fs.writeFileSync(
    path.join(projDir, 'string-content.jsonl'),
    '{"type":"user","cwd":"/fake/old-dir","message":{"content":"你好啊"}}\n',
    'utf8'
  );

  const sessions = lib.readSessions(projects);
  const byId = new Map(sessions.map((s) => [s.id, s]));
  check('new-format 会话被读到', byId.has('new-format'));
  check('new-format cwd 取顶层 cwd', byId.get('new-format').cwd === '/fake/new-dir', byId.get('new-format').cwd);
  check('old-format cwd 回退快照', byId.get('old-format').cwd === '/fake/old-dir', byId.get('old-format').cwd);
  check('字符串 content 也能取标题', byId.get('string-content').title === '你好啊', byId.get('string-content').title);

  check(
    'readSessionCwd 支持新格式',
    lib.readSessionCwd(path.join(projDir, 'new-format.jsonl')) === '/fake/new-dir'
  );

  const grouped = lib.groupSessions(sessions, [{ name: 'new', path: '/fake/new-dir' }]);
  const groupedNew = grouped.get(lib.norm('/fake/new-dir')) || [];
  check('新格式会话能被分到工作区', groupedNew.some((s) => s.id === 'new-format'), groupedNew.map((s) => s.id));

  // 回收站恢复：按顶层 cwd 回到对应项目目录
  const trash = path.join(projects, '.trash');
  fs.mkdirSync(trash, { recursive: true });
  const trashed = path.join(trash, '2026-01-01T00-00-00-000Z-abc.jsonl');
  fs.writeFileSync(
    trashed,
    '{"type":"user","cwd":"/fake/new-dir","message":{"content":[{"type":"text","text":"trashed"}]}}\n',
    'utf8'
  );
  const dest = lib.restoreFromTrash(trashed, projects);
  check('恢复目标在对应项目目录', dest === path.join(projects, lib.encodeProjectDir('/fake/new-dir'), 'abc.jsonl'), dest);
  check('恢复后的文件存在', fs.existsSync(dest));
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

if (failed) {
  console.log(`\n${failed} 项失败`);
  process.exit(1);
}
console.log('\nOK');
