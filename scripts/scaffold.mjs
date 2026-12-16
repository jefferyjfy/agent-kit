#!/usr/bin/env node
/**
 * scaffold.mjs — Long-term growth generator for adding new Skills, MCP Servers, or Full Plugins.
 *
 * Usage:
 *   node scripts/scaffold.mjs --name my-skill --kind skill --desc "One-line description"
 *   node scripts/scaffold.mjs --name my-tool  --kind mcp   --desc "One-line description"
 *   node scripts/scaffold.mjs --name my-pack  --kind plugin --desc "One-line description"
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const out = { kind: 'skill', desc: '' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--name' && argv[i + 1]) out.name = argv[++i];
    else if (a === '--kind' && argv[i + 1]) out.kind = argv[++i];
    else if (a === '--desc' && argv[i + 1]) out.desc = argv[++i];
  }
  return out;
}

function main() {
  const { name, kind, desc } = parseArgs(process.argv.slice(2));
  if (!name || !/^[a-z0-9][a-z0-9-]{1,48}$/.test(name)) {
    console.error('Usage: node scripts/scaffold.mjs --name <kebab-case-id> --kind <skill|mcp|plugin> [--desc "..."]');
    process.exit(1);
  }
  if (!['skill', 'mcp', 'plugin'].includes(kind)) {
    console.error('--kind must be one of: skill, mcp, plugin');
    process.exit(1);
  }

  const modDir = path.join(REPO_ROOT, 'modules', name);
  if (fs.existsSync(modDir)) {
    console.error(`Module already exists: ${modDir}`);
    process.exit(1);
  }

  const description = desc || `Custom ${kind} module (${name}) managed by agent-kit.`;
  fs.mkdirSync(modDir, { recursive: true });

  fs.writeFileSync(
    path.join(modDir, 'plugin.json'),
    JSON.stringify({ name, version: '1.0.0', description, author: 'jefferyjfy' }, null, 2) + '\n',
    'utf8'
  );

  // Skill template
  const skillDir = path.join(modDir, 'skills', name);
  fs.mkdirSync(skillDir, { recursive: true });
  fs.writeFileSync(
    path.join(skillDir, 'SKILL.md'),
    `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n\n## When to Use\n- Describe the trigger conditions for this skill.\n\n## Workflow\n1. Step 1\n2. Step 2\n`,
    'utf8'
  );

  // Rule template
  const rulesDir = path.join(modDir, 'rules');
  fs.mkdirSync(rulesDir, { recursive: true });
  fs.writeFileSync(
    path.join(rulesDir, 'AGENTS.md'),
    `# ${name} Rule\n\nFollow the \`${name}\` skill whenever relevant.\n`,
    'utf8'
  );

  const manifestEntry = {
    id: name,
    name,
    category: kind,
    description,
    targets: ['antigravity', 'codex', 'pi', 'claude', 'cursor'],
    antigravityPlugin: true,
    skills: [`skills/${name}`],
    rules: ['rules/AGENTS.md']
  };

  if (kind === 'mcp' || kind === 'plugin') {
    const serverDir = path.join(modDir, 'server');
    fs.mkdirSync(serverDir, { recursive: true });
    fs.writeFileSync(
      path.join(serverDir, 'index.mjs'),
      `#!/usr/bin/env node\n// Minimal stdio MCP Server stub for ${name}\nimport os from 'node:os';\nconsole.error('[${name}] MCP stub ready for home=' + os.homedir());\n`,
      'utf8'
    );
    fs.writeFileSync(
      path.join(modDir, 'mcp_config.template.json'),
      JSON.stringify(
        {
          mcpServers: {
            [name]: {
              command: 'node',
              args: ['{{MODULE_DIR_JSON}}/server/index.mjs']
            }
          }
        },
        null,
        2
      ) + '\n',
      'utf8'
    );
    manifestEntry.templates = [{ from: 'mcp_config.template.json', to: 'mcp_config.json' }];
    manifestEntry.mcpServers = {
      [name]: {
        command: 'node',
        args: ['{{MODULE_DIR}}/server/index.mjs']
      }
    };
  }

  const manifestPath = path.join(REPO_ROOT, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  manifest.modules.push(manifestEntry);
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  console.log(`✅ Scaffolded new ${kind} module: modules/${name}`);
  console.log(`✅ Registered in manifest.json. Run "node install.mjs --modules ${name}" to deploy locally!`);
}

main();
