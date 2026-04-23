#!/usr/bin/env node

import { parseArgs } from 'node:util';
import {
  formatModelsText,
  loadCcSwitchSnapshot,
  toModelContextText,
} from './index.js';

function printHelp() {
  console.log(`CC switch model info CLI

Usage:
  pnpm start
  pnpm start -- --current --mask-secrets
  pnpm start -- --app codex --format text
  pnpm run prompt -- --current

Commands:
  list     Print JSON or plain text
  prompt   Print plain text context for another model

Options:
  --app <all|codex|claude|gemini>
  --current
  --format <json|text>
  --cc-switch-dir <path>
  --mask-secrets
  --help
`);
}

const args = process.argv.slice(2).filter((arg) => arg !== '--');

const { values, positionals } = parseArgs({
  args,
  allowPositionals: true,
  options: {
    app: {
      type: 'string',
      default: 'all',
    },
    current: {
      type: 'boolean',
      default: false,
    },
    format: {
      type: 'string',
      default: 'json',
    },
    'cc-switch-dir': {
      type: 'string',
    },
    'mask-secrets': {
      type: 'boolean',
      default: false,
    },
    help: {
      type: 'boolean',
      default: false,
    },
  },
});

const command = positionals[0] ?? 'list';

if (values.help) {
  printHelp();
  process.exit(0);
}

if (!/^[a-zA-Z0-9_-]+$/.test(values.app)) {
  console.error(`不支持的 --app: ${values.app}`);
  process.exit(1);
}

if (!['json', 'text'].includes(values.format)) {
  console.error(`不支持的 --format: ${values.format}`);
  process.exit(1);
}

try {
  const includeSecrets = !values['mask-secrets'];
  const snapshot = loadCcSwitchSnapshot({
    ccSwitchDir: values['cc-switch-dir'],
    appType: values.app,
    currentOnly: values.current,
    includeSecrets,
  });

  if (command === 'prompt') {
    console.log(
      toModelContextText(snapshot.models, {
        includeSecrets,
      }),
    );
    process.exit(0);
  }

  if (command !== 'list') {
    console.error(`不支持的命令: ${command}`);
    process.exit(1);
  }

  if (values.format === 'text') {
    console.log(formatModelsText(snapshot.models));
    process.exit(0);
  }

  console.log(JSON.stringify(snapshot, null, 2));
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(message);
  process.exit(1);
}
