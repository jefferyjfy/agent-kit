#!/usr/bin/env node
/**
 * Parallel Workbench — Workspace, Git Worktree Sandbox, Live Diff & Safe File Mentions
 *
 * Isolates concurrent parallel chat sessions cleanly via out-of-tree Git Worktrees
 * under `<plugin>/.state/worktrees/<sessionId>` so parallel agents never collide
 * on disk and never pollute the parent repo's `git status`.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, '..');
export const WORKTREES_ROOT = path.join(PLUGIN_ROOT, '.state', 'worktrees');

const BLOCKED_FILENAMES = new Set([
  'cookies',
  'login data',
  'web data',
  'local state',
  '.env',
  '.env.local',
  '.env.production',
  '.credentials.yaml',
  'auth.json',
  'external_providers.json',
  'playwright_extension_token',
]);

const BLOCKED_EXTENSIONS = new Set(['.pem', '.key', '.p12', '.pfx', '.kdbx', '.sqlite']);
const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  '.state',
  'dist',
  'build',
  '.next',
  '__pycache__',
  '.venv',
  'target',
]);

function runGit(cwd, args, timeoutMs = 15000) {
  try {
    const out = execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 4 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { ok: true, stdout: String(out || ''), stderr: '' };
  } catch (err) {
    return {
      ok: false,
      stdout: String(err?.stdout || ''),
      stderr: String(err?.stderr || err?.message || 'git failed'),
    };
  }
}

export function normalizeSafeDir(dirPath) {
  const raw = String(dirPath || '').trim();
  const target = raw || path.join(os.homedir(), '.gemini', 'antigravity', 'scratch');
  const resolved = path.resolve(target);
  if (!fs.existsSync(resolved)) return { valid: false, path: resolved, error: `目录不存在: ${resolved}` };
  try {
    const st = fs.statSync(resolved);
    if (!st.isDirectory()) return { valid: false, path: resolved, error: `不是有效目录: ${resolved}` };
    return { valid: true, path: fs.realpathSync(resolved) };
  } catch (err) {
    return { valid: false, path: resolved, error: String(err?.message || err) };
  }
}

export function inspectWorkspace(dirPath) {
  const norm = normalizeSafeDir(dirPath);
  if (!norm.valid) {
    return { valid: false, path: norm.path, isGitRepo: false, repoRoot: '', branch: '', headSha: '', error: norm.error };
  }
  const top = runGit(norm.path, ['rev-parse', '--show-toplevel']);
  if (!top.ok || !top.stdout.trim()) {
    return { valid: true, path: norm.path, isGitRepo: false, repoRoot: '', branch: '', headSha: '' };
  }
  const repoRoot = path.resolve(top.stdout.trim());
  const br = runGit(norm.path, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const sha = runGit(norm.path, ['rev-parse', '--short', 'HEAD']);
  return {
    valid: true,
    path: norm.path,
    isGitRepo: true,
    repoRoot,
    branch: br.ok ? br.stdout.trim() : '',
    headSha: sha.ok ? sha.stdout.trim() : '',
  };
}

export function createWorktreeSandbox(repoDir, sessionId) {
  const info = inspectWorkspace(repoDir);
  if (!info.valid) throw new Error(info.error || '无效的工作区目录');
  if (!info.isGitRepo) {
    throw new Error(`目录 "${info.path}" 不是 Git 仓库，无法创建 Git Worktree 沙箱（可改用「工作区读写」或「只读沙箱」）。`);
  }
  const safeId = String(sessionId || '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 48);
  if (!safeId) throw new Error('无效的 sessionId');

  fs.mkdirSync(WORKTREES_ROOT, { recursive: true });
  const worktreePath = path.join(WORKTREES_ROOT, safeId);
  const branch = `wb/${safeId}`;

  if (fs.existsSync(worktreePath)) {
    return { worktreePath, branch, repoRoot: info.repoRoot, baseBranch: info.branch };
  }

  // Ensure HEAD exists before creating a branch-based worktree
  const headCheck = runGit(info.repoRoot, ['rev-parse', '--verify', 'HEAD']);
  if (!headCheck.ok) {
    throw new Error('当前 Git 仓库尚未有任何提交（HEAD 不存在），无法创建 Worktree 沙箱。');
  }

  // Try creating new branch; if branch already exists, attach detached or reuse
  let res = runGit(info.repoRoot, ['worktree', 'add', '-b', branch, worktreePath, 'HEAD'], 30000);
  if (!res.ok) {
    res = runGit(info.repoRoot, ['worktree', 'add', worktreePath, branch], 30000);
  }
  if (!res.ok) {
    throw new Error(`创建 Git Worktree 沙箱失败: ${res.stderr.trim()}`);
  }
  return {
    worktreePath: fs.realpathSync(worktreePath),
    branch,
    repoRoot: info.repoRoot,
    baseBranch: info.branch,
  };
}

export function removeWorktreeSandbox(repoRoot, worktreePath, branch) {
  if (!worktreePath) return { removed: false, reason: 'no_worktree' };
  const resolvedRoot = path.resolve(WORKTREES_ROOT).toLowerCase();
  const resolvedTarget = path.resolve(worktreePath);
  if (!resolvedTarget.toLowerCase().startsWith(resolvedRoot + path.sep)) {
    throw new Error('安全拦截：拒绝删除非 Workbench 托管的目录。');
  }
  const root = repoRoot && fs.existsSync(repoRoot) ? repoRoot : null;
  if (root) {
    runGit(root, ['worktree', 'remove', '--force', resolvedTarget], 20000);
    if (branch && String(branch).startsWith('wb/')) {
      runGit(root, ['branch', '-D', branch], 10000);
    }
    runGit(root, ['worktree', 'prune'], 10000);
  }
  if (fs.existsSync(resolvedTarget)) {
    fs.rmSync(resolvedTarget, { recursive: true, force: true });
  }
  return { removed: true, worktreePath: resolvedTarget, branch };
}

export function getWorkspaceDiff(cwd) {
  const info = inspectWorkspace(cwd);
  if (!info.valid || !info.isGitRepo) {
    return {
      isGitRepo: false,
      branch: '',
      files: [],
      diffText: '',
      stats: { added: 0, deleted: 0, filesChanged: 0 },
    };
  }
  const stRes = runGit(info.path, ['status', '--porcelain=v1', '-uall']);
  const files = [];
  if (stRes.ok && stRes.stdout) {
    for (const rawLine of stRes.stdout.split(/\r?\n/)) {
      if (!rawLine || rawLine.length < 4) continue;
      const xy = rawLine.slice(0, 2);
      const filePath = rawLine.slice(3).trim().replace(/^"(.*)"$/, '$1');
      files.push({
        status: xy.trim() || 'M',
        path: filePath,
        untracked: xy === '??',
      });
    }
  }

  let diffText = '';
  const headCheck = runGit(info.path, ['rev-parse', '--verify', 'HEAD']);
  const diffRes = headCheck.ok
    ? runGit(info.path, ['diff', 'HEAD', '--no-color'])
    : runGit(info.path, ['diff', '--no-color']);
  if (diffRes.ok) diffText = diffRes.stdout || '';

  // Also include small untracked text file previews so newly created files show in Diff viewer
  for (const f of files.filter((x) => x.untracked).slice(0, 8)) {
    try {
      const abs = path.resolve(info.path, f.path);
      const stat = fs.statSync(abs);
      if (stat.isFile() && stat.size <= 32768) {
        const content = fs.readFileSync(abs, 'utf8');
        if (!content.includes('\u0000')) {
          const addedLines = content
            .split(/\r?\n/)
            .slice(0, 120)
            .map((l) => '+' + l)
            .join('\n');
          diffText += `\ndiff --git a/${f.path} b/${f.path}\nnew file\n--- /dev/null\n+++ b/${f.path}\n@@ -0,0 +1 @@\n${addedLines}\n`;
        }
      }
    } catch {
      // skip unreadable untracked files
    }
  }

  let added = 0;
  let deleted = 0;
  for (const line of diffText.split(/\r?\n/)) {
    if (line.startsWith('+') && !line.startsWith('+++')) added += 1;
    else if (line.startsWith('-') && !line.startsWith('---')) deleted += 1;
  }

  const MAX_DIFF_CHARS = 180000;
  const truncated = diffText.length > MAX_DIFF_CHARS;
  if (truncated) {
    diffText = diffText.slice(0, MAX_DIFF_CHARS) + '\n\n... [Diff 已截断，超出 180KB]';
  }

  return {
    isGitRepo: true,
    branch: info.branch,
    repoRoot: info.repoRoot,
    files,
    diffText,
    truncated,
    stats: { added, deleted, filesChanged: files.length },
  };
}

export function discardWorkspaceFile(cwd, relPath) {
  const info = inspectWorkspace(cwd);
  if (!info.valid || !info.isGitRepo) throw new Error('当前工作区不是 Git 仓库，无法撤销文件修改。');
  const cleanRel = String(relPath || '').replace(/\\/g, '/').trim();
  if (!cleanRel || cleanRel.includes('..') || path.isAbsolute(cleanRel)) {
    throw new Error('非法的相对文件路径。');
  }
  const abs = path.resolve(info.path, cleanRel);
  const rootPrefix = path.resolve(info.path).toLowerCase() + path.sep;
  if (!abs.toLowerCase().startsWith(rootPrefix)) {
    throw new Error('安全拦截：路径越界。');
  }
  const checkTracked = runGit(info.path, ['ls-files', '--error-unmatch', '--', cleanRel]);
  if (checkTracked.ok) {
    const r = runGit(info.path, ['checkout', 'HEAD', '--', cleanRel]);
    if (!r.ok) throw new Error(`撤销修改失败: ${r.stderr.trim()}`);
    return { reverted: true, path: cleanRel, mode: 'git_checkout' };
  }
  if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
    fs.unlinkSync(abs);
    return { reverted: true, path: cleanRel, mode: 'removed_untracked' };
  }
  return { reverted: false, path: cleanRel };
}

function isSensitiveFile(relPath) {
  const base = path.basename(relPath).toLowerCase();
  const ext = path.extname(relPath).toLowerCase();
  if (BLOCKED_FILENAMES.has(base)) return true;
  if (BLOCKED_EXTENSIONS.has(ext)) return true;
  if (relPath.toLowerCase().includes('.secrets') || relPath.toLowerCase().includes('.agent-vault')) return true;
  return false;
}

export function listWorkspaceFiles(cwd, query = '', limit = 30) {
  const norm = normalizeSafeDir(cwd);
  if (!norm.valid) return [];
  const q = String(query || '').trim().toLowerCase();
  const results = [];
  const maxScan = 1500;
  let scanned = 0;

  function walk(dir, relPrefix) {
    if (results.length >= limit || scanned >= maxScan) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (results.length >= limit || scanned >= maxScan) return;
      if (IGNORED_DIRS.has(ent.name)) continue;
      const rel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        walk(path.join(dir, ent.name), rel);
      } else if (ent.isFile()) {
        scanned += 1;
        if (isSensitiveFile(rel)) continue;
        if (!q || rel.toLowerCase().includes(q)) {
          results.push(rel);
        }
      }
    }
  }

  walk(norm.path, '');
  return results;
}

export function readSafeAttachmentFile(cwd, relPath) {
  const norm = normalizeSafeDir(cwd);
  if (!norm.valid) throw new Error(norm.error || '无效目录');
  const cleanRel = String(relPath || '').replace(/\\/g, '/').trim();
  if (!cleanRel || cleanRel.includes('..') || path.isAbsolute(cleanRel)) {
    throw new Error('非法的附件路径');
  }
  if (isSensitiveFile(cleanRel)) {
    throw new Error(`安全拦截：禁止读取敏感凭据文件 (${cleanRel})`);
  }
  const abs = path.resolve(norm.path, cleanRel);
  const rootPrefix = norm.path.toLowerCase() + path.sep;
  if (!abs.toLowerCase().startsWith(rootPrefix)) {
    throw new Error('安全拦截：附件路径超出工作区边界');
  }
  const st = fs.statSync(abs);
  if (!st.isFile()) throw new Error('附件不是文件');
  const MAX_BYTES = 64 * 1024;
  const raw = fs.readFileSync(abs);
  const slice = raw.length > MAX_BYTES ? raw.subarray(0, MAX_BYTES) : raw;
  const text = slice.toString('utf8');
  return {
    path: cleanRel,
    size: st.size,
    truncated: raw.length > MAX_BYTES,
    content: text,
  };
}
