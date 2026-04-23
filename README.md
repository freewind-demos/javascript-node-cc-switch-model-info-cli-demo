# JavaScript Node CC Switch Model Info CLI Demo

## 简介

这个 Demo 用 Node.js 写了一个命令行工具。

启动后，它会直接读取本机 `~/.cc-switch` 里的配置，把 CC switch 里定义的模型基础信息抽出来。

重点字段有：

- `appType`
- `providerId`
- `name`
- `note`
- `baseUrl`
- `model`
- `apiKey`
- `isCurrent`

这样别的模型、别的脚本、别的 CLI，都可以直接吃它输出的 JSON 或文本上下文。

## 快速开始

### 环境要求

- Node.js 18+
- `pnpm`
- `sqlite3` 命令可用
- 本机已安装并配置过 CC switch

### 安装依赖

```bash
pnpm install
```

### 运行

默认输出 JSON，包含 CC switch 里的全部 provider 基本信息：

```bash
pnpm start
```

只看当前启用的 provider：

```bash
pnpm start -- --current
```

只看某类 app，例如 `codex`：

```bash
pnpm start -- --app codex --format text
```

输出更适合人眼看的文本：

```bash
pnpm start -- --format text
```

隐藏敏感 key：

```bash
pnpm start -- --mask-secrets --format text
```

输出一段可直接喂给其他模型的上下文文本：

```bash
pnpm run prompt -- --current --mask-secrets
```

运行一个“其他模型/脚本如何消费”的示例：

```bash
node ./src/example-consumer.js
```

## 概念讲解

### 第一部分：CC switch 数据从哪来

这个 Demo 读 2 个地方：

```text
~/.cc-switch/settings.json
~/.cc-switch/cc-switch.db
```

`settings.json` 用来拿“当前选中的 provider id”。

`cc-switch.db` 里主要读 2 张表：

```sql
select * from providers;
select * from provider_endpoints;
```

`providers` 表里有：

- `id`
- `app_type`
- `name`
- `notes`
- `settings_config`
- `meta`

`provider_endpoints` 表里有：

- `provider_id`
- `app_type`
- `url`

所以 URL、名字、备注、当前状态，都能从这两处拼出来。

### 第二部分：为什么 Codex provider 要多 parse 一层

CC switch 里 `codex` 的 `settings_config` 不是纯平铺 JSON。

它长这样：

```json
{
  "auth": {
    "OPENAI_API_KEY": "sk-xxx"
  },
  "config": "model_provider = \"custom\"\nmodel = \"gpt-5.4\"\n[model_providers.custom]\nbase_url = \"https://example.com/v1\"\n"
}
```

也就是：

- 外层是 JSON
- 里面的 `config` 字段又是一段 TOML

所以代码里做了两次解析：

```js
const settingsConfig = JSON.parse(row.settings_config);
const configToml = toml.parse(settingsConfig.config);
```

然后从 TOML 里拿：

- `model`
- `model_provider`
- `model_providers.*.base_url`
- `model_reasoning_effort`

再从 JSON 里拿：

- `auth.OPENAI_API_KEY`

### 第三部分：Claude provider 怎么拿字段

Claude 类型更简单，一般都在 `env` 里：

```js
const env = settingsConfig.env ?? {};

const apiKey = env.ANTHROPIC_AUTH_TOKEN ?? null;
const baseUrl = env.ANTHROPIC_BASE_URL ?? endpointUrls[0] ?? null;
const model =
  env.ANTHROPIC_MODEL ??
  env.ANTHROPIC_REASONING_MODEL ??
  env.ANTHROPIC_DEFAULT_SONNET_MODEL ??
  null;
```

所以 `claude` / `codex` 都能统一成同一套输出字段。

## 完整示例

核心读取逻辑在 `src/index.js`：

```js
export function loadCcSwitchSnapshot({
  ccSwitchDir = DEFAULT_CC_SWITCH_DIR,
  appType = 'all',
  currentOnly = false,
  includeSecrets = true,
} = {}) {
  const resolvedDir = expandHome(ccSwitchDir);
  const dbPath = path.join(resolvedDir, 'cc-switch.db');
  const settingsPath = path.join(resolvedDir, 'settings.json');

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
      order by app_type asc, is_current desc, sort_index asc, name asc;
    `,
  );

  const endpointMap = getEndpointMap(dbPath, appType);
  const currentProviderMap = getCurrentProviderMap(settingsPath);

  const models = rows.map((row) => {
    const key = `${row.app_type}:${row.id}`;
    return normalizeProvider(
      row,
      endpointMap.get(key) ?? [],
      currentProviderMap,
      includeSecrets,
    );
  });

  return {
    source: 'cc-switch',
    ccSwitchDir: resolvedDir,
    dbPath,
    settingsPath,
    total: models.length,
    models,
  };
}
```

CLI 入口在 `src/cli.js`：

```js
const snapshot = loadCcSwitchSnapshot({
  ccSwitchDir: values['cc-switch-dir'],
  appType: values.app,
  currentOnly: values.current,
  includeSecrets,
});

if (command === 'prompt') {
  console.log(toModelContextText(snapshot.models, { includeSecrets }));
} else if (values.format === 'text') {
  console.log(formatModelsText(snapshot.models));
} else {
  console.log(JSON.stringify(snapshot, null, 2));
}
```

这段的意义很直接：

1. 启动 CLI
2. 读 CC switch DB
3. 转成统一结构
4. 输出 JSON 或 prompt 文本

## 注意事项

- 默认输出会带真实 `apiKey`，这是故意的，因为这个 Demo 就是为了“给别的模型/脚本使用”
- 如果你只是查看，建议加 `--mask-secrets`
- 这个 Demo 依赖本机 `sqlite3` 命令；如果没有装，CLI 会直接报错
- 如果你的 CC switch 目录不在 `~/.cc-switch`，可以传 `--cc-switch-dir`

## 最后完整讲解

这个 Demo 的核心，不是“连某个模型 API”，而是“把 CC switch 当成一个配置中心来读”。

CC switch 其实已经帮你把很多 provider 信息存好了，只是这些信息分散在：

- `settings.json`
- sqlite 表
- JSON 字段
- TOML 字段

如果别的模型想复用这些配置，最麻烦的点不是“读文件”，而是“把多层格式统一起来”。

所以这个 Demo 做的事情很单纯：

1. 先查当前机器上的 CC switch 数据目录
2. 读 `providers` 和 `provider_endpoints`
3. 按 `app_type` 分别解析 `codex` / `claude`
4. 统一输出成固定字段

最终别的模型拿到的就不是原始 DB 行，而是这种稳定结构：

```json
{
  "appType": "codex",
  "providerId": "03bae87e-xxxx",
  "name": "some provider",
  "note": "some note",
  "baseUrl": "https://example.com/v1",
  "model": "gpt-5.4",
  "apiKey": "sk-xxx",
  "isCurrent": true
}
```

这样就能直接：

- 给另一个 LLM 当上下文
- 给自动化脚本做 provider 选择
- 给你自己的 CLI / agent 工具做配置桥接

也就是说，这不是“再造一个模型客户端”，而是“先把 CC switch 里的模型元数据整干净”。
