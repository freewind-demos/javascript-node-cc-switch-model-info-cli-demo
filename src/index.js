import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import toml from 'toml';

const DEFAULT_CC_SWITCH_DIR = path.join(homedir(), '.cc-switch');

function expandHome(inputPath) {
  if (!inputPath) {
    return inputPath;
  }

  if (inputPath === '~') {
    return homedir();
  }

  if (inputPath.startsWith('~/')) {
    return path.join(homedir(), inputPath.slice(2));
  }

  return inputPath;
}

function readJsonFile(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8'));
}

function parseJsonSafely(text, fallback = null) {
  if (!text) {
    return fallback;
  }

  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

function parseTomlSafely(text, fallback = null) {
  if (!text) {
    return fallback;
  }

  try {
    return toml.parse(text);
  } catch {
    return fallback;
  }
}

function escapeSql(value) {
  return String(value).replaceAll("'", "''");
}

function querySqliteJson(dbPath, sql) {
  try {
    const stdout = execFileSync('sqlite3', ['-json', dbPath, sql], {
      encoding: 'utf8',
    });

    return stdout.trim() ? JSON.parse(stdout) : [];
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`读取 sqlite 失败: ${message}`);
  }
}

function uniq(values) {
  return [...new Set(values.filter(Boolean))];
}

function maskSecret(secret) {
  if (!secret) {
    return null;
  }

  if (secret.length <= 8) {
    return `${secret.slice(0, 2)}***`;
  }

  return `${secret.slice(0, 4)}***${secret.slice(-4)}`;
}

function getEndpointMap(dbPath, appType) {
  const whereClause =
    appType && appType !== 'all'
      ? `where app_type = '${escapeSql(appType)}'`
      : '';

  const rows = querySqliteJson(
    dbPath,
    `
      select provider_id, app_type, url
      from provider_endpoints
      ${whereClause}
      order by app_type asc, provider_id asc, id asc;
    `,
  );

  return rows.reduce((map, row) => {
    const key = `${row.app_type}:${row.provider_id}`;
    const urls = map.get(key) ?? [];
    urls.push(row.url);
    map.set(key, urls);
    return map;
  }, new Map());
}

function getCurrentProviderMap(settingsPath) {
  if (!existsSync(settingsPath)) {
    return {};
  }

  const settings = readJsonFile(settingsPath);

  return {
    claude: settings.currentProviderClaude ?? null,
    codex: settings.currentProviderCodex ?? null,
  };
}

function pickFirstObjectEntry(record) {
  if (!record || typeof record !== 'object') {
    return null;
  }

  const [firstKey] = Object.keys(record);
  return firstKey ? record[firstKey] : null;
}

function getCodexBasics(settingsConfig, endpointUrls) {
  const configToml = parseTomlSafely(settingsConfig.config, {});
  const modelProviders = configToml?.model_providers ?? {};
  const preferredProvider = configToml?.model_provider ?? null;
  const providerConfig =
    (preferredProvider && modelProviders[preferredProvider]) ||
    pickFirstObjectEntry(modelProviders);
  const auth = settingsConfig.auth ?? {};
  const baseUrl = providerConfig?.base_url ?? endpointUrls[0] ?? null;

  return {
    apiKey: auth.OPENAI_API_KEY ?? null,
    authMode: auth.auth_mode ?? (auth.OPENAI_API_KEY ? 'api_key' : null),
    model: configToml?.model ?? null,
    reasoningEffort: configToml?.model_reasoning_effort ?? null,
    providerNameInConfig: providerConfig?.name ?? preferredProvider ?? null,
    baseUrl,
    urls: uniq([baseUrl, ...endpointUrls]),
  };
}

function getClaudeBasics(settingsConfig, endpointUrls) {
  const env = settingsConfig.env ?? {};
  const baseUrl = env.ANTHROPIC_BASE_URL ?? endpointUrls[0] ?? null;

  return {
    apiKey: env.ANTHROPIC_AUTH_TOKEN ?? null,
    authMode: env.ANTHROPIC_AUTH_TOKEN ? 'anthropic_auth_token' : null,
    model:
      env.ANTHROPIC_MODEL ??
      env.ANTHROPIC_REASONING_MODEL ??
      env.ANTHROPIC_DEFAULT_SONNET_MODEL ??
      env.ANTHROPIC_DEFAULT_OPUS_MODEL ??
      env.ANTHROPIC_DEFAULT_HAIKU_MODEL ??
      null,
    reasoningEffort: null,
    providerNameInConfig: null,
    baseUrl,
    urls: uniq([baseUrl, ...endpointUrls]),
  };
}

function getGenericBasics(settingsConfig, endpointUrls) {
  const auth = settingsConfig.auth ?? {};
  const env = settingsConfig.env ?? {};
  const baseUrl = auth.base_url ?? env.BASE_URL ?? endpointUrls[0] ?? null;

  return {
    apiKey: auth.api_key ?? auth.OPENAI_API_KEY ?? env.API_KEY ?? null,
    authMode: null,
    model: auth.model ?? env.MODEL ?? null,
    reasoningEffort: null,
    providerNameInConfig: null,
    baseUrl,
    urls: uniq([baseUrl, ...endpointUrls]),
  };
}

function normalizeProvider(row, endpointUrls, currentProviderMap, includeSecrets) {
  const settingsConfig = parseJsonSafely(row.settings_config, {});
  const meta = parseJsonSafely(row.meta, {});
  const byAppType =
    row.app_type === 'codex'
      ? getCodexBasics(settingsConfig, endpointUrls)
      : row.app_type === 'claude'
        ? getClaudeBasics(settingsConfig, endpointUrls)
        : getGenericBasics(settingsConfig, endpointUrls);
  const isCurrent =
    row.is_current === 1 ||
    row.is_current === true ||
    currentProviderMap[row.app_type] === row.id;

  return {
    source: 'cc-switch',
    appType: row.app_type,
    providerId: row.id,
    name: row.name,
    note: row.notes ?? null,
    websiteUrl: row.website_url ?? null,
    providerType: row.provider_type ?? null,
    isCurrent,
    baseUrl: byAppType.baseUrl,
    urls: byAppType.urls,
    model: byAppType.model,
    reasoningEffort: byAppType.reasoningEffort,
    apiKey: includeSecrets ? byAppType.apiKey : maskSecret(byAppType.apiKey),
    hasApiKey: Boolean(byAppType.apiKey),
    authMode: byAppType.authMode,
    providerNameInConfig: byAppType.providerNameInConfig,
    endpointAutoSelect: meta.endpointAutoSelect ?? null,
    commonConfigEnabled: meta.commonConfigEnabled ?? null,
  };
}

export function loadCcSwitchSnapshot({
  ccSwitchDir = DEFAULT_CC_SWITCH_DIR,
  appType = 'all',
  currentOnly = false,
  includeSecrets = true,
} = {}) {
  const resolvedDir = expandHome(ccSwitchDir);
  const dbPath = path.join(resolvedDir, 'cc-switch.db');
  const settingsPath = path.join(resolvedDir, 'settings.json');

  if (!existsSync(dbPath)) {
    throw new Error(`未找到 CC switch DB: ${dbPath}`);
  }

  const whereClause =
    appType && appType !== 'all'
      ? `where app_type = '${escapeSql(appType)}'`
      : '';

  const rows = querySqliteJson(
    dbPath,
    `
      select
        id,
        app_type,
        name,
        website_url,
        notes,
        is_current,
        provider_type,
        settings_config,
        meta
      from providers
      ${whereClause}
      order by app_type asc, is_current desc, sort_index asc, name asc;
    `,
  );
  const endpointMap = getEndpointMap(dbPath, appType);
  const currentProviderMap = getCurrentProviderMap(settingsPath);
  const models = rows
    .map((row) => {
      const key = `${row.app_type}:${row.id}`;
      return normalizeProvider(
        row,
        endpointMap.get(key) ?? [],
        currentProviderMap,
        includeSecrets,
      );
    })
    .filter((item) => (currentOnly ? item.isCurrent : true));

  return {
    source: 'cc-switch',
    ccSwitchDir: resolvedDir,
    dbPath,
    settingsPath,
    total: models.length,
    models,
  };
}

export function toModelContextText(models, { includeSecrets = true } = {}) {
  if (!models.length) {
    return 'No model providers found in CC switch.';
  }

  const lines = ['CC switch model basics:'];

  for (const model of models) {
    lines.push(`- [${model.appType}] ${model.name}`);
    lines.push(`  providerId: ${model.providerId}`);
    lines.push(`  current: ${String(model.isCurrent)}`);
    lines.push(`  baseUrl: ${model.baseUrl ?? 'null'}`);
    lines.push(`  model: ${model.model ?? 'null'}`);
    lines.push(`  note: ${model.note ?? 'null'}`);
    lines.push(
      `  apiKey: ${
        includeSecrets ? (model.apiKey ?? 'null') : (maskSecret(model.apiKey) ?? 'null')
      }`,
    );
  }

  return lines.join('\n');
}

export function formatModelsText(models) {
  if (!models.length) {
    return 'No model providers found in CC switch.';
  }

  return models
    .map((model, index) => {
      const lines = [
        `${index + 1}. [${model.appType}] ${model.name}`,
        `   providerId: ${model.providerId}`,
        `   current: ${String(model.isCurrent)}`,
        `   baseUrl: ${model.baseUrl ?? 'null'}`,
        `   model: ${model.model ?? 'null'}`,
        `   note: ${model.note ?? 'null'}`,
        `   hasApiKey: ${String(model.hasApiKey)}`,
        `   apiKey: ${model.apiKey ?? 'null'}`,
      ];

      return lines.join('\n');
    })
    .join('\n\n');
}
