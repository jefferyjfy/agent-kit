#!/usr/bin/env node
/**
 * invariant-guard :: On-disk invariant verifier
 *
 * Checks every locked invariant in INVARIANTS.json against the files currently on disk, prints a
 * PASS/FAIL summary (+ `git status --short` of the plugins repo when available).
 *
 * Usage:  node verify_invariants.mjs [--json] [--quiet] [--no-git]
 * Exit:   0 iff every invariant passes (and the registry is structurally valid), 1 otherwise.
 */

import { execFileSync } from 'node:child_process';
import {
  INVARIANTS_FILE,
  PLUGINS_REPO_ROOT,
  verifyAllOnDisk,
} from '../hooks/invariant_guard.mjs';

const argv = new Set(process.argv.slice(2));
const asJson = argv.has('--json');
const quiet = argv.has('--quiet');
const noGit = argv.has('--no-git');

function gitStatusShort() {
  try {
    const inside = execFileSync('git', ['-C', PLUGINS_REPO_ROOT, 'rev-parse', '--is-inside-work-tree'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    }).trim();
    if (inside !== 'true') return null;
    return execFileSync('git', ['-C', PLUGINS_REPO_ROOT, 'status', '--short'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
  } catch {
    return null;
  }
}

let report;
try {
  report = verifyAllOnDisk(INVARIANTS_FILE);
} catch (e) {
  if (asJson) process.stdout.write(JSON.stringify({ ok: false, error: e.message }) + '\n');
  else process.stdout.write(`[invariant-guard] FAIL: cannot load ${INVARIANTS_FILE}: ${e.message}\n`);
  process.exit(1);
}

const passed = report.results.filter((r) => r.ok).length;
const total = report.results.length;

if (asJson) {
  const out = { ...report, passed, total };
  if (!noGit) out.gitStatusShort = gitStatusShort();
  process.stdout.write(JSON.stringify(out, null, 2) + '\n');
} else {
  const lines = [];
  lines.push(`[invariant-guard] Registry: ${INVARIANTS_FILE}`);
  for (const err of report.registryErrors) lines.push(`  REGISTRY ERROR  ${err}`);
  for (const r of report.results) {
    if (r.ok) {
      if (!quiet) lines.push(`  PASS  ${r.id}  ${r.title || ''}`);
    } else {
      lines.push(`  FAIL  ${r.id}  ${r.title || ''}`);
      lines.push(`        file: ${r.file}`);
      for (const f of r.failures) {
        const pat = f.pattern ? ` (/${f.pattern}/${f.flags || ''})` : '';
        lines.push(`        - [${f.kind}] ${f.description}${pat}`);
      }
    }
  }
  lines.push(
    `[invariant-guard] ${report.ok ? 'ALL PASS' : 'FAILED'}: ${passed}/${total} invariants passed` +
      (report.registryErrors.length ? `, ${report.registryErrors.length} registry error(s)` : '')
  );
  if (!noGit) {
    const st = gitStatusShort();
    if (st !== null) {
      lines.push(`[invariant-guard] git status --short (${PLUGINS_REPO_ROOT}):`);
      lines.push(st.trim() ? st.replace(/\s+$/, '') : '  (clean)');
    }
  }
  process.stdout.write(lines.join('\n') + '\n');
}

process.exit(report.ok ? 0 : 1);
