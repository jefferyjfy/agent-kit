#!/usr/bin/env node
import { syncAntigravityWorkspacesAndSessionsToDsh } from './dsh_workspace_sync.mjs';

syncAntigravityWorkspacesAndSessionsToDsh({
  callDshRpc: null,
  dshRunning: false,
  maxConversations: 25,
}).catch(() => {});
