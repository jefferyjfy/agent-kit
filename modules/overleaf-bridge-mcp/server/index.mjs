#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadOrCreateToken } from "./token_store.mjs";
import {
  ExtensionNotConnectedError,
  ExtensionRpcError,
  OverleafWsHub,
  SERVER_VERSION,
} from "./ws_hub.mjs";

export const MCP_PROTOCOL_VERSION = "2024-11-05";
export const SERVER_NAME = "overleaf-bridge-mcp";

const TAB_TARGET_PROPERTIES = {
  tab_id: {
    type: "integer",
    description: "Optional Chrome tab ID of a specific open Overleaf project tab.",
  },
  project_id: {
    type: "string",
    description: "Optional Overleaf project ID to target when multiple projects are open.",
  },
};

export const TOOL_DEFINITIONS = Object.freeze([
  {
    name: "overleaf_get_pairing_info",
    description:
      "Return the local WebSocket hub port, fallback ports, masked pairing token preview (`token_preview`), token file path (`token_path`), live Chrome extension connection status, detected Overleaf tabs, and instructions to view the full token locally via `npm run token` (never exposes the raw secret token).",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "overleaf_list_tabs",
    description:
      "List all currently open Overleaf project tabs in the user's connected Chrome browser.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "overleaf_get_status",
    description:
      "Get the live status of the target Overleaf project tab (active file, editor readiness, line count, compile state, PDF page count, error/warning counts).",
    inputSchema: {
      type: "object",
      properties: {
        ...TAB_TARGET_PROPERTIES,
      },
      additionalProperties: false,
    },
  },
  {
    name: "overleaf_list_files",
    description:
      "List files and folders visible in the Overleaf project's file tree.",
    inputSchema: {
      type: "object",
      properties: {
        ...TAB_TARGET_PROPERTIES,
      },
      additionalProperties: false,
    },
  },
  {
    name: "overleaf_switch_file",
    description:
      "Switch the active Overleaf editor tab to another file in the project tree.",
    inputSchema: {
      type: "object",
      properties: {
        filename: {
          type: "string",
          description:
            "File name or relative path in the Overleaf project tree (e.g. 'main.tex' or 'sections/intro.tex').",
        },
        ...TAB_TARGET_PROPERTIES,
      },
      required: ["filename"],
      additionalProperties: false,
    },
  },
  {
    name: "overleaf_read_file",
    description:
      "Read the LaTeX/text content and SHA-256 digest of the active (or specified) file in Overleaf, optionally sliced by 1-based inclusive line numbers.",
    inputSchema: {
      type: "object",
      properties: {
        filename: {
          type: "string",
          description:
            "Optional filename to switch to before reading. Defaults to the currently active editor file.",
        },
        start_line: {
          type: "integer",
          minimum: 1,
          description: "Optional 1-based inclusive start line.",
        },
        end_line: {
          type: "integer",
          minimum: 1,
          description: "Optional 1-based inclusive end line.",
        },
        ...TAB_TARGET_PROPERTIES,
      },
      additionalProperties: false,
    },
  },
  {
    name: "overleaf_apply_diff",
    description:
      "Apply atomic exact-match search-and-replace edits (or full content replacement) directly into Overleaf's CodeMirror 6 editor with optional SHA-256 optimistic locking and automatic recompile.",
    inputSchema: {
      type: "object",
      properties: {
        filename: {
          type: "string",
          description:
            "Optional filename to switch to before editing. Defaults to the currently active editor file.",
        },
        edits: {
          type: "array",
          description:
            "Ordered list of exact search-and-replace edits applied atomically.",
          items: {
            type: "object",
            properties: {
              target: {
                type: "string",
                description: "Exact existing text to locate uniquely in the document.",
              },
              replacement: {
                type: "string",
                description: "Exact replacement text.",
              },
            },
            required: ["target", "replacement"],
            additionalProperties: false,
          },
        },
        content: {
          type: "string",
          description:
            "Full replacement document content (mutually exclusive with `edits`).",
        },
        expected_sha256: {
          type: "string",
          description:
            "Optional SHA-256 hex digest from `overleaf_read_file` to prevent overwriting concurrent edits.",
        },
        auto_recompile: {
          type: "boolean",
          description:
            "If true, trigger an Overleaf recompile immediately after verifying the edit.",
        },
        ...TAB_TARGET_PROPERTIES,
      },
      additionalProperties: false,
    },
  },
  {
    name: "overleaf_recompile",
    description:
      "Trigger Overleaf PDF compilation and optionally wait for it to finish.",
    inputSchema: {
      type: "object",
      properties: {
        wait: {
          type: "boolean",
          description: "Whether to wait until compilation finishes (default: true).",
        },
        timeout_ms: {
          type: "integer",
          minimum: 3000,
          maximum: 120000,
          description: "Maximum wait time in milliseconds (clamped to 3000..120000, default: 30000).",
        },
        ...TAB_TARGET_PROPERTIES,
      },
      additionalProperties: false,
    },
  },
  {
    name: "overleaf_read_logs",
    description:
      "Read LaTeX compilation errors, warnings, and raw log text from Overleaf's Logs pane.",
    inputSchema: {
      type: "object",
      properties: {
        ...TAB_TARGET_PROPERTIES,
      },
      additionalProperties: false,
    },
  },
]);

const TOOL_MAP = new Map(TOOL_DEFINITIONS.map((tool) => [tool.name, tool]));

/**
 * Write structured diagnostic logs strictly to stderr (NEVER stdout).
 *
 * @param {string} level
 * @param {string} message
 * @param {Record<string, unknown>} [meta]
 */
function logStderr(level, message, meta) {
  const entry = {
    ts: new Date().toISOString(),
    level,
    server: SERVER_NAME,
    message,
    ...(meta ? { meta } : {}),
  };
  try {
    process.stderr.write(`${JSON.stringify(entry)}\n`);
  } catch {
    // Never crash on stderr write failures.
  }
}

/**
 * Format a successful MCP tool call response.
 *
 * @param {unknown} payload
 */
function okToolResult(payload) {
  const text = typeof payload === "string" ? payload : JSON.stringify(payload, null, 2);
  return {
    content: [{ type: "text", text }],
    isError: false,
  };
}

/**
 * Format an error MCP tool call response so AI clients receive actionable guidance.
 *
 * @param {unknown} err
 */
function errorToolResult(err) {
  if (err instanceof ExtensionNotConnectedError) {
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              error: err.code,
              message: err.message,
              port: err.port,
              ports: err.ports,
              token_preview: err.tokenPreview,
              token_path: err.tokenPath,
              command: "npm run token",
            },
            null,
            2
          ),
        },
      ],
      isError: true,
    };
  }

  if (err instanceof ExtensionRpcError) {
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              error: err.code,
              message: err.message,
              ...(err.details !== undefined ? { details: err.details } : {}),
            },
            null,
            2
          ),
        },
      ],
      isError: true,
    };
  }

  const message = err instanceof Error ? err.message : String(err);
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify({ error: "TOOL_EXECUTION_ERROR", message }, null, 2),
      },
    ],
    isError: true,
  };
}

/**
 * Create a self-contained MCP JSON-RPC 2.0 request handler bound to an `OverleafWsHub`.
 *
 * @param {{ hub: OverleafWsHub }} deps
 */
export function createMcpDispatcher({ hub }) {
  /**
   * Execute one of the 9 exposed Overleaf MCP tools.
   *
   * @param {string} name
   * @param {Record<string, unknown>} rawArgs
   */
  async function executeTool(name, rawArgs) {
    const args = rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? rawArgs : {};

    switch (name) {
      case "overleaf_get_pairing_info": {
        return okToolResult(hub.getPairingInfo());
      }

      case "overleaf_list_tabs": {
        try {
          const result = await hub.callExtension(
            "overleaf_list_tabs",
            { timeout_ms: 12000 },
            20000
          );
          if (result && typeof result === "object" && Array.isArray(result.tabs)) {
            hub.setTabs(result.tabs);
            return okToolResult(result);
          }
          if (Array.isArray(result)) {
            hub.setTabs(result);
            return okToolResult({ tabs: result });
          }
          return okToolResult(result ?? { tabs: hub.getTabs() });
        } catch (err) {
          return errorToolResult(err);
        }
      }

      case "overleaf_get_status": {
        try {
          const result = await hub.callExtension(
            "overleaf_get_status",
            { ...args, timeout_ms: 12000 },
            20000
          );
          return okToolResult(result);
        } catch (err) {
          return errorToolResult(err);
        }
      }

      case "overleaf_list_files": {
        try {
          const result = await hub.callExtension(
            "overleaf_list_files",
            { ...args, timeout_ms: 12000 },
            20000
          );
          return okToolResult(result);
        } catch (err) {
          return errorToolResult(err);
        }
      }

      case "overleaf_switch_file": {
        if (typeof args.filename !== "string" || args.filename.trim().length === 0) {
          return errorToolResult(
            new Error("`overleaf_switch_file` requires a non-empty string `filename`.")
          );
        }
        try {
          const result = await hub.callExtension(
            "overleaf_switch_file",
            { ...args, timeout_ms: 12000 },
            20000
          );
          return okToolResult(result);
        } catch (err) {
          return errorToolResult(err);
        }
      }

      case "overleaf_read_file": {
        if (
          args.start_line !== undefined &&
          (!Number.isInteger(args.start_line) || args.start_line < 1)
        ) {
          return errorToolResult(new Error("`start_line` must be an integer >= 1."));
        }
        if (
          args.end_line !== undefined &&
          (!Number.isInteger(args.end_line) || args.end_line < 1)
        ) {
          return errorToolResult(new Error("`end_line` must be an integer >= 1."));
        }
        try {
          const result = await hub.callExtension(
            "overleaf_read_file",
            { ...args, timeout_ms: 12000 },
            20000
          );
          return okToolResult(result);
        } catch (err) {
          return errorToolResult(err);
        }
      }

      case "overleaf_apply_diff": {
        const hasEdits = Array.isArray(args.edits) && args.edits.length > 0;
        const hasContent = typeof args.content === "string";
        if (!hasEdits && !hasContent) {
          return errorToolResult(
            new Error(
              "`overleaf_apply_diff` requires either a non-empty `edits` array or a `content` string."
            )
          );
        }
        if (hasEdits && hasContent) {
          return errorToolResult(
            new Error("`overleaf_apply_diff` accepts either `edits` or `content`, not both.")
          );
        }
        if (hasEdits) {
          for (let i = 0; i < args.edits.length; i++) {
            const edit = args.edits[i];
            if (
              !edit ||
              typeof edit !== "object" ||
              typeof edit.target !== "string" ||
              edit.target.length === 0 ||
              typeof edit.replacement !== "string"
            ) {
              return errorToolResult(
                new Error(
                  `Invalid edit at index ${i}: each edit must provide a non-empty string \`target\` and a string \`replacement\`.`
                )
              );
            }
          }
        }

        const autoRecompile = args.auto_recompile === true;
        const innerTimeoutMs = autoRecompile ? 35000 : 15000;
        const outerTimeoutMs = autoRecompile ? 45000 : 23000;
        const rpcParams = {
          ...args,
          timeout_ms: innerTimeoutMs,
          ...(autoRecompile ? { recompile: true } : {}),
        };
        try {
          const result = await hub.callExtension(
            "overleaf_apply_diff",
            rpcParams,
            outerTimeoutMs
          );
          return okToolResult(result);
        } catch (err) {
          return errorToolResult(err);
        }
      }

      case "overleaf_recompile": {
        const rawTimeout =
          typeof args.timeout_ms === "number" && Number.isFinite(args.timeout_ms)
            ? Math.trunc(args.timeout_ms)
            : 30000;
        const innerTimeoutMs = Math.max(3000, Math.min(120000, rawTimeout));
        const outerTimeoutMs = innerTimeoutMs + 10000;
        try {
          const result = await hub.callExtension(
            "overleaf_recompile",
            { ...args, timeout_ms: innerTimeoutMs },
            outerTimeoutMs
          );
          return okToolResult(result);
        } catch (err) {
          return errorToolResult(err);
        }
      }

      case "overleaf_read_logs": {
        try {
          const result = await hub.callExtension(
            "overleaf_read_logs",
            { ...args, timeout_ms: 12000 },
            20000
          );
          return okToolResult(result);
        } catch (err) {
          return errorToolResult(err);
        }
      }

      default: {
        return null;
      }
    }
  }

  /**
   * Handle a single parsed JSON-RPC 2.0 request or notification.
   * Returns a JSON-RPC response object, or `null` for notifications.
   *
   * @param {unknown} message
   * @returns {Promise<Record<string, unknown> | null>}
   */
  async function handleJsonRpc(message) {
    if (!message || typeof message !== "object" || Array.isArray(message)) {
      return {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "Invalid Request: expected JSON object." },
      };
    }

    const { jsonrpc, id, method, params } = message;
    const hasId = id !== undefined;

    if (jsonrpc !== "2.0" || typeof method !== "string" || method.length === 0) {
      if (!hasId) {
        return null;
      }
      return {
        jsonrpc: "2.0",
        id: id ?? null,
        error: { code: -32600, message: "Invalid Request: missing jsonrpc '2.0' or method." },
      };
    }

    // Notifications (no `id`) MUST NOT produce any stdout response per JSON-RPC 2.0.
    if (!hasId) {
      if (method === "notifications/initialized" || method === "notifications/cancelled") {
        logStderr("debug", `Received notification: ${method}`);
      }
      return null;
    }

    try {
      switch (method) {
        case "initialize": {
          return {
            jsonrpc: "2.0",
            id,
            result: {
              protocolVersion: MCP_PROTOCOL_VERSION,
              capabilities: {
                tools: {
                  listChanged: false,
                },
              },
              serverInfo: {
                name: SERVER_NAME,
                version: SERVER_VERSION,
              },
            },
          };
        }

        case "ping": {
          return {
            jsonrpc: "2.0",
            id,
            result: {},
          };
        }

        case "tools/list": {
          return {
            jsonrpc: "2.0",
            id,
            result: {
              tools: TOOL_DEFINITIONS,
            },
          };
        }

        case "tools/call": {
          const toolName = params && typeof params === "object" ? params.name : undefined;
          const toolArgs = params && typeof params === "object" ? params.arguments : undefined;
          if (typeof toolName !== "string" || !TOOL_MAP.has(toolName)) {
            return {
              jsonrpc: "2.0",
              id,
              error: {
                code: -32602,
                message: `Unknown tool: ${String(toolName)}`,
              },
            };
          }
          const result = await executeTool(toolName, toolArgs);
          return {
            jsonrpc: "2.0",
            id,
            result,
          };
        }

        default: {
          return {
            jsonrpc: "2.0",
            id,
            error: {
              code: -32601,
              message: `Method not found: ${method}`,
            },
          };
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logStderr("error", "Unhandled error processing JSON-RPC method", {
        method,
        error: msg,
      });
      return {
        jsonrpc: "2.0",
        id,
        error: {
          code: -32603,
          message: `Internal error: ${msg}`,
        },
      };
    }
  }

  return { handleJsonRpc, executeTool };
}

/**
 * Start the stdio MCP Server + Localhost WebSocket Hub lifecycle.
 */
export async function startStdioServer() {
  const tokenInfo = loadOrCreateToken();
  const hub = new OverleafWsHub({
    token: tokenInfo.token,
    tokenPath: tokenInfo.tokenPath,
    logger: logStderr,
  });

  const dispatcher = createMcpDispatcher({ hub });

  let shuttingDown = false;
  let stdinBuffer = "";
  const inFlight = new Set();

  function writeStdoutJson(obj) {
    if (shuttingDown && !process.stdout.writable) {
      return;
    }
    try {
      process.stdout.write(`${JSON.stringify(obj)}\n`);
    } catch (err) {
      logStderr("error", "Failed to write JSON-RPC response to stdout", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async function shutdown(reason, exitCode = 0) {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logStderr("info", "Shutting down overleaf-bridge-mcp server", { reason });
    try {
      await hub.stop();
    } catch (err) {
      logStderr("warn", "Error while stopping WebSocket hub", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
    process.exit(exitCode);
  }

  // Start binding immediately; incoming stdin lines await `readyPromise` so early
  // pipelined `initialize` calls never race with server startup.
  const readyPromise = hub.start().catch(async (err) => {
    logStderr("error", "Failed to start WebSocket hub", {
      error: err instanceof Error ? err.message : String(err),
    });
    await shutdown("startup_error", 1);
    throw err;
  });

  function processLine(rawLine) {
    const line = rawLine.replace(/\r$/, "").trim();
    if (line.length === 0) {
      return;
    }

    const task = (async () => {
      await readyPromise;

      let parsed;
      try {
        parsed = JSON.parse(line);
      } catch {
        writeStdoutJson({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error: invalid JSON." },
        });
        return;
      }

      const response = await dispatcher.handleJsonRpc(parsed);
      if (response !== null) {
        writeStdoutJson(response);
      }
    })();

    inFlight.add(task);
    task.finally(() => {
      inFlight.delete(task);
    });
  }

  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    stdinBuffer += chunk;
    let newlineIdx;
    while ((newlineIdx = stdinBuffer.indexOf("\n")) !== -1) {
      const line = stdinBuffer.slice(0, newlineIdx);
      stdinBuffer = stdinBuffer.slice(newlineIdx + 1);
      processLine(line);
    }
  });

  async function handleStdinClosed(reason) {
    if (stdinBuffer.trim().length > 0) {
      const remaining = stdinBuffer;
      stdinBuffer = "";
      processLine(remaining);
    }
    if (inFlight.size > 0) {
      await Promise.race([
        Promise.allSettled([...inFlight]),
        new Promise((resolve) => setTimeout(resolve, 2000)),
      ]);
    }
    await shutdown(reason, 0);
  }

  process.stdin.once("end", () => {
    handleStdinClosed("stdin_end");
  });
  process.stdin.once("close", () => {
    handleStdinClosed("stdin_close");
  });

  process.stdout.on("error", (err) => {
    if (err && err.code === "EPIPE") {
      shutdown("stdout_epipe", 0);
    }
  });

  process.once("SIGINT", () => {
    shutdown("SIGINT", 0);
  });
  process.once("SIGTERM", () => {
    shutdown("SIGTERM", 0);
  });

  process.on("uncaughtException", (err) => {
    logStderr("error", "Uncaught exception", {
      error: err instanceof Error ? err.stack || err.message : String(err),
    });
    shutdown("uncaught_exception", 1);
  });
  process.on("unhandledRejection", (reason) => {
    logStderr("error", "Unhandled promise rejection", {
      error: reason instanceof Error ? reason.stack || reason.message : String(reason),
    });
  });

  await readyPromise;
  logStderr("info", "MCP stdio server ready", {
    port: hub.port,
    tokenPath: tokenInfo.tokenPath,
  });
}

function isExecutedDirectly() {
  if (typeof process.argv[1] !== "string" || process.argv[1].length === 0) {
    return false;
  }
  const currentFile = fileURLToPath(import.meta.url);
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(currentFile);
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(currentFile);
  }
}

if (isExecutedDirectly()) {
  startStdioServer().catch(() => {
    process.exit(1);
  });
}
