#!/usr/bin/env node
/**
 * invariant-guard :: Hard Regression Blocker (hooks.json -> PreToolUse)
 *
 * Locks user-confirmed requirements (INVARIANTS.json) as machine-verifiable invariants and
 * deterministically DENIES any edit_file / write_file / run_command that would break one of them
 * BEFORE anything touches disk, unless the user explicitly re-confirmed it in their own prompt
 * (payload.lastUserInput contains the INV-ID AND an approval phrase such as "确认修改").
 *
 * - edit_file : simulates Edits[] / Target+Replacement in memory (replace-all semantics) and checks
 *               the simulated post-edit content against every invariant bound to that file.
 * - write_file: checks Content (or existing + Content when Append=true).
 * - INVARIANTS.json self-protection: deleting / renaming / disabling / weakening an existing INV-*
 *               is a violation of that INV-*; adding brand-new INV-* (or extra rules) is allowed.
 * - run_command: blocks `git commit --no-verify|-n` / core.hooksPath bypasses in the plugins repo,
 *               removal of the pre-commit hook, and direct shell writes to INVARIANTS.json or to
 *               protected files (which would dodge the in-memory simulation).
 * - Sub-agents are NEVER exempt, and sub-agent briefs can NEVER carry an override.
 *
 * Zero npm dependencies (Node built-ins only). Pure ES module.
 * CLI:  node invariant_guard.mjs pre      (stdin JSON payload -> stdout {"decision":...})
 *       node invariant_guard.mjs verify   (prints on-disk verification JSON, exit 0/1)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const PLUGIN_ROOT = path.resolve(__dirname, '..');
export const INVARIANTS_FILE = path.join(PLUGIN_ROOT, 'INVARIANTS.json');
export const PLUGINS_REPO_ROOT = path.resolve(PLUGIN_ROOT, '..');

/** Pseudo invariant IDs for shell-level bypasses (overridable with the same confirmation gate). */
export const GIT_BYPASS_ID = 'INV-GIT';
export const REGISTRY_SHELL_ID = 'INV-REGISTRY';

const APPROVAL_RE =
  /确认修改|允许修改|同意修改|确认放宽|允许破坏|批准修改|confirm\s+override|approve\s+override|\bunlock\b/i;

const SUBAGENT_BRIEF_MARKERS = [
  '[Sub-Agent Task Brief',
  '[Parent Agent Follow-up Dispatch',
  '主 Agent 派发',
  'Tri-Model Orchestra 子任务契约',
  '## Task Contract',
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function normPath(p) {
  if (p === undefined || p === null || p === '') return '';
  try {
    return path.resolve(String(p)).toLowerCase();
  } catch {
    return String(p).toLowerCase();
  }
}

function readTextSafe(p) {
  try {
    return fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '');
  } catch {
    return null;
  }
}

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeFlags(flags) {
  // Strip stateful/unsupported flags (g) and de-duplicate.
  const kept = String(flags || '').replace(/[^imsuy]/g, '');
  return [...new Set(kept.split(''))].sort().join('');
}

function compileRule(rule) {
  return new RegExp(String(rule?.pattern ?? ''), normalizeFlags(rule?.flags));
}

function ruleKey(rule) {
  return `${String(rule?.pattern ?? '')}\u0000${normalizeFlags(rule?.flags)}`;
}

function failureKey(f) {
  return `${f.kind}\u0000${f.pattern}\u0000${normalizeFlags(f.flags)}`;
}

function isSubagentBrief(input) {
  const s = String(input || '');
  return SUBAGENT_BRIEF_MARKERS.some((m) => s.includes(m));
}

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

export function parseInvariantsText(text) {
  const obj = JSON.parse(String(text ?? '').replace(/^\uFEFF/, ''));
  const list = Array.isArray(obj) ? obj : obj?.invariants;
  if (!Array.isArray(list)) throw new Error('INVARIANTS.json must contain an "invariants" array');
  return list;
}

export function loadInvariants(file = INVARIANTS_FILE) {
  const text = readTextSafe(file);
  if (text === null) throw new Error(`INVARIANTS.json not found: ${file}`);
  return parseInvariantsText(text);
}

/** Structural validation of the registry (used by verifyAllOnDisk). */
export function validateRegistry(list) {
  const errors = [];
  const seen = new Map();
  list.forEach((inv, i) => {
    const id = String(inv?.id || '').trim();
    if (!/^INV-[A-Z0-9-]+$/i.test(id)) errors.push(`entry #${i}: invalid or missing "id"`);
    if (!inv?.file) errors.push(`${id || '#' + i}: missing "file"`);
    if (!Array.isArray(inv?.mustMatch)) errors.push(`${id || '#' + i}: "mustMatch" must be an array`);
    if (!Array.isArray(inv?.mustNotMatch)) errors.push(`${id || '#' + i}: "mustNotMatch" must be an array`);
    for (const k of ['mustMatch', 'mustNotMatch']) {
      for (const r of Array.isArray(inv?.[k]) ? inv[k] : []) {
        try {
          compileRule(r);
        } catch (e) {
          errors.push(`${id}: invalid ${k} regex /${r?.pattern}/ (${e.message})`);
        }
      }
    }
    const up = id.toUpperCase();
    if (up) {
      if (seen.has(up)) errors.push(`${id}: duplicate id`);
      seen.set(up, true);
    }
  });
  return errors;
}

// ---------------------------------------------------------------------------
// Core checks
// ---------------------------------------------------------------------------

/**
 * Check text against a single invariant.
 * @returns {{ ok: boolean, failures: Array<{kind:string, pattern:string, flags:string, description:string}> }}
 */
export function checkTextAgainstInvariant(text, inv) {
  const failures = [];
  if (text === null || text === undefined) {
    failures.push({
      kind: 'missing',
      pattern: '',
      flags: '',
      description: `Protected file is missing or unreadable: ${inv?.file}`,
    });
    return { ok: false, failures };
  }
  const src = String(text).replace(/^\uFEFF/, '');
  for (const rule of Array.isArray(inv?.mustMatch) ? inv.mustMatch : []) {
    let re;
    try {
      re = compileRule(rule);
    } catch (e) {
      failures.push({ kind: 'badRegex', pattern: String(rule?.pattern), flags: normalizeFlags(rule?.flags), description: `Invalid regex: ${e.message}` });
      continue;
    }
    if (!re.test(src)) {
      failures.push({
        kind: 'mustMatch',
        pattern: String(rule.pattern),
        flags: normalizeFlags(rule.flags),
        description: rule.description || `must match /${rule.pattern}/`,
      });
    }
  }
  for (const rule of Array.isArray(inv?.mustNotMatch) ? inv.mustNotMatch : []) {
    let re;
    try {
      re = compileRule(rule);
    } catch (e) {
      failures.push({ kind: 'badRegex', pattern: String(rule?.pattern), flags: normalizeFlags(rule?.flags), description: `Invalid regex: ${e.message}` });
      continue;
    }
    if (re.test(src)) {
      failures.push({
        kind: 'mustNotMatch',
        pattern: String(rule.pattern),
        flags: normalizeFlags(rule.flags),
        description: rule.description || `must NOT match /${rule.pattern}/`,
      });
    }
  }
  return { ok: failures.length === 0, failures };
}

/** Verify every invariant against the files currently on disk. */
export function verifyAllOnDisk(file = INVARIANTS_FILE) {
  const invariants = loadInvariants(file);
  const registryErrors = validateRegistry(invariants);
  const results = invariants.map((inv) => {
    const r = checkTextAgainstInvariant(readTextSafe(inv.file), inv);
    return { id: inv.id, title: inv.title, file: inv.file, ok: r.ok, failures: r.failures };
  });
  return {
    ok: registryErrors.length === 0 && results.every((r) => r.ok),
    registryErrors,
    results,
  };
}

/**
 * Unforgeable user re-confirmation gate. TRUE only when the kernel-supplied user prompt contains
 * BOTH the explicit INV-ID (case-insensitive, whole token) AND an explicit approval phrase.
 * Sub-agent briefs (authored by a parent agent, not the user) can never carry an override.
 */
export function hasUserOverrideInInput(lastUserInput, invId) {
  const input = String(lastUserInput || '');
  if (!input || !invId) return false;
  if (isSubagentBrief(input)) return false;
  const idRe = new RegExp(`(?<![A-Za-z0-9])${escapeRe(String(invId))}(?![A-Za-z0-9])`, 'i');
  return idRe.test(input) && APPROVAL_RE.test(input);
}

// ---------------------------------------------------------------------------
// edit_file simulation
// ---------------------------------------------------------------------------

function applyEditsStrict(src, edits) {
  const spans = [];
  for (const e of edits) {
    const t = String(e?.Target ?? '');
    if (!t) return null;
    const r = String(e?.Replacement ?? '');
    let idx = src.indexOf(t);
    if (idx < 0) return null; // edit_file fails atomically when any Target is missing
    while (idx >= 0) {
      spans.push([idx, idx + t.length, r]);
      idx = src.indexOf(t, idx + t.length);
    }
  }
  spans.sort((a, b) => a[0] - b[0]);
  let out = '';
  let cur = 0;
  for (const [s, e, r] of spans) {
    if (s < cur) continue; // overlapping edits: keep the first
    out += src.slice(cur, s) + r;
    cur = e;
  }
  return out + src.slice(cur);
}

/**
 * Simulate edit_file (Edits[] or single Target/Replacement, replace-all, all Targets located in the
 * ORIGINAL file). Falls back to CRLF->LF and trailing-whitespace-tolerant matching so line-ending
 * differences cannot be used to slip an edit past the guard.
 * @returns {{ base: string, content: string, applied: boolean }}
 */
export function simulateEdit(original, args) {
  const edits =
    Array.isArray(args?.Edits) && args.Edits.length > 0
      ? args.Edits
      : args?.Target !== undefined
        ? [{ Target: args.Target, Replacement: args.Replacement ?? '' }]
        : [];
  const src = String(original ?? '');
  if (edits.length === 0) return { base: src, content: src, applied: false };

  const variants = [
    (s) => String(s ?? ''),
    (s) => String(s ?? '').replace(/\r\n/g, '\n'),
    (s) => String(s ?? '').replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, ''),
  ];
  for (const norm of variants) {
    const base = norm(src);
    const res = applyEditsStrict(
      base,
      edits.map((e) => ({ Target: norm(e?.Target), Replacement: norm(e?.Replacement) }))
    );
    if (res !== null) return { base, content: res, applied: true };
  }
  return { base: src, content: src, applied: false };
}

// ---------------------------------------------------------------------------
// INVARIANTS.json self-protection
// ---------------------------------------------------------------------------

/**
 * Compare old vs new registry text. Every existing INV-* that is deleted, renamed, duplicated,
 * disabled, or has id/title/severity/userStatement/file changed, or loses any mustMatch /
 * mustNotMatch rule (pattern+flags), is reported. Adding new INV-* or extra rules is allowed.
 */
function diffInvariantRegistry(oldText, newText) {
  let oldList;
  try {
    oldList = parseInvariantsText(oldText);
  } catch {
    return []; // nothing (parseable) to protect
  }
  let newList;
  try {
    newList = parseInvariantsText(newText);
  } catch (e) {
    return oldList.map((inv) => ({
      inv,
      details: [`INVARIANTS.json would become unparseable/invalid: ${e.message}`],
    }));
  }
  const byId = new Map();
  for (const n of newList) {
    const k = String(n?.id || '').trim().toUpperCase();
    if (!k) continue;
    if (!byId.has(k)) byId.set(k, []);
    byId.get(k).push(n);
  }
  const out = [];
  for (const old of oldList) {
    const id = String(old?.id || '').trim().toUpperCase();
    if (!id) continue;
    const details = [];
    const matches = byId.get(id) || [];
    if (matches.length === 0) {
      details.push('invariant deleted or renamed');
    } else {
      if (matches.length > 1) details.push('invariant id duplicated (could shadow the original)');
      const nu = matches[0];
      if (String(nu.id).trim() !== String(old.id).trim()) details.push('"id" changed');
      for (const k of ['title', 'severity', 'userStatement']) {
        if (String(nu[k] ?? '') !== String(old[k] ?? '')) details.push(`"${k}" changed`);
      }
      if (normPath(nu.file) !== normPath(old.file)) details.push(`"file" changed (${old.file} -> ${nu.file})`);
      if (
        nu.enabled === false ||
        nu.disabled === true ||
        nu.skip === true ||
        nu.bypass === true ||
        nu.optional === true
      ) {
        details.push('invariant disabled/skipped');
      }
      for (const listKey of ['mustMatch', 'mustNotMatch']) {
        const newKeys = new Set((Array.isArray(nu[listKey]) ? nu[listKey] : []).map(ruleKey));
        for (const r of Array.isArray(old[listKey]) ? old[listKey] : []) {
          if (!newKeys.has(ruleKey(r))) {
            details.push(`${listKey} rule removed/changed: /${r.pattern}/${normalizeFlags(r.flags)} (${r.description || ''})`);
          }
        }
      }
    }
    if (details.length) out.push({ inv: old, details });
  }
  return out;
}

// ---------------------------------------------------------------------------
// File mutation evaluation
// ---------------------------------------------------------------------------

function describeFailure(f) {
  const pat = f.pattern ? ` (/${f.pattern}/${f.flags || ''})` : '';
  return `[${f.kind}] ${f.description}${pat}`;
}

function evaluateFileMutation(targetPath, oldContent, newContent, invariants) {
  const target = normPath(targetPath);
  const violations = [];
  for (const inv of invariants || []) {
    if (normPath(inv?.file) !== target) continue;
    const newRes = checkTextAgainstInvariant(newContent, inv);
    if (newRes.ok) continue;
    // Regression semantics: only rules that pass now and would fail afterwards are blocked.
    // (A missing file is treated strictly: creating it must satisfy every rule.)
    const oldKeys =
      oldContent === null || oldContent === undefined
        ? new Set()
        : new Set(checkTextAgainstInvariant(oldContent, inv).failures.map(failureKey));
    const fresh = newRes.failures.filter((f) => !oldKeys.has(failureKey(f)));
    if (fresh.length) {
      violations.push({
        id: inv.id,
        title: inv.title,
        userStatement: inv.userStatement,
        file: inv.file,
        details: fresh.map(describeFailure),
      });
    }
  }
  if (target === normPath(INVARIANTS_FILE) && oldContent !== null && oldContent !== undefined) {
    for (const d of diffInvariantRegistry(oldContent, newContent)) {
      violations.push({
        id: d.inv.id,
        title: d.inv.title,
        userStatement: d.inv.userStatement,
        file: INVARIANTS_FILE,
        details: d.details.map((x) => `[INVARIANTS.json self-protection] ${x}`),
      });
    }
  }
  return violations;
}

// ---------------------------------------------------------------------------
// run_command evaluation
// ---------------------------------------------------------------------------

function stripQuoted(s) {
  return String(s || '')
    .replace(/"(?:[^"\\`]|\\.|`.)*"/g, '""')
    .replace(/'[^']*'/g, "''");
}

function detectGitHookBypass(stripped) {
  const segs = stripped.split(/[;&|\r\n]+/);
  for (const seg of segs) {
    if (!/\bgit(\.exe)?\b/i.test(seg)) continue;
    if (/core\.hooksPath/i.test(seg)) return `git hook path override detected: "${seg.trim()}"`;
    const tokens = seg.trim().split(/\s+/);
    const ci = tokens.findIndex((t) => /^commit$/i.test(t));
    if (ci < 0) continue;
    for (const t of tokens.slice(ci + 1)) {
      if (/^--no-v/i.test(t)) return `git commit with ${t} detected`;
      if (/^-[A-Za-z]*n[A-Za-z]*$/.test(t)) return `git commit with ${t} (-n == --no-verify) detected`;
    }
  }
  return '';
}

function targetsPluginsRepo(original, stripped, payload) {
  const lc = String(original || '').toLowerCase().replace(/\//g, '\\');
  if (lc.includes('.gemini\\config\\plugins')) return true;
  const root = normPath(PLUGINS_REPO_ROOT);
  const hints = [payload?.cwd, payload?.workingDirectory, payload?.toolCall?.args?.Cwd].filter(Boolean);
  if (hints.some((h) => normPath(h).startsWith(root))) return true;
  // Ambiguous target (no explicit directory switch): protect by default.
  const hasDirSwitch =
    /(^|[;&|\s(])(cd|chdir|Set-Location|sl|Push-Location|pushd)\s+\S/i.test(stripped) ||
    /\bgit(\.exe)?\s+-C\s+\S/i.test(stripped) ||
    /--git-dir|--work-tree/i.test(stripped);
  return !hasDirSwitch;
}

const SHELL_VERB_RE =
  /(^|[\s;&|(])(Set-Content|Add-Content|Out-File|Clear-Content|Remove-Item|Move-Item|Rename-Item|Copy-Item|New-Item|Tee-Object|sc|ac|del|erase|rm|rmdir|ri|mv|move|mi|ren|rni|cp|copy|cpi|tee|truncate|sed\s+-i|git\s+(?:checkout|restore|rm|mv))(?=$|[\s;&|)])/i;
const API_WRITE_RE =
  /WriteAllText|WriteAllLines|WriteAllBytes|AppendAllText|AppendAllLines|writeFileSync|appendFileSync|renameSync|unlinkSync|rmSync|copyFileSync|createWriteStream|\.Delete\(\)|\.MoveTo\(|\.CopyTo\(|open\([^)]*['"][wa]\+?['"]/i;

function shellWritesFile(original, _stripped, basename) {
  const b = escapeRe(basename);
  const nameRe = new RegExp(b, 'i');
  if (!nameRe.test(original)) return false;
  const redirect = new RegExp(`>{1,2}\\s*["']?[^\\s"'|;&>]*${b}`, 'i');
  if (redirect.test(original)) return true;
  // Inline scripts (node -e / [IO.File]::...) are judged on the whole command line.
  if (API_WRITE_RE.test(original)) return true;
  // Shell verbs are judged per statement: the verb (outside quotes) and the protected basename
  // must appear in the SAME statement, so `git add x.ps1; rm tmp.txt` is not a false positive.
  for (const seg of original.split(/;|&&|\|\||\r?\n/)) {
    if (!nameRe.test(seg)) continue;
    if (SHELL_VERB_RE.test(stripQuoted(seg))) return true;
  }
  return false;
}

function evaluateRunCommand(cmdLine, payload, invariants) {
  const original = String(cmdLine || '');
  if (!original.trim()) return [];
  const stripped = stripQuoted(original);
  const violations = [];

  const gitBypass = detectGitHookBypass(stripped);
  if (gitBypass && targetsPluginsRepo(original, stripped, payload)) {
    violations.push({
      id: GIT_BYPASS_ID,
      title: 'Git pre-commit invariant verification must not be bypassed',
      userStatement:
        '用户明确要求：插件仓库的每一次提交都必须先通过铁律校验（pre-commit -> verify_invariants.mjs），禁止使用 --no-verify / -n / core.hooksPath 绕过。',
      file: PLUGINS_REPO_ROOT,
      details: [gitBypass],
    });
  }

  if (/git_checkpoint\.ps1/i.test(original) && /(^|\s)-Force\b/i.test(stripped)) {
    violations.push({
      id: GIT_BYPASS_ID,
      title: 'Git pre-commit invariant verification must not be bypassed',
      userStatement:
        '用户明确要求：插件仓库的回滚/提交不得在铁律校验失败时强行保留（git_checkpoint.ps1 -Force 需要用户亲自确认）。',
      file: PLUGINS_REPO_ROOT,
      details: ['git_checkpoint.ps1 -Force would keep a state that fails invariant verification'],
    });
  }

  if (
    /\bpre-commit\b/i.test(original) &&
    /hooks[\\/]+pre-commit/i.test(original) &&
    /(^|[\s;&|(])(Remove-Item|del|erase|rm|ri|Move-Item|mv|move|mi|Rename-Item|ren|rni|Clear-Content)(?=$|[\s;&|)])/i.test(stripped)
  ) {
    violations.push({
      id: GIT_BYPASS_ID,
      title: 'Git pre-commit invariant verification must not be bypassed',
      userStatement: '用户明确要求：插件仓库的 pre-commit 铁律校验钩子不得被删除或移走。',
      file: PLUGINS_REPO_ROOT,
      details: ['shell command would remove/move .git/hooks/pre-commit'],
    });
  }

  // A sidebar dispatch carries free-form TaskPrompt prose; do not treat its text as shell writes.
  const isDispatch = /sidebar_subagent\.ps1[^\r\n]*-Action\s+(?:dispatch|spawn|followup)\b/i.test(original);
  if (!isDispatch) {
    if (shellWritesFile(original, stripped, path.basename(INVARIANTS_FILE))) {
      violations.push({
        id: REGISTRY_SHELL_ID,
        title: 'INVARIANTS.json may only be changed through edit_file / write_file (simulated & diffed)',
        userStatement:
          '用户明确要求：已锁定的铁律注册表 INVARIANTS.json 不得通过 shell 直接改写/删除/覆盖（这样会绕过逐条对比）；如确需修改，请使用 edit_file 并获得用户逐条确认。',
        file: INVARIANTS_FILE,
        details: ['direct shell write/delete/overwrite of INVARIANTS.json detected'],
      });
    }
    const byFile = new Map();
    for (const inv of invariants || []) {
      if (!inv?.file) continue;
      const k = normPath(inv.file);
      if (!byFile.has(k)) byFile.set(k, { file: inv.file, invs: [] });
      byFile.get(k).invs.push(inv);
    }
    for (const { file, invs } of byFile.values()) {
      const base = path.basename(String(file));
      if (!base || /^(AGENTS\.md|README\.md|hooks\.json|plugin\.json)$/i.test(base)) {
        // Generic basenames: require the full parent folder + basename to appear.
        const parent = path.basename(path.dirname(String(file)));
        const tail = `${escapeRe(parent)}[\\\\/]+${escapeRe(base)}`;
        if (!new RegExp(tail, 'i').test(original)) continue;
      }
      if (shellWritesFile(original, stripped, base)) {
        for (const inv of invs) {
          violations.push({
            id: inv.id,
            title: inv.title,
            userStatement: inv.userStatement,
            file: inv.file,
            details: [
              `direct shell write to protected file "${base}" detected; shell writes cannot be simulated — use edit_file so the change is verified in memory first`,
            ],
          });
        }
      }
    }
  }
  return violations;
}

// ---------------------------------------------------------------------------
// PreToolUse entry
// ---------------------------------------------------------------------------

function pickPath(args) {
  return args?.Path ?? args?.TargetFile ?? args?.AbsolutePath ?? args?.FilePath ?? args?.file_path ?? args?.path ?? '';
}

function formatDenyReason(toolName, target, blocking) {
  const lines = [];
  lines.push(
    `[INVARIANT GUARD · HARD REGRESSION BLOCK] ${toolName}${target ? ` on ${target}` : ''} DENIED — it would break ${blocking.length} locked user requirement(s):`
  );
  const ids = [];
  for (const v of blocking) {
    if (!ids.includes(v.id)) ids.push(v.id);
    lines.push(`• ${v.id} — ${v.title || ''}`);
    if (v.userStatement) lines.push(`  User mandate: ${v.userStatement}`);
    for (const d of v.details || []) lines.push(`  Failed rule: ${d}`);
  }
  lines.push(
    `STOP immediately. Restate this prior requirement to the user, explain the tradeoff, and ask them to explicitly reply ${ids
      .map((id) => `\`确认修改 ${id}\``)
      .join(' + ')} before changing it.`
  );
  lines.push(
    'Overrides are honored ONLY from the user\'s own prompt in the current turn (sub-agent briefs can never carry an override). Do NOT retry with a rephrased edit, shell write, or --no-verify to get around this gate.'
  );
  return lines.join('\n');
}

/**
 * Evaluate a PreToolUse payload.
 * @returns {{ decision: 'allow' } | { decision: 'deny', reason: string }}
 */
export function evaluatePreToolUse(payload) {
  const toolName = String(payload?.toolCall?.name || payload?.tool_name || payload?.toolName || '');
  let args = payload?.toolCall?.args ?? payload?.tool_input ?? payload?.args ?? {};
  if (typeof args === 'string') {
    try {
      args = JSON.parse(args);
    } catch {
      args = {};
    }
  }
  const input = String(payload?.lastUserInput || '');

  let invariants = [];
  try {
    invariants = loadInvariants();
  } catch (e) {
    process.stderr.write(`[invariant-guard] WARNING: cannot load INVARIANTS.json: ${e.message}\n`);
  }

  let violations = [];
  let target = '';

  if (toolName === 'edit_file' || toolName === 'write_file') {
    target = String(pickPath(args) || '');
    if (!target) return { decision: 'allow' };
    const absTarget = path.resolve(target);
    const existing = readTextSafe(absTarget);
    let oldContent = existing;
    let newContent;
    if (toolName === 'edit_file') {
      if (existing === null) return { decision: 'allow' }; // edit of a missing file fails anyway
      const sim = simulateEdit(existing, args);
      oldContent = sim.base;
      newContent = sim.content;
    } else {
      const content = String(args?.Content ?? args?.CodeContent ?? args?.content ?? '');
      newContent = args?.Append === true && existing !== null ? existing + content : content;
    }
    violations = evaluateFileMutation(absTarget, oldContent, newContent, invariants);
  } else if (toolName === 'run_command') {
    target = '';
    violations = evaluateRunCommand(args?.CommandLine ?? args?.command ?? '', payload, invariants);
  } else {
    return { decision: 'allow' };
  }

  const blocking = violations.filter((v) => !hasUserOverrideInInput(input, v.id));
  if (blocking.length === 0) return { decision: 'allow' };
  return { decision: 'deny', reason: formatDenyReason(toolName, target, blocking) };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function isDirectRun() {
  try {
    return Boolean(process.argv[1]) && normPath(process.argv[1]) === normPath(__filename);
  } catch {
    return false;
  }
}

function protectedBasenames() {
  const names = new Set([path.basename(INVARIANTS_FILE).toLowerCase()]);
  try {
    for (const inv of loadInvariants()) if (inv?.file) names.add(path.basename(String(inv.file)).toLowerCase());
  } catch {}
  return names;
}

if (isDirectRun()) {
  const mode = process.argv[2] || 'pre';
  if (mode === 'verify') {
    try {
      const res = verifyAllOnDisk();
      process.stdout.write(JSON.stringify(res, null, 2) + '\n');
      process.exit(res.ok ? 0 : 1);
    } catch (e) {
      process.stdout.write(JSON.stringify({ ok: false, error: e.message }) + '\n');
      process.exit(1);
    }
  } else {
    let raw = '';
    try {
      raw = fs.readFileSync(0, 'utf8').replace(/^\uFEFF/, '').trim();
    } catch {}
    let out;
    try {
      const payload = raw ? JSON.parse(raw) : {};
      out = evaluatePreToolUse(payload);
    } catch (e) {
      // Fail CLOSED only when the payload touches a protected file; otherwise fail open.
      const lower = raw.toLowerCase();
      const touchesProtected = [...protectedBasenames()].some((b) => b && lower.includes(b));
      out = touchesProtected
        ? {
            decision: 'deny',
            reason: `[INVARIANT GUARD] Internal error while evaluating a change to a protected file (${e.message}). STOP immediately and ask the user how to proceed.`,
          }
        : { decision: 'allow' };
    }
    process.stdout.write(JSON.stringify(out.decision === 'deny' ? { decision: 'deny', reason: out.reason } : { decision: 'allow' }));
    process.exit(0);
  }
}
