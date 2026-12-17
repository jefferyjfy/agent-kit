#!/usr/bin/env node
/**
 * One-Way CoT-Stripped Antigravity Memory Reader for DeepSeek Harness (DSH)
 *
 * Reads Antigravity conversation transcripts (`~/.gemini/antigravity/brain/<id>`),
 * `.pbtxt` titles (`~/.gemini/antigravity/annotations/<id>.pbtxt`), and markdown
 * artifacts (`plan.md`, `walkthrough.md`, etc.) while DETERMINISTICALLY stripping
 * 100% of internal model thinking / CoT (`thought`, `thinking`, `reasoning`, `<think>`).
 *
 * Strictly ONE-WAY: exposes Antigravity memories -> DSH ONLY. Never reads `~/.dsh/sessions`.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const AGY_ROOT = path.join(os.homedir(), '.gemini', 'antigravity');
const BRAIN_DIR = path.join(AGY_ROOT, 'brain');
const ANNOTATIONS_DIR = path.join(AGY_ROOT, 'annotations');

export function stripAllCotFromText(raw) {
  if (typeof raw !== 'string' || !raw) return '';
  let text = raw;
  // Strip XML-style thinking / reasoning blocks
  text = text.replace(/<(think|thinking|thought|reasoning|analysis)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
  // Strip unclosed trailing <think>... blocks
  text = text.replace(/<(think|thinking|thought|reasoning)\b[^>]*>[\s\S]*$/gi, '');
  return text.trim();
}

function decodePbtxtString(escaped) {
  if (!escaped) return '';
  if (/\\[0-3][0-7]{2}/.test(escaped)) {
    const bytes = [];
    for (let i = 0; i < escaped.length; i += 1) {
      if (escaped[i] === '\\' && i + 3 < escaped.length && /^[0-3][0-7]{2}$/.test(escaped.slice(i + 1, i + 4))) {
        bytes.push(parseInt(escaped.slice(i + 1, i + 4), 8));
        i += 3;
      } else if (escaped[i] === '\\' && i + 1 < escaped.length) {
        const next = escaped[i + 1];
        const map = { n: 10, r: 13, t: 9, '"': 34, '\\': 92 };
        bytes.push(map[next] !== undefined ? map[next] : next.charCodeAt(0));
        i += 1;
      } else {
        const buf = Buffer.from(escaped[i], 'utf8');
        for (const b of buf) bytes.push(b);
      }
    }
    return Buffer.from(bytes).toString('utf8');
  }
  try {
    return JSON.parse(`"${escaped}"`);
  } catch {
    return escaped;
  }
}

function readPbtxtTitle(convId) {
  try {
    const p = path.join(ANNOTATIONS_DIR, `${convId}.pbtxt`);
    if (!fs.existsSync(p)) return { title: '', isSubagent: false };
    const raw = fs.readFileSync(p, 'utf8');
    let title = '';
    const m = raw.match(/title:\s*"((?:[^"\\]|\\.)*)"/);
    if (m) {
      title = decodePbtxtString(m[1]);
    }
    const cleanTitle = stripAllCotFromText(title);
    const isSubagent =
      /is_subagent:\s*true/i.test(raw) ||
      /tags:\s*"peer-subagent"/i.test(raw) ||
      /conversation_group_id:\s*"subagents-/i.test(raw) ||
      cleanTitle.includes('▸');
    return { title: cleanTitle, isSubagent };
  } catch {
    return { title: '', isSubagent: false };
  }
}

function extractCleanTurnsFromTranscript(transcriptPath, maxTurns = 24) {
  if (!fs.existsSync(transcriptPath)) return [];
  const raw = fs.readFileSync(transcriptPath, 'utf8');
  const lines = raw.split(/\r?\n/).filter(Boolean);
  const turns = [];

  for (const line of lines) {
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    if (!obj || typeof obj !== 'object') continue;

    // Explicitly skip any pure thought / reasoning / generic tool event types
    const evType = String(obj.type || obj.kind || obj.role || '').toLowerCase();
    const src = String(obj.source || '').toLowerCase();
    if (evType.includes('thought') || evType.includes('thinking') || evType.includes('reasoning')) {
      continue;
    }
    if (evType === 'generic' || evType === 'tool_result' || evType === 'tool_call') {
      continue;
    }

    // Extract user request or assistant visible response (NEVER obj.thought / obj.thinking / obj.reasoning)
    const role =
      evType === 'user_input' ||
      src === 'user_explicit' ||
      evType === 'user' ||
      obj.role === 'user' ||
      obj.sender === 'user' ||
      obj.author === 'user'
        ? 'user'
        : evType === 'planner_response' ||
            src === 'model' ||
            evType === 'assistant' ||
            evType === 'model' ||
            obj.role === 'assistant' ||
            obj.role === 'model'
          ? 'assistant'
          : '';

    let textCandidate = '';
    if (typeof obj.content === 'string') {
      textCandidate = obj.content;
    } else if (typeof obj.text === 'string') {
      textCandidate = obj.text;
    } else if (typeof obj.user_request === 'string') {
      textCandidate = obj.user_request;
    } else if (typeof obj.response === 'string') {
      textCandidate = obj.response;
    } else if (Array.isArray(obj.parts)) {
      // Filter out any part with `thought: true` or `type: 'thought'`!
      textCandidate = obj.parts
        .filter((p) => p && typeof p === 'object' && !p.thought && p.type !== 'thought' && p.type !== 'thinking')
        .map((p) => (typeof p.text === 'string' ? p.text : ''))
        .filter(Boolean)
        .join('\n');
    } else if (Array.isArray(obj.content)) {
      textCandidate = obj.content
        .filter((p) => p && typeof p === 'object' && !p.thought && p.type !== 'thought' && p.type !== 'thinking')
        .map((p) => (typeof p.text === 'string' ? p.text : ''))
        .filter(Boolean)
        .join('\n');
    }

    if (!textCandidate) {
      // Check nested user request tags in generic step records
      const rawLineCheck = typeof obj.message === 'string' ? obj.message : '';
      if (rawLineCheck) textCandidate = rawLineCheck;
    }

    if (!textCandidate) continue;

    // Extract <USER_REQUEST>...</USER_REQUEST> cleanly when present
    const urMatch = textCandidate.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i);
    const inferredRole = urMatch ? 'user' : role;
    if (!inferredRole) continue;

    // Skip system wakeups
    if (!urMatch && textCandidate.includes('<SYSTEM_MESSAGE>') && !textCandidate.includes('<USER_REQUEST>')) {
      continue;
    }

    const clean = stripAllCotFromText(urMatch ? urMatch[1] : textCandidate);
    if (!clean) continue;

    turns.push({
      role: inferredRole,
      text: clean.length > 3500 ? `${clean.slice(0, 3500)}…[已截断]` : clean,
      timestamp: obj.timestamp || obj.createdAt || '',
    });
  }

  return turns.slice(-maxTurns);
}

function listMarkdownArtifacts(convDir) {
  const artifacts = [];
  try {
    const entries = fs.readdirSync(convDir, { withFileTypes: true });
    for (const ent of entries) {
      if (!ent.isFile() || !ent.name.endsWith('.md')) continue;
      const full = path.join(convDir, ent.name);
      const st = fs.statSync(full);
      artifacts.push({
        name: ent.name,
        size: st.size,
        updatedAt: st.mtime.toISOString(),
      });
    }
  } catch {
    // ignore
  }
  return artifacts;
}

export function listAntigravityMemories({ limit = 20, includeSubagents = false } = {}) {
  if (!fs.existsSync(BRAIN_DIR)) return [];
  const items = [];
  let entries = [];
  try {
    entries = fs.readdirSync(BRAIN_DIR, { withFileTypes: true });
  } catch {
    return [];
  }

  for (const ent of entries) {
    if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
    const convId = ent.name;
    const convDir = path.join(BRAIN_DIR, convId);
    const transcriptPath = path.join(convDir, '.system_generated', 'logs', 'transcript.jsonl');
    const hasTranscript = fs.existsSync(transcriptPath);
    const artifacts = listMarkdownArtifacts(convDir);
    if (!hasTranscript && artifacts.length === 0) continue;

    const meta = readPbtxtTitle(convId);
    if (!includeSubagents && meta.isSubagent) continue;

    let mtimeMs = 0;
    try {
      mtimeMs = hasTranscript ? fs.statSync(transcriptPath).mtimeMs : fs.statSync(convDir).mtimeMs;
    } catch {
      continue;
    }

    items.push({
      conversationId: convId,
      title: meta.title || `Antigravity 会话 (${convId.slice(0, 8)})`,
      isSubagent: meta.isSubagent,
      updatedAt: new Date(mtimeMs).toISOString(),
      mtimeMs,
      artifacts: artifacts.map((a) => a.name),
      hasTranscript,
    });
  }

  items.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return items.slice(0, Math.max(1, Math.min(100, Number(limit) || 20))).map(({ mtimeMs, ...rest }) => rest);
}

export function readAntigravityMemory(conversationId, { maxTurns = 20, includeArtifacts = true } = {}) {
  let targetId = String(conversationId || '').trim();
  if (!targetId || targetId === 'latest') {
    const recent = listAntigravityMemories({ limit: 1, includeSubagents: false });
    if (recent.length === 0) {
      return { found: false, error: '未找到任何 Antigravity 会话记忆。' };
    }
    targetId = recent[0].conversationId;
  }

  // Path traversal guard
  if (!/^[a-zA-Z0-9_-]{6,80}$/.test(targetId)) {
    return { found: false, error: `无效的 conversationId: ${targetId}` };
  }

  const convDir = path.join(BRAIN_DIR, targetId);
  if (!fs.existsSync(convDir)) {
    return { found: false, error: `未找到会话目录: ${targetId}` };
  }

  const meta = readPbtxtTitle(targetId);
  const transcriptPath = path.join(convDir, '.system_generated', 'logs', 'transcript.jsonl');
  const turns = extractCleanTurnsFromTranscript(transcriptPath, maxTurns);

  const artifactContents = [];
  if (includeArtifacts) {
    for (const art of listMarkdownArtifacts(convDir).slice(0, 6)) {
      try {
        const raw = fs.readFileSync(path.join(convDir, art.name), 'utf8');
        const clean = stripAllCotFromText(raw);
        artifactContents.push({
          name: art.name,
          updatedAt: art.updatedAt,
          content: clean.length > 6000 ? `${clean.slice(0, 6000)}…[已截断]` : clean,
        });
      } catch {
        // skip unreadable artifact
      }
    }
  }

  return {
    found: true,
    conversationId: targetId,
    title: meta.title || `Antigravity 会话 (${targetId.slice(0, 8)})`,
    cotStripped: true,
    turnCount: turns.length,
    turns,
    artifacts: artifactContents,
  };
}

export function searchAntigravityMemories(query, { limit = 10 } = {}) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return listAntigravityMemories({ limit });

  const candidates = listAntigravityMemories({ limit: 40, includeSubagents: false });
  const hits = [];

  for (const item of candidates) {
    if (hits.length >= limit) break;
    const titleMatch = item.title.toLowerCase().includes(q);
    const detail = readAntigravityMemory(item.conversationId, { maxTurns: 30, includeArtifacts: true });
    if (!detail.found) continue;

    const matchingTurns = detail.turns.filter((t) => t.text.toLowerCase().includes(q));
    const matchingArtifacts = detail.artifacts.filter(
      (a) => a.name.toLowerCase().includes(q) || a.content.toLowerCase().includes(q)
    );

    if (titleMatch || matchingTurns.length > 0 || matchingArtifacts.length > 0) {
      hits.push({
        conversationId: item.conversationId,
        title: item.title,
        updatedAt: item.updatedAt,
        matchedTurns: matchingTurns.slice(-3),
        matchedArtifacts: matchingArtifacts.map((a) => ({
          name: a.name,
          preview: a.content.slice(0, 400),
        })),
        cotStripped: true,
      });
    }
  }

  return hits;
}
