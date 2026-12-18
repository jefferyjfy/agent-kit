#!/usr/bin/env node
/**
 * Lossless `v0 -> v4` Session Migration Patcher for Native DeepSeek Harness (DSH 0.3.x)
 *
 * Applies idempotent, `.agy-v0mig.bak` backup-safe, `vm.Script` / `node --check` syntax-verified
 * normalizations across `@deepseek-ai/dsh-session-format-v0-to-v1`, `v1-to-v2`, `v2-to-v3`,
 * `v3-to-v4`, and `@deepseek-ai/dsh-session-persistence-jsonl/lib/worker.cjs`:
 *
 *   a) `v2 -> v3` `assertSource`: admit any non-empty string `source["kind"]`
 *      (`"plugin:dsh-infinite-gen-n"`, `"model-selection"`, etc.).
 *   b) `v2 -> v3` `assertContentKind` & `v3 -> v4` `migrateBlock` / `migrateChunk`:
 *      admit any non-empty string content block `kind` and prevent double `plugin:plugin:` prefixing.
 *   c) `v0 -> v1` `pluginSourceValue` (preserving `// [infinite-gen-n] mnemon summary off-notice`
 *      so `dsh-infinite-gen-n` patch #39 stays green): accept custom `form` strings, arbitrary
 *      extra JSON keys on `kind: "plugin"`, `summary` off-`notice`, and `sections` arrays;
 *      normalize legacy `request/header` `reason === "fallback"` -> `"change"`; treat retired
 *      `mode/set` / `request/header-delta` and `ignorable === true` unknown events as ignorable
 *      through `v0 -> v3` (`!event.type.startsWith("plugin:")` in `v3 -> v4`).
 *   d) `v1 -> v2` `legacyInterruptedTurn`: synthesize `turn/end { reason: { kind: "interrupted" } }`
 *      when `turn/start { turn: openTurn + 1 }` follows an unclosed `openTurn` (`openStep === null`)
 *      even without a prior `agent/inbox/spliced` (pre-inbox `0.1.2-rc.1` crashed turns).
 *   e) `v2 -> v3` `ReleasedV2ToV3Stage`: handle `request/header` changed prompt before `step/start`
 *      (`pendingPrompt` emitted on next `step/start`) AND pre-first-step `SURFACE_TYPES`
 *      (`user/message` before first `step/start` buffered in `preHeadBuffer` with `this.mapping`
 *      seq remapping and flushed right after `step/start` + `emitSystem`, plus synthetic head step
 *      in `finish()` for 0-step sessions).
 *
 * STRICT FIREWALL INVARIANT:
 *   NEVER reads, lists, or touches `~/.dsh/sessions/**` or `~/.dsh/.credentials.yaml`.
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

export const PATCH_VERSION_TAG = 'agy-v0mig-v1';
export const BACKUP_SUFFIX = '.agy-v0mig.bak';

const TARGET_SPECS = [
  {
    key: 'v0-to-v1',
    pkgName: 'dsh-session-format-v0-to-v1',
    relFile: path.join('lib', 'index.js'),
    moduleKind: 'esm',
    patchFn: (code) => patchV0ToV1Code(code, { isWorker: false }),
  },
  {
    key: 'v1-to-v2',
    pkgName: 'dsh-session-format-v1-to-v2',
    relFile: path.join('lib', 'index.js'),
    moduleKind: 'esm',
    patchFn: (code) => patchV1ToV2Code(code),
  },
  {
    key: 'v2-to-v3',
    pkgName: 'dsh-session-format-v2-to-v3',
    relFile: path.join('lib', 'index.js'),
    moduleKind: 'esm',
    patchFn: (code) => patchV2ToV3Code(code),
  },
  {
    key: 'v3-to-v4',
    pkgName: 'dsh-session-format-v3-to-v4',
    relFile: path.join('lib', 'index.js'),
    moduleKind: 'esm',
    patchFn: (code) => patchV3ToV4Code(code),
  },
  {
    key: 'persistence-jsonl-worker',
    pkgName: 'dsh-session-persistence-jsonl',
    relFile: path.join('lib', 'worker.cjs'),
    moduleKind: 'cjs',
    patchFn: (code) => patchWorkerCjsCode(code),
  },
  {
    key: 'client-connection-nav',
    pkgName: 'dsh-client-connection',
    relFile: path.join('lib', 'index.js'),
    moduleKind: 'esm',
    patchFn: (code) => patchClientConnectionNavCode(code),
  },
  {
    key: 'host-auth-token-samesite',
    pkgName: 'dsh-host-authentication-token',
    relFile: path.join('lib', 'index.js'),
    moduleKind: 'esm',
    patchFn: (code) => patchHostAuthTokenSameSiteCode(code),
  },
];

function applyRule(code, { id, marker, match, replace }) {
  if (code.includes(marker)) {
    return { code, status: 'already', id };
  }
  let matched = false;
  let next;
  if (match instanceof RegExp) {
    if (match.test(code)) {
      matched = true;
      next = typeof replace === 'function' ? code.replace(match, replace) : code.replace(match, replace);
    }
  } else if (typeof match === 'string') {
    const idx = code.indexOf(match);
    if (idx !== -1) {
      matched = true;
      const rep = typeof replace === 'function' ? replace(match) : replace;
      next = code.slice(0, idx) + rep + code.slice(idx + match.length);
    }
  }
  if (!matched || next === code) {
    throw new Error(`[${PATCH_VERSION_TAG}] rule "${id}" pattern did not match target source`);
  }
  if (!next.includes(marker)) {
    throw new Error(`[${PATCH_VERSION_TAG}] rule "${id}" replacement omitted marker ${marker}`);
  }
  return { code: next, status: 'patched', id };
}

function runRuleChain(initialCode, rules) {
  let current = initialCode.replace(/\r\n/g, '\n');
  const hadCrLf = initialCode.includes('\r\n') && !initialCode.replace(/\r\n/g, '').includes('\n');
  const ruleStatuses = [];
  for (const rule of rules) {
    const res = applyRule(current, rule);
    current = res.code;
    ruleStatuses.push({ id: res.id, status: res.status });
  }
  const finalCode = hadCrLf ? current.replace(/\n/g, '\r\n') : current;
  return {
    code: finalCode,
    changed: finalCode !== initialCode,
    ruleStatuses,
  };
}

function buildV0ToV1Rules({ isWorker = false }) {
  const mPlugin = `/* [${PATCH_VERSION_TAG}:pluginSourceValue] */`;
  const mCoords = `/* [${PATCH_VERSION_TAG}:v0Coordinates] */`;
  const mPayload = `/* [${PATCH_VERSION_TAG}:v0EventPayload] */`;
  const mNorm = `/* [${PATCH_VERSION_TAG}:normalizeReleasedV0Event] */`;
  const mReqHdr = `/* [${PATCH_VERSION_TAG}:legacyRequestHeader] */`;

  const rules = [
    {
      id: 'v0:pluginSourceValue',
      marker: mPlugin,
      match:
        /function pluginSourceValue\(source, label\) \{\n\tconst optional = \[\n\t\t"form",\n\t\t"sections",\n\t\t"summary"\n\t\];[\s\S]*?(?:throw new SessionFormatError\(`\$\{label\} summary requires notice form`\);|\/\/ \[infinite-gen-n\] mnemon summary off-notice)\n\}/,
      replace: () =>
        [
          'function pluginSourceValue(source, label) {',
          `\t${mPlugin}`,
          '\tconst optional = Object.keys(source).filter((key) => key !== "kind" && key !== "plugin");',
          '\tassertReleasedV0Keys(source, ["kind", "plugin"], optional, label);',
          '\tfor (const key of optional) if (!isJsonValue(source[key])) throw new SessionFormatError(`${label} ${key} is not lossless JSON`);',
          '\tnonEmptyString(source["plugin"], `${label} plugin`);',
          '\tif (source["plugin"] === "compact") {',
          '\t\tnonEmptyString(source["compactionId"], `${label} compactionId`);',
          '\t\tif (source["sourceCommandId"] !== void 0) nonEmptyString(source["sourceCommandId"], `${label} sourceCommandId`);',
          '\t}',
          '\tconst form = source["form"];',
          '\tif (form !== void 0) nonEmptyString(form, `${label} form`);',
          '\tif (source["sections"] !== void 0) arrayValue(source["sections"], `${label} sections`, (member, memberLabel) => {',
          '\t\tconst section = releasedV0Record(member, memberLabel);',
          '\t\tif (section["name"] !== void 0) nonEmptyString(section["name"], `${memberLabel} name`);',
          '\t\tif (section["text"] !== void 0) stringValue(section["text"], `${memberLabel} text`);',
          '\t});',
          '\tif (source["summary"] !== void 0) stringValue(source["summary"], `${label} summary`); // [infinite-gen-n] mnemon summary off-notice',
          '}',
        ].join('\n'),
    },
  ];

  if (!isWorker) {
    rules.push({
      id: 'v0:assertReleasedArtifactCoordinates',
      marker: mCoords,
      match: [
        '\t\tconst ignorableCurrent = !allowLegacySteering && !currentKnown && record["ignorable"] === true;',
        '\t\tif (!currentKnown && !legacy && !ignorableCurrent && !vocabularyNeutral) {',
        '\t\t\tif (allowLegacySteering) throw new SessionFormatUnsupportedMigrationError(`format v0 contains unknown historical event type ${JSON.stringify(type)} at seq ${index}; migration refuses unknown historical events even when ignorable`);',
        '\t\t\tthrow new SessionFormatUnsupportedMigrationError(`format v1 contains unknown required event type ${JSON.stringify(type)} at seq ${index}`);',
        '\t\t}',
        '\t\tconst surface = disposition !== void 0 ? SURFACE_EVENT_TYPES.has(type) : type === "steering/message";',
        '\t\tassertReleasedV0Keys(record, EVENT_REQUIRED, frozenEnvelope ? surface ? SURFACE_OPTIONAL : LOG_OPTIONAL : SURFACE_OPTIONAL, `Session event ${index}`);',
      ].join('\n'),
      replace: [
        `\t\t${mCoords}`,
        '\t\tconst ignorableCurrent = !currentKnown && (record["ignorable"] === true || type === "mode/set" || type === "request/header-delta");',
        '\t\tif (!currentKnown && !legacy && !ignorableCurrent && !vocabularyNeutral) {',
        '\t\t\tif (allowLegacySteering) throw new SessionFormatUnsupportedMigrationError(`format v0 contains unknown historical event type ${JSON.stringify(type)} at seq ${index}; migration refuses unknown historical events even when ignorable`);',
        '\t\t\tthrow new SessionFormatUnsupportedMigrationError(`format v1 contains unknown required event type ${JSON.stringify(type)} at seq ${index}`);',
        '\t\t}',
        '\t\tconst surface = disposition !== void 0 ? SURFACE_EVENT_TYPES.has(type) : type === "steering/message";',
        '\t\tassertReleasedV0Keys(record, EVENT_REQUIRED, frozenEnvelope ? surface || ignorableCurrent ? SURFACE_OPTIONAL : LOG_OPTIONAL : SURFACE_OPTIONAL, `Session event ${index}`);',
      ].join('\n'),
    });
  }

  rules.push(
    {
      id: 'v0:assertReleasedEventPayload',
      marker: mPayload,
      match:
        '\tif (disposition === void 0) throw new SessionFormatUnsupportedMigrationError(`format v0 contains unknown historical event type ${JSON.stringify(event.type)} at seq ${event.seq}; migration refuses unknown historical events even when ignorable`);',
      replace: [
        `\t${mPayload}`,
        '\tif (disposition === void 0) {',
        '\t\tif (event["ignorable"] === true || event.type === "request/header-delta" || event.type === "mode/set") return;',
        '\t\tthrow new SessionFormatUnsupportedMigrationError(`format v0 contains unknown historical event type ${JSON.stringify(event.type)} at seq ${event.seq}; migration refuses unknown historical events even when ignorable`);',
        '\t}',
      ].join('\n'),
    },
    {
      id: 'v0:normalizeReleasedV0Event',
      marker: mNorm,
      match: [
        'function normalizeReleasedV0Event(event, sessionId, state) {',
        '\tconst named = normalizeLegacyCompactionType(event);',
        '\tassertSupportedLegacyType(named, sessionId);',
      ].join('\n'),
      replace: [
        'function normalizeReleasedV0Event(event, sessionId, state) {',
        `\t${mNorm}`,
        '\tconst named = normalizeLegacyCompactionType(event);',
        '\tif (named.type === "request/header-delta" || named.type === "mode/set") return {',
        '\t\t...named,',
        '\t\tignorable: true',
        '\t};',
        '\tif (RELEASED_V0_EVENT_DISPOSITIONS[named.type] === void 0 && named.type !== "steering/message" && named["ignorable"] === true) return named;',
        '\tassertSupportedLegacyType(named, sessionId);',
      ].join('\n'),
    },
    {
      id: 'v0:legacyRequestHeaderAndSupportedType',
      marker: mReqHdr,
      match: [
        'function normalizeLegacyRequestHeader(event, sessionId) {',
        '\tif (event.type !== "request/header") return event;',
        '\tconst data = releasedV0Record(event.data, `request/header ${event.seq} data`);',
        '\tconst header = releasedV0Record(data["header"], `request/header ${event.seq} header`);',
        '\tif (!Object.hasOwn(header, "messagePrefix")) return event;',
        '\tif (!Array.isArray(header["messagePrefix"])) throw new SessionFormatError(`session ${JSON.stringify(sessionId)} contains malformed request/header messagePrefix at seq ${event.seq}`);',
        '\tconst { messagePrefix: _messagePrefix, ...currentHeader } = header;',
        '\treturn {',
        '\t\t...event,',
        '\t\tdata: {',
        '\t\t\t...data,',
        '\t\t\theader: currentHeader',
        '\t\t}',
        '\t};',
        '}',
        'function assertSupportedLegacyType(event, sessionId) {',
        '\tif (event.type === "request/header-delta" || event.type === "mode/set") throw new SessionFormatUnsupportedMigrationError(`session ${JSON.stringify(sessionId)} contains unsupported legacy ${event.type} event at seq ${event.seq}`);',
        '\tif (event.type === "request/header") {',
        '\t\tif (releasedV0Record(event.data, `request/header ${event.seq} data`)["reason"] === "fallback") throw new SessionFormatUnsupportedMigrationError(`session ${JSON.stringify(sessionId)} contains unsupported request/header reason "fallback" at seq ${event.seq}`);',
        '\t}',
        '}',
      ].join('\n'),
      replace: [
        'function normalizeLegacyRequestHeader(event, sessionId) {',
        `\t${mReqHdr}`,
        '\tif (event.type !== "request/header") return event;',
        '\tconst data = releasedV0Record(event.data, `request/header ${event.seq} data`);',
        '\tconst header = releasedV0Record(data["header"], `request/header ${event.seq} header`);',
        '\tconst normalizedData = data["reason"] === "fallback" ? {',
        '\t\t...data,',
        '\t\treason: "change"',
        '\t} : data;',
        '\tif (!Object.hasOwn(header, "messagePrefix")) return normalizedData === data ? event : {',
        '\t\t...event,',
        '\t\tdata: normalizedData',
        '\t};',
        '\tif (!Array.isArray(header["messagePrefix"])) throw new SessionFormatError(`session ${JSON.stringify(sessionId)} contains malformed request/header messagePrefix at seq ${event.seq}`);',
        '\tconst { messagePrefix: _messagePrefix, ...currentHeader } = header;',
        '\treturn {',
        '\t\t...event,',
        '\t\tdata: {',
        '\t\t\t...normalizedData,',
        '\t\t\theader: currentHeader',
        '\t\t}',
        '\t};',
        '}',
        'function assertSupportedLegacyType(_event, _sessionId) {',
        '}',
      ].join('\n'),
    }
  );

  return rules;
}

function buildV1ToV2Rules() {
  const mIgn = `/* [${PATCH_VERSION_TAG}:v1Ignorable] */`;
  const mInt = `/* [${PATCH_VERSION_TAG}:legacyInterruptedTurn] */`;
  return [
    {
      id: 'v1:transformReleasedEventIgnorable',
      marker: mIgn,
      match: [
        'function transformReleasedEvent(state, event, context) {',
        '\tif (event.type === "assistant/chunk") assertChunkEnvelope(event);',
        '\tif (RELEASED_V0_EVENT_DISPOSITIONS[event.type] === void 0) throw refusal(`format v1 contains unknown event type ${JSON.stringify(event.type)} at seq ${event.seq}`);',
      ].join('\n'),
      replace: [
        'function transformReleasedEvent(state, event, context) {',
        `\t${mIgn}`,
        '\tif (event.type === "assistant/chunk") assertChunkEnvelope(event);',
        '\tif (event.type === "request/header-delta" || event.type === "mode/set") event = {',
        '\t\t...event,',
        '\t\tignorable: true',
        '\t};',
        '\tif (RELEASED_V0_EVENT_DISPOSITIONS[event.type] === void 0 && event["ignorable"] !== true) throw refusal(`format v1 contains unknown event type ${JSON.stringify(event.type)} at seq ${event.seq}`);',
      ].join('\n'),
    },
    {
      id: 'v1:legacyInterruptedTurn',
      marker: mInt,
      match:
        /function legacyInterruptedTurn\(state, event\) \{\n\tif \(event\.type !== "turn\/start" \|\| state\.openTurn === null \|\| state\.openStep !== null \|\| coordinate\((record(?:\$\d+)?)\(event\.data\)\["turn"\]\) !== state\.openTurn \+ 1 \|\| state\.previous\?\.type !== "agent\/inbox\/spliced"\) return void 0;\n\tconst splice = record(?:\$\d+)?\(state\.previous\.data\);\n\tif \(splice\["target"\] !== "next-turn" \|\| !Array\.isArray\(splice\["inserted"\]\) \|\| splice\["inserted"\]\.length === 0\) return;\n\treturn \{\n\t\ttype: "turn\/end",\n\t\tseq: event\.seq,\n\t\ttime: event\.time,\n\t\tdata: \{\n\t\t\tturn: state\.openTurn,\n\t\t\treason: \{ kind: "interrupted" \}\n\t\t\}\n\t\};\n\}/,
      replace: (_full, recFn) =>
        [
          'function legacyInterruptedTurn(state, event) {',
          `\t${mInt}`,
          `\tif (event.type !== "turn/start" || state.openTurn === null || state.openStep !== null || coordinate(${recFn}(event.data)["turn"]) !== state.openTurn + 1) return void 0;`,
          '\treturn {',
          '\t\ttype: "turn/end",',
          '\t\tseq: event.seq,',
          '\t\ttime: event.time,',
          '\t\tdata: {',
          '\t\t\tturn: state.openTurn,',
          '\t\t\treason: { kind: "interrupted" }',
          '\t\t}',
          '\t};',
          '}',
        ].join('\n'),
    },
  ];
}

function buildV2ToV3Rules() {
  const mEvt = `/* [${PATCH_VERSION_TAG}:v2AssertEventIgnorable] */`;
  const mSrc = `/* [${PATCH_VERSION_TAG}:v2AssertSource] */`;
  const mKind = `/* [${PATCH_VERSION_TAG}:v2AssertContentKind] */`;
  const mRemap = `/* [${PATCH_VERSION_TAG}:v2RemapData] */`;
  const mStage = `/* [${PATCH_VERSION_TAG}:ReleasedV2ToV3Stage] */`;

  return [
    {
      id: 'v2:assertEventIgnorable',
      marker: mEvt,
      match:
        '\tif (disposition === void 0 && !feedback) throw new SessionFormatUnsupportedMigrationError("format v2 to v3 cannot safely transform unclassified event " + event.type);',
      replace: [
        `\t${mEvt}`,
        '\tif (disposition === void 0 && !feedback) {',
        '\t\tif (event["ignorable"] !== true) throw new SessionFormatUnsupportedMigrationError("format v2 to v3 cannot safely transform unclassified event " + event.type);',
        '\t\tkeys(event, ["type", "seq", "time", "data"], ["ignorable", "sourceEventSeqs", "surfaceOp"], event.type);',
        '\t\tsessionFormatCount(event.seq, "event seq");',
        '\t\tsessionFormatSafeInteger(event.time, "event time");',
        '\t\tif (event["surfaceOp"] !== void 0 || event["sourceEventSeqs"] !== void 0) assertReleasedSurfaceMetadata(event, event.seq, event.type, "forbid-assistant");',
        '\t\treturn;',
        '\t}',
      ].join('\n'),
    },
    {
      id: 'v2:assertSource',
      marker: mSrc,
      match:
        '\tif (typeof source["kind"] !== "string" || !SOURCE_KINDS.has(source["kind"])) throw new SessionFormatUnsupportedMigrationError("cannot safely transform unclassified message source");',
      replace:
        `\t${mSrc}\n\tif (typeof source["kind"] !== "string" || source["kind"].length === 0) throw new SessionFormatUnsupportedMigrationError("cannot safely transform unclassified message source");`,
    },
    {
      id: 'v2:assertContentKind',
      marker: mKind,
      match: [
        'function assertContentKind(kind, label) {',
        '\tif (typeof kind !== "string" || !CONTENT_KINDS.has(kind)) throw new SessionFormatUnsupportedMigrationError(label + ": cannot safely transform unclassified message content kind " + JSON.stringify(kind));',
        '}',
      ].join('\n'),
      replace: [
        'function assertContentKind(kind, label) {',
        `\t${mKind}`,
        '\tif (typeof kind !== "string" || kind.length === 0) throw new SessionFormatUnsupportedMigrationError(label + ": cannot safely transform unclassified message content kind " + JSON.stringify(kind));',
        '}',
      ].join('\n'),
    },
    {
      id: 'v2:remapEventOpaqueData',
      marker: mRemap,
      match: /\tlet data = (record(?:\$\d+)?)\(event\.data, event\.type\);\n\tswitch \(event\.type\) \{\n\t\tcase "command\/done":/,
      replace: (_full, recFn) =>
        [
          `\t${mRemap}`,
          `\tlet data = event["ignorable"] === true && RELEASED_V2_EVENT_DISPOSITIONS[event.type] === void 0 && event.type !== "feedback/message-put" && event.type !== "feedback/message-delete" ? event.data : ${recFn}(event.data, event.type);`,
          '\tswitch (event.type) {',
          '\t\tcase "command/done":',
        ].join('\n'),
    },
    {
      id: 'v2:ReleasedV2ToV3Stage',
      marker: mStage,
      match:
        /var ReleasedV2ToV3Stage = class \{\n\tinput;[\s\S]*?if \((SURFACE_TYPES(?:\$\d+)?)\.has\(event\.type\) && this\.head === void 0\)[\s\S]*?const id = "v2-to-v3-system-" \+ ((?:\(0, node_crypto\.createHash\)|createHash)\("sha256"\))\.update\(identity\)\.digest\("hex"\);[\s\S]*?this\.head = seq;\n\t\tthis\.prompt = prompt;\n\t\}\n\};/,
      replace: (full, surfaceSet, hashCall) => {
        const recMatch = /\bconst data = (record(?:\$\d+)?)\(event\.data, event\.type\);/.exec(full);
        const recFn = recMatch ? recMatch[1] : 'record';
        return [
          'var ReleasedV2ToV3Stage = class {',
          `\t${mStage}`,
          '\tinput;',
          '\theaderInheritedEventCount;',
          '\tmapping = [];',
          '\toriginalIds = /* @__PURE__ */ new Set();',
          '\tgeneratedIds = /* @__PURE__ */ new Set();',
          '\ttargetSeq = 0;',
          '\tsourceCut;',
          '\ttargetCut;',
          '\tlastForeignDeliverySeq;',
          '\tstep;',
          '\thead;',
          '\tprompt = "";',
          '\tpendingPrompt;',
          '\tpreHeadBuffer = [];',
          '\topenTurn = null;',
          '\tnextTurn = 1;',
          '\tlastTime;',
          '\tconstructor(input) {',
          '\t\tthis.input = input;',
          '\t\tassertReleasedV2Header(input.sourceHeader);',
          '\t\tthis.sourceCut = input.sourceHeader.isSeeded ? void 0 : 0;',
          '\t\tthis.targetCut = input.sourceHeader.isSeeded ? void 0 : 0;',
          '\t\tif (!input.sourceHeader.isSeeded) this.headerInheritedEventCount = 0;',
          '\t\tthis.lastTime = input.sourceHeader.createdAt;',
          '\t}',
          '\treferencesBufferedSeq(event) {',
          '\t\tif (this.preHeadBuffer.length === 0) return false;',
          '\t\tconst isPending = (s) => typeof s === "number" && s >= 0 && s < this.mapping.length && this.mapping[s] === void 0;',
          '\t\tif (Array.isArray(event["sourceEventSeqs"]) && event["sourceEventSeqs"].some(isPending)) return true;',
          '\t\tconst sop = event["surfaceOp"];',
          '\t\tif (isSessionFormatJsonObject(sop) && (isPending(sop["start"]) || isPending(sop["end"]))) return true;',
          '\t\tif (!isSessionFormatJsonObject(event.data)) return false;',
          '\t\tconst d = event.data;',
          '\t\tif (event.type === "command/done" && d["sourceEventSeq"] !== void 0 && isPending(d["sourceEventSeq"])) return true;',
          '\t\tif ((event.type === "session/title" || event.type === "session/title-llm-request") && Array.isArray(d["messageSeqs"]) && d["messageSeqs"].some(isPending)) return true;',
          '\t\tif (event.type === "compaction/summary" || event.type === "compaction/prune") {',
          '\t\t\tif (Array.isArray(d["shadowedSeqs"]) && d["shadowedSeqs"].some(isPending)) return true;',
          '\t\t\tconst sr = d["shadowedRange"];',
          '\t\t\tif (isSessionFormatJsonObject(sr) && (isPending(sr["start"]) || isPending(sr["end"]))) return true;',
          '\t\t}',
          '\t\tif (event.type === "image/offload" && Array.isArray(d["targets"]) && d["targets"].some((t) => isSessionFormatJsonObject(t) && isPending(t["seq"]))) return true;',
          '\t\tif (event.type === "session/end-seed" && d["inherited"] === true) return true;',
          '\t\treturn false;',
          '\t}',
          '\tflushPreHeadBuffer(context) {',
          '\t\tif (this.preHeadBuffer.length === 0) return;',
          '\t\tconst pending = this.preHeadBuffer.splice(0);',
          '\t\tfor (const buffered of pending) {',
          '\t\t\tif (buffered.type === "session/end-seed" && isSessionFormatJsonObject(buffered.data) && buffered.data["inherited"] === true) {',
          '\t\t\t\tthis.targetCut = this.targetSeq;',
          '\t\t\t}',
          '\t\t\tconst seq = this.targetSeq++;',
          '\t\t\tconst target = remapEvent(buffered, seq, this.mapping);',
          '\t\t\tthis.mapping[buffered.seq] = seq;',
          '\t\t\tcontext.emitEvent(canonicalizeTransformedEvent(renamePtcEvent(target)));',
          '\t\t}',
          '\t}',
          '\ttransformEvent(event, context) {',
          '\t\tif (event.seq !== this.mapping.length) throw new SessionFormatError("format v2 source events must be dense");',
          '\t\tif (event.type === "request/header-delta" || event.type === "mode/set") event = {',
          '\t\t\t...event,',
          '\t\t\tignorable: true',
          '\t\t};',
          '\t\tassertEvent(event, 2);',
          '\t\tthis.lastTime = event.time;',
          '\t\tconst isOpaqueIgnorable = event["ignorable"] === true && RELEASED_V2_EVENT_DISPOSITIONS[event.type] === void 0 && event.type !== "feedback/message-put" && event.type !== "feedback/message-delete";',
          '\t\tif (!isOpaqueIgnorable) this.observeMessageIds(event);',
          '\t\tlet source = event;',
          `\t\tconst data = isOpaqueIgnorable ? (isSessionFormatJsonObject(event.data) ? event.data : {}) : ${recFn}(event.data, event.type);`,
          '\t\tif (event.type === "turn/start") {',
          '\t\t\tthis.openTurn = data["turn"];',
          '\t\t\tif (typeof data["turn"] === "number" && data["turn"] >= this.nextTurn) this.nextTurn = data["turn"] + 1;',
          '\t\t} else if (event.type === "turn/end") {',
          '\t\t\tthis.openTurn = null;',
          '\t\t}',
          '\t\tif (event.type === "request/header") {',
          `\t\t\tconst { system, ...header } = ${recFn}(data["header"], "request header");`,
          '\t\t\tconst prompt = typeof system === "string" ? system : "";',
          '\t\t\tif (this.step === void 0) {',
          '\t\t\t\tif (prompt !== this.prompt) this.pendingPrompt = { prompt, anchor: event };',
          '\t\t\t\telse this.pendingPrompt = void 0;',
          '\t\t\t} else if (prompt !== this.prompt) {',
          '\t\t\t\tthis.emitSystem(prompt, event, context);',
          '\t\t\t}',
          '\t\t\tsource = {',
          '\t\t\t\t...event,',
          '\t\t\t\tdata: {',
          '\t\t\t\t\t...data,',
          '\t\t\t\t\theader',
          '\t\t\t\t}',
          '\t\t\t};',
          '\t\t}',
          '\t\tif (event.type === "session/end-seed" && data["inherited"] === true) {',
          '\t\t\tif (!this.input.sourceHeader.isSeeded) throw new SessionFormatError("format v2 unseeded Session contains an inherited end-seed marker");',
          '\t\t\tthis.sourceCut = event.seq;',
          '\t\t\tif (this.head !== void 0 || this.preHeadBuffer.length === 0) this.targetCut = this.targetSeq;',
          '\t\t}',
          '\t\tif (event.type === "session-log-deepseek/delivery-accepted") {',
          '\t\t\tif (data["sessionFormatVersion"] === 3) throw new SessionFormatError("format v2 delivery marker claims target format v3");',
          '\t\t\tif (data["sessionFormatVersion"] === 2 && data["sessionId"] !== this.input.sourceHeader.id) this.lastForeignDeliverySeq = event.seq;',
          '\t\t}',
          `\t\tif (this.head === void 0 && (${surfaceSet}.has(event.type) || this.referencesBufferedSeq(source))) {`,
          '\t\t\tthis.preHeadBuffer.push(source);',
          '\t\t\tthis.mapping.push(void 0);',
          '\t\t\treturn;',
          '\t\t}',
          '\t\tconst target = remapEvent(source, this.targetSeq, this.mapping);',
          '\t\tthis.mapping.push(this.targetSeq++);',
          '\t\tcontext.emitEvent(canonicalizeTransformedEvent(renamePtcEvent(target)));',
          '\t\tif (event.type === "step/start") {',
          '\t\t\tthis.step = {',
          '\t\t\t\tturn: data["turn"],',
          '\t\t\t\tstep: data["step"]',
          '\t\t\t};',
          '\t\t\tif (this.pendingPrompt !== void 0) {',
          '\t\t\t\tconst pending = this.pendingPrompt;',
          '\t\t\t\tthis.pendingPrompt = void 0;',
          '\t\t\t\tthis.emitSystem(pending.prompt, pending.anchor, context);',
          '\t\t\t} else if (this.head === void 0) {',
          '\t\t\t\tthis.emitSystem("", event, context);',
          '\t\t\t}',
          '\t\t\tif (this.preHeadBuffer.length > 0) this.flushPreHeadBuffer(context);',
          '\t\t} else if (event.type === "step/end" || event.type === "turn/end") this.step = void 0;',
          '\t}',
          '\ttransformRun(run, context) {',
          '\t\tfor (const event of run.expand()) this.transformEvent(event, context);',
          '\t}',
          '\tfinish(context) {',
          '\t\tif (this.head === void 0 && (this.preHeadBuffer.length > 0 || this.pendingPrompt !== void 0)) {',
          '\t\t\tconst anchorTime = this.pendingPrompt?.anchor.time ?? this.preHeadBuffer[0]?.time ?? this.lastTime;',
          '\t\t\tconst endTime = Math.max(anchorTime, this.lastTime);',
          '\t\t\tconst needTurnWrapper = this.openTurn === null;',
          '\t\t\tconst synTurn = needTurnWrapper ? this.nextTurn : this.openTurn;',
          '\t\t\tif (needTurnWrapper) {',
          '\t\t\t\tcontext.emitEvent(canonicalizeTransformedEvent({',
          '\t\t\t\t\ttype: "turn/start",',
          '\t\t\t\t\tseq: this.targetSeq++,',
          '\t\t\t\t\ttime: anchorTime,',
          '\t\t\t\t\tdata: { turn: synTurn }',
          '\t\t\t\t}));',
          '\t\t\t}',
          '\t\t\tconst stepStartSeq = this.targetSeq++;',
          '\t\t\tcontext.emitEvent(canonicalizeTransformedEvent({',
          '\t\t\t\ttype: "step/start",',
          '\t\t\t\tseq: stepStartSeq,',
          '\t\t\t\ttime: anchorTime,',
          '\t\t\t\tdata: { turn: synTurn, step: 1 }',
          '\t\t\t}));',
          '\t\t\tthis.step = { turn: synTurn, step: 1 };',
          '\t\t\tif (this.pendingPrompt !== void 0) {',
          '\t\t\t\tconst pending = this.pendingPrompt;',
          '\t\t\t\tthis.pendingPrompt = void 0;',
          '\t\t\t\tthis.emitSystem(pending.prompt, pending.anchor, context);',
          '\t\t\t} else {',
          '\t\t\t\tthis.emitSystem("", { seq: this.mapping.length, type: "step/start", time: anchorTime }, context);',
          '\t\t\t}',
          '\t\t\tif (this.preHeadBuffer.length > 0) this.flushPreHeadBuffer(context);',
          '\t\t\tcontext.emitEvent(canonicalizeTransformedEvent({',
          '\t\t\t\ttype: "step/end",',
          '\t\t\t\tseq: this.targetSeq++,',
          '\t\t\t\ttime: endTime,',
          '\t\t\t\tdata: { turn: synTurn, step: 1 }',
          '\t\t\t}));',
          '\t\t\tthis.step = void 0;',
          '\t\t\tif (needTurnWrapper) {',
          '\t\t\t\tcontext.emitEvent(canonicalizeTransformedEvent({',
          '\t\t\t\t\ttype: "turn/end",',
          '\t\t\t\t\tseq: this.targetSeq++,',
          '\t\t\t\t\ttime: endTime,',
          '\t\t\t\t\tdata: { turn: synTurn, reason: { kind: "interrupted" } }',
          '\t\t\t\t}));',
          '\t\t\t}',
          '\t\t}',
          '\t\tconst cut = sessionFormatCount(this.sourceCut, "format v2 inherited end-seed marker");',
          '\t\tif (this.input.sourceInheritedEventCount !== void 0 && this.input.sourceInheritedEventCount !== cut) throw new SessionFormatError("format v2 inherited end-seed marker disagrees with its source cut");',
          '\t\tif (this.lastForeignDeliverySeq !== void 0 && (this.input.sourceHeader.parentSession === void 0 || this.lastForeignDeliverySeq >= cut)) throw new SessionFormatError("current-generation delivery marker names the wrong Session");',
          '\t\treturn sessionFormatCount(this.targetCut, "format v3 inherited event count");',
          '\t}',
          '\tobserveMessageIds(event) {',
          `\t\tconst data = ${recFn}(event.data, event.type);`,
          `\t\tconst messages = event.type === "user/message" ? [data] : event.type === "assistant/message" || event.type === "tool/result" ? [${recFn}(data["message"], "message")] : event.type === "agent/inbox/spliced" ? data["inserted"] : event.type === "session/title-llm-request" ? data["messages"] : [];`,
          '\t\tfor (const message of messages) {',
          '\t\t\tconst id = message["id"];',
          '\t\t\tif (this.generatedIds.has(id)) throw new SessionFormatUnsupportedMigrationError("source message id collides with a generated system message id");',
          '\t\t\tthis.originalIds.add(id);',
          '\t\t}',
          '\t}',
          '\temitSystem(prompt, anchor, context) {',
          '\t\tif (this.step === void 0) throw new SessionFormatUnsupportedMigrationError("format v2 changed request prompt outside an open step cannot retain source chronology");',
          '\t\tconst identity = JSON.stringify([',
          '\t\t\t"session-format-v2-to-v3",',
          '\t\t\tthis.input.sourceHeader.id,',
          '\t\t\tanchor.seq,',
          '\t\t\tanchor.type',
          '\t\t]);',
          `\t\tconst id = "v2-to-v3-system-" + ${hashCall}.update(identity).digest("hex");`,
          '\t\tif (this.originalIds.has(id) || this.generatedIds.has(id)) throw new SessionFormatUnsupportedMigrationError("generated system message id collides with an existing message id");',
          '\t\tthis.generatedIds.add(id);',
          '\t\tconst seq = this.targetSeq++;',
          '\t\tcontext.emitEvent(canonicalizeTransformedEvent({',
          '\t\t\ttype: "system/message",',
          '\t\t\tseq,',
          '\t\t\ttime: anchor.time,',
          '\t\t\tdata: {',
          '\t\t\t\t...this.step,',
          '\t\t\t\tmessage: {',
          '\t\t\t\t\tid,',
          '\t\t\t\t\trole: "system",',
          '\t\t\t\t\tsource: {',
          '\t\t\t\t\t\tkind: "plugin",',
          '\t\t\t\t\t\tplugin: "@deepseek-ai/dsh-system-prompt"',
          '\t\t\t\t\t},',
          '\t\t\t\t\tcontent: prompt === "" ? [] : [{',
          '\t\t\t\t\t\ttype: "text",',
          '\t\t\t\t\t\ttext: prompt',
          '\t\t\t\t\t}]',
          '\t\t\t\t}',
          '\t\t\t},',
          '\t\t\t...this.head === void 0 ? { surfaceOp: "append" } : {',
          '\t\t\t\tsurfaceOp: {',
          '\t\t\t\t\top: "replace",',
          '\t\t\t\t\tstart: this.head,',
          '\t\t\t\t\tend: this.head',
          '\t\t\t\t},',
          '\t\t\t\tsourceEventSeqs: [this.head]',
          '\t\t\t}',
          '\t\t}));',
          '\t\tthis.head = seq;',
          '\t\tthis.prompt = prompt;',
          '\t}',
          '};',
        ].join('\n');
      },
    },
  ];
}

function buildV3ToV4Rules() {
  const mBlock = `/* [${PATCH_VERSION_TAG}:migrateBlock] */`;
  const mChunk = `/* [${PATCH_VERSION_TAG}:migrateChunk] */`;
  const mOpaque = `/* [${PATCH_VERSION_TAG}:namespaceV3OpaqueEvent] */`;
  return [
    {
      id: 'v3:migrateBlock',
      marker: mBlock,
      match: [
        'function migrateBlock(value, subject) {',
        '\tif (!isSessionFormatJsonObject(value) || typeof value["type"] !== "string") throw new SessionFormatError(`${subject} requires content blocks with string type tags`);',
        '\tconst type = value["type"];',
        '\tif (V3_BLOCK_TYPES.has(type)) return value;',
        '\treturn {',
        '\t\t...value,',
        '\t\ttype: `plugin:${type}`',
        '\t};',
        '}',
      ].join('\n'),
      replace: [
        'function migrateBlock(value, subject) {',
        `\t${mBlock}`,
        '\tif (!isSessionFormatJsonObject(value) || typeof value["type"] !== "string" || value["type"].length === 0) throw new SessionFormatError(`${subject} requires content blocks with string type tags`);',
        '\tconst type = value["type"];',
        '\tif (V3_BLOCK_TYPES.has(type) || type.startsWith("plugin:")) return value;',
        '\treturn {',
        '\t\t...value,',
        '\t\ttype: `plugin:${type}`',
        '\t};',
        '}',
      ].join('\n'),
    },
    {
      id: 'v3:migrateChunk',
      marker: mChunk,
      match: [
        '\tif (value["type"] !== "block-start") return value;',
        '\tconst original = value["blockType"];',
        '\tif (typeof original !== "string") throw new SessionFormatError(`${subject} blockType must be a string`);',
        '\tconst blockType = V3_BLOCK_TYPES.has(original) ? original : `plugin:${original}`;',
      ].join('\n'),
      replace: [
        `\t${mChunk}`,
        '\tif (value["type"] !== "block-start") return value;',
        '\tconst original = value["blockType"];',
        '\tif (typeof original !== "string" || original.length === 0) throw new SessionFormatError(`${subject} blockType must be a string`);',
        '\tconst blockType = V3_BLOCK_TYPES.has(original) || original.startsWith("plugin:") ? original : `plugin:${original}`;',
      ].join('\n'),
    },
    {
      id: 'v3:namespaceV3OpaqueEvent',
      marker: mOpaque,
      match: [
        'function namespaceV3OpaqueEvent(event) {',
        '\treturn event["ignorable"] === true && !RELEASED_V3_EVENT_TYPES.has(event.type) ? {',
        '\t\t...event,',
        '\t\ttype: `plugin:${event.type}`,',
        '\t\tignorable: true',
        '\t} : event;',
        '}',
      ].join('\n'),
      replace: [
        'function namespaceV3OpaqueEvent(event) {',
        `\t${mOpaque}`,
        '\tconst retiredIgnorable = event.type === "request/header-delta" || event.type === "mode/set";',
        '\treturn (event["ignorable"] === true || retiredIgnorable) && !RELEASED_V3_EVENT_TYPES.has(event.type) ? {',
        '\t\t...event,',
        '\t\ttype: !event.type.startsWith("plugin:") ? `plugin:${event.type}` : event.type,',
        '\t\tignorable: true',
        '\t} : event;',
        '}',
      ].join('\n'),
    },
  ];
}

export function patchV0ToV1Code(code, { isWorker = false } = {}) {
  return runRuleChain(code, buildV0ToV1Rules({ isWorker }));
}

export function patchV1ToV2Code(code) {
  return runRuleChain(code, buildV1ToV2Rules());
}

export function patchV2ToV3Code(code) {
  return runRuleChain(code, buildV2ToV3Rules());
}

export function patchV3ToV4Code(code) {
  return runRuleChain(code, buildV3ToV4Rules());
}

export function patchWorkerCjsCode(code) {
  return runRuleChain(code, [
    ...buildV0ToV1Rules({ isWorker: true }),
    ...buildV1ToV2Rules(),
    ...buildV2ToV3Rules(),
  ]);
}

export function patchClientConnectionNavCode(code) {
  const marker = '/* [agy-v0mig:top-level-get-navigate] */';
  const strictMarker = '/* [agy-v0mig:top-level-get-navigate-v2] */';
  const strictBlock = [
    `\t${marker} ${strictMarker}`,
    '\tlet isSafeTopLevelDocNav = false;',
    '\tif (request.method === "GET" && typeof request.url === "string" && header(request.headers, "sec-fetch-mode") === "navigate" && header(request.headers, "sec-fetch-dest") === "document") {',
    '\t\ttry {',
    '\t\t\tconst navPath = new URL(request.url, "http://dsh.local").pathname;',
    '\t\t\tisSafeTopLevelDocNav = navPath !== "/api" && !navPath.startsWith("/api/");',
    '\t\t} catch {',
    '\t\t\tisSafeTopLevelDocNav = false;',
    '\t\t}',
    '\t}',
    '\tif (header(request.headers, "sec-fetch-site") === "cross-site" && !isSafeTopLevelDocNav) return false;',
  ].join('\n');
  return runRuleChain(code, [
    {
      id: 'conn:allowTopLevelGetNavigate',
      marker: strictMarker,
      match: code.includes(marker)
        ? [
            `\t${marker}`,
            '\tconst isSafeTopLevelDocNav =',
            '\t\t(request.method === "GET" || request.method === "HEAD") &&',
            '\t\theader(request.headers, "sec-fetch-mode") === "navigate" &&',
            '\t\theader(request.headers, "sec-fetch-dest") === "document" &&',
            '\t\t!(typeof request.url === "string" && new URL(request.url, "http://dsh.local").pathname.startsWith("/api"));',
            '\tif (header(request.headers, "sec-fetch-site") === "cross-site" && !isSafeTopLevelDocNav) return false;',
          ].join('\n')
        : '\tif (header(request.headers, "sec-fetch-site") === "cross-site") return false;',
      replace: strictBlock,
    },
  ]);
}

export function patchHostAuthTokenSameSiteCode(code) {
  const marker = '/* [agy-v0mig:samesite-lax] */';
  return runRuleChain(code, [
    {
      id: 'auth:sameSiteLax',
      marker,
      match:
        '\tconst attributes = `${name}=${value}; Max-Age=${String(maxAgeSeconds)}; Path=/; Expires=${new Date(expiresAt).toUTCString()}; HttpOnly; SameSite=Strict`;',
      replace: [
        `\t${marker}`,
        '\tconst attributes = `${name}=${value}; Max-Age=${String(maxAgeSeconds)}; Path=/; Expires=${new Date(expiresAt).toUTCString()}; HttpOnly; SameSite=Lax`;',
      ].join('\n'),
    },
  ]);
}

/**
 * Collect `@deepseek-ai` root directories under `~/.dsh/runtime/node_modules/.pnpm`,
 * `~/.dsh/runtime/node_modules`, `~/.dsh/node_modules`, and `~/.dsh/profiles/*\/node_modules`.
 * Strictly never touches `~/.dsh/sessions` or `~/.dsh/.credentials.yaml`.
 */
function findDeepseekAiPackageBases(dshHome) {
  const bases = [];
  const seen = new Set();
  const addBase = (candidate) => {
    if (!candidate) return;
    try {
      if (!fs.existsSync(candidate) || !fs.statSync(candidate).isDirectory()) return;
      const key = process.platform === 'win32' ? path.resolve(candidate).toLowerCase() : path.resolve(candidate);
      if (seen.has(key)) return;
      seen.add(key);
      bases.push(path.resolve(candidate));
    } catch {
      // ignore unreadable dirs
    }
  };

  const nmRoots = [
    path.join(dshHome, 'runtime', 'node_modules'),
    path.join(dshHome, 'node_modules'),
  ];

  const profilesDir = path.join(dshHome, 'profiles');
  try {
    if (fs.existsSync(profilesDir) && fs.statSync(profilesDir).isDirectory()) {
      for (const ent of fs.readdirSync(profilesDir, { withFileTypes: true })) {
        if (ent.isDirectory() && !ent.name.startsWith('.')) {
          nmRoots.push(path.join(profilesDir, ent.name, 'node_modules'));
        }
      }
    }
  } catch {
    // ignore
  }

  for (const nm of nmRoots) {
    addBase(path.join(nm, '@deepseek-ai'));
    const pnpmDir = path.join(nm, '.pnpm');
    addBase(path.join(pnpmDir, 'node_modules', '@deepseek-ai'));
    try {
      if (fs.existsSync(pnpmDir) && fs.statSync(pnpmDir).isDirectory()) {
        for (const ent of fs.readdirSync(pnpmDir, { withFileTypes: true })) {
          if (!ent.isDirectory()) continue;
          if (
            ent.name.startsWith('@deepseek-ai+dsh-session-') ||
            ent.name.startsWith('@deepseek-ai+dsh-client-con') ||
            ent.name.startsWith('@deepseek-ai+dsh-host-authe')
          ) {
            addBase(path.join(pnpmDir, ent.name, 'node_modules', '@deepseek-ai'));
          }
        }
      }
    } catch {
      // ignore
    }
  }

  return bases;
}

function isProtectedDshPath(targetPath, dshHome) {
  const norm = (p) => {
    const r = path.resolve(p);
    return process.platform === 'win32' ? r.toLowerCase() : r;
  };
  const candidate = norm(targetPath);
  const sessionsRoot = norm(path.join(dshHome, 'sessions'));
  const credsFile = norm(path.join(dshHome, '.credentials.yaml'));
  if (candidate === credsFile || candidate.startsWith(`${credsFile}.`)) return true;
  if (candidate === sessionsRoot || candidate.startsWith(`${sessionsRoot}${path.sep}`)) return true;
  return false;
}

export function locateDshMigrationTargetFiles({ dshHome = process.env.DSH_HOME || path.join(os.homedir(), '.dsh') } = {}) {
  const bases = findDeepseekAiPackageBases(dshHome);
  const resolvedTargets = [];
  const seenReal = new Set();

  for (const spec of TARGET_SPECS) {
    for (const base of bases) {
      const candidate = path.join(base, spec.pkgName, spec.relFile);
      try {
        if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) continue;
        const realFile = fs.realpathSync(candidate);
        if (isProtectedDshPath(realFile, dshHome)) continue;
        const dedupKey = `${spec.key}::${process.platform === 'win32' ? realFile.toLowerCase() : realFile}`;
        if (seenReal.has(dedupKey)) continue;
        seenReal.add(dedupKey);
        resolvedTargets.push({
          ...spec,
          filePath: realFile,
          aiBase: base,
        });
      } catch {
        // ignore broken link
      }
    }
  }

  return { dshHome, aiBases: bases, targets: resolvedTargets };
}

function validateAndWriteAtomically(filePath, origCode, nextCode, moduleKind) {
  if (moduleKind === 'cjs') {
    // 1. In-memory V8 compilation check for CommonJS worker bundle
    new vm.Script(nextCode, { filename: filePath });
  }

  const ext = moduleKind === 'cjs' ? '.tmp.cjs' : '.tmp.mjs';
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}${ext}`;
  fs.writeFileSync(tmpPath, nextCode, 'utf8');

  try {
    // 2. Full `node --check` validation (verifies ESM/CJS syntax before touching target file)
    execFileSync(process.execPath, ['--check', tmpPath], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 15000,
    });

    // 3. Create `.agy-v0mig.bak` backup once before modifying (atomic rename breaks pnpm store hardlinks safely)
    const bakPath = `${filePath}${BACKUP_SUFFIX}`;
    if (!fs.existsSync(bakPath)) {
      const bakTmp = `${bakPath}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(bakTmp, origCode, 'utf8');
      try {
        fs.renameSync(bakTmp, bakPath);
      } catch (err) {
        try { fs.unlinkSync(bakTmp); } catch {}
        throw err;
      }
    }

    // 4. Atomic publish over target file (unlinks hardlink to global pnpm store cleanly)
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
    throw err;
  }
}

/**
 * Locate and patch all 5 `@deepseek-ai/dsh-session-*` ESM/CJS targets idempotently.
 */
export function applyDshV0ToV4MigrationPatches({
  dshHome = process.env.DSH_HOME || path.join(os.homedir(), '.dsh'),
} = {}) {
  const located = locateDshMigrationTargetFiles({ dshHome });
  const results = [];
  let patchedCount = 0;
  let alreadyPatchedCount = 0;
  const errors = [];

  for (const target of located.targets) {
    try {
      const origCode = fs.readFileSync(target.filePath, 'utf8');
      const transformed = target.patchFn(origCode);
      if (!transformed.changed) {
        alreadyPatchedCount += 1;
        results.push({
          key: target.key,
          filePath: target.filePath,
          status: 'already_patched',
          backupPath: `${target.filePath}${BACKUP_SUFFIX}`,
          rules: transformed.ruleStatuses,
        });
        continue;
      }

      validateAndWriteAtomically(target.filePath, origCode, transformed.code, target.moduleKind);
      patchedCount += 1;
      results.push({
        key: target.key,
        filePath: target.filePath,
        status: 'patched',
        backupPath: `${target.filePath}${BACKUP_SUFFIX}`,
        rules: transformed.ruleStatuses,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      errors.push({ key: target.key, filePath: target.filePath, error: message });
      results.push({
        key: target.key,
        filePath: target.filePath,
        status: 'error',
        error: message,
      });
    }
  }

  const coveredKeys = new Set(
    results.filter((r) => r.status === 'patched' || r.status === 'already_patched').map((r) => r.key)
  );
  const missingKeys = TARGET_SPECS.map((s) => s.key).filter((k) => !coveredKeys.has(k));

  return {
    ok: errors.length === 0 && missingKeys.length === 0,
    patchVersion: PATCH_VERSION_TAG,
    dshHome,
    targetsFound: located.targets.length,
    coveredCategoryCount: coveredKeys.size,
    missingKeys,
    patchedCount,
    alreadyPatchedCount,
    errors,
    results,
  };
}

/**
 * Pure in-memory unit self-test (NEVER reads `~/.dsh/sessions` or `.credentials.yaml`).
 * Feeds synthetic `v0` session logs directly through `@deepseek-ai/dsh-session-format-catalog`'s
 * `v0 -> v4` pipeline + `@deepseek-ai/dsh-session`'s `checkSessionLog`!
 */
export async function runDshV0MigrationSelfTest({
  dshHome = process.env.DSH_HOME || path.join(os.homedir(), '.dsh'),
} = {}) {
  const firstPass = applyDshV0ToV4MigrationPatches({ dshHome });
  assert.equal(firstPass.errors.length, 0, `Patch errors: ${JSON.stringify(firstPass.errors)}`);
  assert.equal(firstPass.missingKeys.length, 0, `Missing target categories: ${JSON.stringify(firstPass.missingKeys)}`);

  // Verify idempotency on immediate second pass
  const secondPass = applyDshV0ToV4MigrationPatches({ dshHome });
  assert.equal(secondPass.errors.length, 0, `Second-pass errors: ${JSON.stringify(secondPass.errors)}`);
  assert.equal(secondPass.patchedCount, 0, 'Expected 0 rewrites on idempotent second pass');
  assert.equal(secondPass.alreadyPatchedCount, firstPass.targetsFound, 'All targets must report already_patched');

  // Verify dsh-infinite-gen-n patch #39 marker remains intact in v0-to-v1
  for (const r of secondPass.results.filter((x) => x.key === 'v0-to-v1')) {
    const src = fs.readFileSync(r.filePath, 'utf8');
    assert.ok(
      src.includes('// [infinite-gen-n] mnemon summary off-notice'),
      `Missing infinite-gen-n patch #39 comment in ${r.filePath}`
    );
  }

  // Dynamically load `@deepseek-ai/dsh-session-format-catalog` & `@deepseek-ai/dsh-session` from runtime
  const pnpmAiRoot = path.join(dshHome, 'runtime', 'node_modules', '.pnpm', 'node_modules', '@deepseek-ai');
  const catalogEntry = path.join(pnpmAiRoot, 'dsh-session-format-catalog', 'lib', 'index.js');
  const sessionEntry = path.join(pnpmAiRoot, 'dsh-session', 'lib', 'index.js');
  assert.ok(fs.existsSync(catalogEntry), `Missing catalog entry: ${catalogEntry}`);
  assert.ok(fs.existsSync(sessionEntry), `Missing session entry: ${sessionEntry}`);

  const { createSessionFormatCatalogWithChildren } = await import(pathToFileURL(catalogEntry).href);
  const { checkSessionLog, SessionLogOffset } = await import(pathToFileURL(sessionEntry).href);

  const catalog = createSessionFormatCatalogWithChildren([]);

  const migrateSyntheticV0 = (header, rows) => {
    const restore = catalog.createRestore(header, {
      recovery: 'strict',
      validation: 'current',
    });
    for (const row of rows) {
      restore.decodeRow(row);
    }
    const artifact = restore.finish();
    const checked = checkSessionLog(
      artifact.header.id,
      artifact.header,
      artifact.events,
      SessionLogOffset(artifact.inheritedEventCount),
      'detached'
    );
    const encodedHeader = catalog.encodeCurrentHeader(artifact.header, artifact.inheritedEventCount);
    const encodedEvents = artifact.events.map((ev) => catalog.encodeCurrentEvent(ev));
    assert.equal(encodedHeader.version, 4);
    assert.equal(encodedEvents.length, checked.events.length);
    return artifact;
  };

  const cases = [];

  // Synthetic V0 Case 1: unclassified direct source kinds (`plugin:dsh-infinite-gen-n`, `model-selection`)
  {
    const t0 = 1710000000000;
    const artifact = migrateSyntheticV0(
      { type: 'session', version: 0, id: 'synth-v0-1', createdAt: t0, delegationDepth: 0 },
      [
        { type: 'turn/start', seq: 0, time: t0 + 1, data: { turn: 1 } },
        { type: 'step/start', seq: 1, time: t0 + 2, data: { turn: 1, step: 1 } },
        {
          type: 'user/message',
          seq: 2,
          time: t0 + 3,
          surfaceOp: 'append',
          data: {
            id: 'msg-genn-1',
            role: 'user',
            source: { kind: 'plugin:dsh-infinite-gen-n', form: 'notice', summary: 'x' },
            content: [{ type: 'text', text: 'gen-n notice' }],
          },
        },
        {
          type: 'user/message',
          seq: 3,
          time: t0 + 4,
          surfaceOp: 'append',
          data: {
            id: 'msg-msel-1',
            role: 'user',
            source: { kind: 'model-selection', provider: 'deepseek', model: 'deepseek-chat' },
            content: [{ type: 'text', text: 'model selection notice' }],
          },
        },
        { type: 'step/end', seq: 4, time: t0 + 5, data: { turn: 1, step: 1 } },
        { type: 'turn/end', seq: 5, time: t0 + 6, data: { turn: 1, reason: { kind: 'completed' } } },
      ]
    );
    const gennMsg = artifact.events.find((e) => e.type === 'user/message' && e.data.id === 'msg-genn-1');
    assert.deepEqual(gennMsg.data.source, { kind: 'plugin:dsh-infinite-gen-n', form: 'notice', summary: 'x' });
    const mselMsg = artifact.events.find((e) => e.type === 'user/message' && e.data.id === 'msg-msel-1');
    assert.equal(mselMsg.data.source.kind, 'model-selection');
    cases.push({ name: 'case1_unclassified_message_sources', ok: true, v4Events: artifact.events.length });
  }

  // Synthetic V0 Case 2: `kind: "plugin"` with custom `form: "preheat-task"`, `extra: 1`,
  // off-notice `summary`, `sections`, and custom content block kinds without double `plugin:plugin:`
  {
    const t0 = 1710000010000;
    const artifact = migrateSyntheticV0(
      { type: 'session', version: 0, id: 'synth-v0-2', createdAt: t0, delegationDepth: 0 },
      [
        { type: 'turn/start', seq: 0, time: t0 + 1, data: { turn: 1 } },
        { type: 'step/start', seq: 1, time: t0 + 2, data: { turn: 1, step: 1 } },
        {
          type: 'user/message',
          seq: 2,
          time: t0 + 3,
          surfaceOp: 'append',
          data: {
            id: 'msg-plug-custom',
            role: 'user',
            source: {
              kind: 'plugin',
              plugin: 'foo',
              form: 'preheat-task',
              extra: 1,
              summary: 'off-notice-summary',
              sections: [{ name: 's1', text: 'sec-text' }],
            },
            content: [
              { type: 'text', text: 'hello' },
              { type: 'custom-card', cardId: 'c1' },
              { type: 'plugin:already-prefixed', flag: true },
            ],
          },
        },
        { type: 'step/end', seq: 3, time: t0 + 4, data: { turn: 1, step: 1 } },
        { type: 'turn/end', seq: 4, time: t0 + 5, data: { turn: 1, reason: { kind: 'completed' } } },
      ]
    );
    const plugMsg = artifact.events.find((e) => e.type === 'user/message' && e.data.id === 'msg-plug-custom');
    assert.deepEqual(plugMsg.data.source, {
      kind: 'plugin:foo',
      form: 'preheat-task',
      extra: 1,
      summary: 'off-notice-summary',
      sections: [{ name: 's1', text: 'sec-text' }],
    });
    assert.deepEqual(
      plugMsg.data.content.map((b) => b.type),
      ['text', 'plugin:custom-card', 'plugin:already-prefixed']
    );
    cases.push({ name: 'case2_plugin_custom_form_extra_and_blocks', ok: true, v4Events: artifact.events.length });
  }

  // Synthetic V0 Case 3: `user/message` before `step/start` + pre-step `request/header.system` +
  // `reason: "fallback"` + retired `mode/set` & `request/header-delta` + `ignorable: true` `plugin:evt`
  // + `session/title` seq remapping
  {
    const t0 = 1710000020000;
    const artifact = migrateSyntheticV0(
      { type: 'session', version: 0, id: 'synth-v0-3', createdAt: t0, delegationDepth: 0 },
      [
        {
          type: 'user/message',
          seq: 0,
          time: t0 + 1,
          surfaceOp: 'append',
          data: {
            id: 'u-before-step',
            role: 'user',
            source: { kind: 'user' },
            content: [{ type: 'text', text: 'User prompt before first step/start' }],
          },
        },
        { type: 'mode/set', seq: 1, time: t0 + 2, data: { mode: 'code' } },
        { type: 'turn/start', seq: 2, time: t0 + 3, data: { turn: 1 } },
        {
          type: 'request/header',
          seq: 3,
          time: t0 + 4,
          data: {
            reason: 'fallback',
            header: {
              system: 'Pre-step system instructions',
              config: { provider: 'deepseek', model: 'deepseek-chat' },
            },
          },
        },
        { type: 'request/header-delta', seq: 4, time: t0 + 5, data: { delta: {} } },
        { type: 'plugin:telemetry-ping', seq: 5, time: t0 + 6, ignorable: true, data: { latencyMs: 12 } },
        { type: 'step/start', seq: 6, time: t0 + 7, data: { turn: 1, step: 1 } },
        {
          type: 'assistant/message',
          seq: 7,
          time: t0 + 8,
          surfaceOp: 'append',
          data: {
            turn: 1,
            step: 1,
            message: {
              id: 'a-1',
              role: 'assistant',
              source: { kind: 'model', provider: 'deepseek', model: 'deepseek-chat' },
              content: [{ type: 'text', text: 'Assistant reply' }],
            },
          },
        },
        { type: 'step/end', seq: 8, time: t0 + 9, data: { turn: 1, step: 1 } },
        { type: 'turn/end', seq: 9, time: t0 + 10, data: { turn: 1, reason: { kind: 'completed' } } },
        {
          type: 'session/title',
          seq: 10,
          time: t0 + 11,
          data: {
            title: 'Pre-step user prompt',
            source: { kind: 'fallback' },
            messageSeqs: [0],
          },
        },
      ]
    );
    const sysHead = artifact.events.find((e) => e.type === 'system/message');
    const userEv = artifact.events.find((e) => e.type === 'user/message' && e.data.id === 'u-before-step');
    const reqHdr = artifact.events.find((e) => e.type === 'request/header');
    const titleEv = artifact.events.find((e) => e.type === 'session/title');
    const customIgn = artifact.events.find((e) => e.type === 'plugin:telemetry-ping');
    assert.ok(sysHead && userEv && sysHead.seq < userEv.seq, 'system/message head must precede flushed user/message');
    assert.equal(sysHead.data.message.content[0]?.text, 'Pre-step system instructions');
    assert.equal(reqHdr.data.reason, 'change');
    assert.deepEqual(titleEv.data.messageSeqs, [userEv.seq]);
    assert.ok(customIgn && customIgn.ignorable === true, 'plugin:telemetry-ping must not double-prefix');
    cases.push({ name: 'case3_pre_step_user_and_system_prompt_and_legacy_events', ok: true, v4Events: artifact.events.length });
  }

  // Synthetic V0 Case 4: pre-inbox `0.1.2-rc.1` crashed unclosed turn followed by `turn/start { turn: 2 }`
  // + Turn 2 pre-step changed `request/header.system`
  {
    const t0 = 1710000030000;
    const artifact = migrateSyntheticV0(
      { type: 'session', version: 0, id: 'synth-v0-4', createdAt: t0, delegationDepth: 0 },
      [
        { type: 'turn/start', seq: 0, time: t0 + 1, data: { turn: 1 } },
        {
          type: 'request/header',
          seq: 1,
          time: t0 + 2,
          data: {
            reason: 'initial',
            header: {
              system: 'System V1',
              config: { provider: 'deepseek', model: 'deepseek-chat' },
            },
          },
        },
        { type: 'step/start', seq: 2, time: t0 + 3, data: { turn: 1, step: 1 } },
        { type: 'step/end', seq: 3, time: t0 + 4, data: { turn: 1, step: 1 } },
        // Unclosed turn 1 without agent/inbox/spliced!
        { type: 'turn/start', seq: 4, time: t0 + 5, data: { turn: 2 } },
        {
          type: 'request/header',
          seq: 5,
          time: t0 + 6,
          data: {
            reason: 'change',
            header: {
              system: 'System V2',
              config: { provider: 'deepseek', model: 'deepseek-chat' },
            },
          },
        },
        { type: 'step/start', seq: 6, time: t0 + 7, data: { turn: 2, step: 1 } },
        { type: 'step/end', seq: 7, time: t0 + 8, data: { turn: 2, step: 1 } },
        { type: 'turn/end', seq: 8, time: t0 + 9, data: { turn: 2, reason: { kind: 'completed' } } },
      ]
    );
    const turn1End = artifact.events.find((e) => e.type === 'turn/end' && e.data.turn === 1);
    assert.deepEqual(turn1End?.data.reason, { kind: 'interrupted' });
    const sysEvents = artifact.events.filter((e) => e.type === 'system/message');
    assert.equal(sysEvents.length, 2);
    assert.equal(sysEvents[1].data.message.content[0]?.text, 'System V2');
    cases.push({ name: 'case4_legacy_interrupted_turn_without_inbox_splice', ok: true, v4Events: artifact.events.length });
  }

  // Synthetic V0 Case 5: 0-step session (`user/message` + `request/header.system`, no `step/start`)
  {
    const t0 = 1710000040000;
    const artifact = migrateSyntheticV0(
      { type: 'session', version: 0, id: 'synth-v0-5', createdAt: t0, delegationDepth: 0 },
      [
        {
          type: 'user/message',
          seq: 0,
          time: t0 + 1,
          surfaceOp: 'append',
          data: {
            id: 'u-zero-step',
            role: 'user',
            source: { kind: 'user' },
            content: [{ type: 'text', text: 'Zero-step session user message' }],
          },
        },
        {
          type: 'session/title',
          seq: 1,
          time: t0 + 2,
          data: {
            title: 'Zero-step session',
            source: { kind: 'fallback' },
            messageSeqs: [0],
          },
        },
      ]
    );
    const sysHead = artifact.events.find((e) => e.type === 'system/message');
    const userEv = artifact.events.find((e) => e.type === 'user/message' && e.data.id === 'u-zero-step');
    assert.ok(sysHead && userEv && sysHead.seq < userEv.seq, '0-step session must synthesize system head before user/message');
    cases.push({ name: 'case5_zero_step_session_synthetic_head', ok: true, v4Events: artifact.events.length });
  }

  return {
    ok: true,
    patchSummary: {
      firstPassPatched: firstPass.patchedCount,
      firstPassAlreadyPatched: firstPass.alreadyPatchedCount,
      secondPassIdempotent: secondPass.patchedCount === 0 && secondPass.alreadyPatchedCount === firstPass.targetsFound,
      targetsFound: firstPass.targetsFound,
    },
    cases,
  };
}

const isMain = (() => {
  try {
    return process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (isMain) {
  const runSelfTest = process.argv.includes('--self-test') || !process.argv.includes('--patch-only');
  (async () => {
    if (runSelfTest) {
      const report = await runDshV0MigrationSelfTest();
      console.log(JSON.stringify(report, null, 2));
    } else {
      const report = applyDshV0ToV4MigrationPatches();
      console.log(JSON.stringify(report, null, 2));
      if (!report.ok) process.exitCode = 1;
    }
  })().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
