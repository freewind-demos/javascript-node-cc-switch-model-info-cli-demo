import { loadCcSwitchSnapshot, toModelContextText } from './index.js';

const snapshot = loadCcSwitchSnapshot({
  appType: 'codex',
  currentOnly: true,
  includeSecrets: false,
});

console.log('JSON payload for another tool:');
console.log(JSON.stringify(snapshot.models, null, 2));
console.log('');
console.log('Prompt text for another model:');
console.log(toModelContextText(snapshot.models, { includeSecrets: false }));
