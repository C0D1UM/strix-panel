// LLM models a scan can run on. Strix takes the model as `STRIX_LLM` (`<provider>/<model>`) and one key as
// `LLM_API_KEY`; the panel keeps one optional key per provider in the worker's env and passes the right one per scan.
// Admins enable models on Admin → Settings; the worker reports which providers have keys (`LlmRuntime`).

export interface LlmProvider {
  // The STRIX_LLM prefix, before the first `/`.
  id: string
  label: string
  // Every one must be set for the provider to count as configured.
  envVars: readonly string[]
  // False when LLM_API_KEY alone can't run it (Azure also needs its endpoint and version).
  fallbackKey: boolean
}

export const LLM_PROVIDERS: readonly LlmProvider[] = [
  { id: 'openai', label: 'OpenAI', envVars: ['OPENAI_API_KEY'], fallbackKey: true },
  { id: 'anthropic', label: 'Anthropic', envVars: ['ANTHROPIC_API_KEY'], fallbackKey: true },
  { id: 'openrouter', label: 'OpenRouter', envVars: ['OPENROUTER_API_KEY'], fallbackKey: true },
  {
    id: 'vercel_ai_gateway',
    label: 'Vercel AI Gateway',
    envVars: ['AI_GATEWAY_API_KEY'],
    fallbackKey: true,
  },
  { id: 'deepseek', label: 'DeepSeek', envVars: ['DEEPSEEK_API_KEY'], fallbackKey: true },
  { id: 'moonshot', label: 'Moonshot', envVars: ['MOONSHOT_API_KEY'], fallbackKey: true },
  {
    id: 'azure',
    label: 'Azure OpenAI',
    envVars: ['AZURE_API_KEY', 'AZURE_API_BASE', 'AZURE_API_VERSION'],
    fallbackKey: false,
  },
]

export const LLM_PROVIDER_ENV_VARS: readonly string[] = LLM_PROVIDERS.flatMap((p) => p.envVars)

export interface BuiltInModel {
  id: string
  label: string
  provider: string
  recommended?: boolean
}

// From https://docs.strix.ai/llm-providers (2026-12). Azure has none: its model string is a deployment name.
export const BUILT_IN_MODELS: readonly BuiltInModel[] = [
  { id: 'openrouter/z-ai/glm-5.3', label: 'GLM-5.3', provider: 'openrouter', recommended: true },
  {
    id: 'vercel_ai_gateway/zai/glm-5.3',
    label: 'GLM-5.3',
    provider: 'vercel_ai_gateway',
    recommended: true,
  },
  { id: 'openai/gpt-6.1-sol', label: 'GPT-6.1 Sol', provider: 'openai' },
  { id: 'openai/gpt-6-astra', label: 'GPT-6 Astra', provider: 'openai' },
  { id: 'openai/gpt-6-luna', label: 'GPT-6 Luna', provider: 'openai' },
  { id: 'anthropic/claude-sonnet-5-5', label: 'Claude Sonnet 5.5', provider: 'anthropic' },
  { id: 'anthropic/claude-opus-5-5', label: 'Claude Opus 5.5', provider: 'anthropic' },
  { id: 'deepseek/deepseek-flash', label: 'DeepSeek V4.1 Flash', provider: 'deepseek' },
  { id: 'deepseek/deepseek-v4-pro', label: 'DeepSeek V4 Pro', provider: 'deepseek' },
  { id: 'moonshot/kimi-k3.1-pro', label: 'Kimi K3.1 Pro', provider: 'moonshot' },
]

export interface CustomModel {
  id: string
  label: string
}

// The `models` section of the panel settings.
export interface ModelSettings {
  // Built-in and custom ids new scans may use.
  enabled: string[]
  custom: CustomModel[]
  // One of `enabled`; '' only when nothing is enabled.
  default: string
}

// Written by the worker at startup: names and flags only, never keys.
export interface LlmRuntime {
  // Providers whose own env vars are all set.
  providers: string[]
  // LLM_API_KEY is set. It belongs to STRIX_LLM's provider, so it only backs that provider.
  hasFallbackKey: boolean
  // STRIX_LLM: the model scans use while no model is enabled.
  fallbackModel: string | null
}

export const EMPTY_LLM_RUNTIME: LlmRuntime = {
  providers: [],
  hasFallbackKey: false,
  fallbackModel: null,
}

export const MODEL_STATUSES = ['ready', 'fallback_key', 'no_key', 'unchecked'] as const
export type ModelStatus = (typeof MODEL_STATUSES)[number]

export const MAX_MODEL_ID_LENGTH = 200
export const MAX_MODEL_LABEL_LENGTH = 100

export function modelProvider(id: string): string {
  return id.split('/', 1)[0] ?? ''
}

export function findProvider(id: string): LlmProvider | undefined {
  const prefix = modelProvider(id)
  return LLM_PROVIDERS.find((p) => p.id === prefix)
}

export function checkModelId(id: string): boolean {
  return id.length <= MAX_MODEL_ID_LENGTH && /^[^\s/]+\/\S+$/.test(id)
}

export function configuredProviders(env: Readonly<Record<string, unknown>>): string[] {
  return LLM_PROVIDERS.filter((p) => p.envVars.every((name) => !!env[name])).map((p) => p.id)
}

export function modelStatus(id: string, runtime: LlmRuntime): ModelStatus {
  const provider = findProvider(id)
  if (!provider) return 'unchecked'
  if (runtime.providers.includes(provider.id)) return 'ready'
  const fallbackProvider = runtime.fallbackModel ? modelProvider(runtime.fallbackModel) : null
  return runtime.hasFallbackKey && provider.fallbackKey && fallbackProvider === provider.id
    ? 'fallback_key'
    : 'no_key'
}

export function isRunnable(status: ModelStatus): boolean {
  return status !== 'no_key'
}

export function modelLabel(id: string, custom: readonly CustomModel[]): string {
  return (
    BUILT_IN_MODELS.find((m) => m.id === id)?.label ?? custom.find((m) => m.id === id)?.label ?? id
  )
}

// "Claude Sonnet 5.5 (Anthropic)"; just the label when the provider isn't one the panel knows.
export function modelDisplayName(id: string, custom: readonly CustomModel[]): string {
  const label = modelLabel(id, custom)
  const provider = findProvider(id)
  return provider ? `${label} (${provider.label})` : label
}

// What new scans may use, in settings order, and the model preselected for them.
export function effectiveModels(
  models: ModelSettings,
  runtime: LlmRuntime,
): { ids: string[]; defaultModel: string | null } {
  if (models.enabled.length === 0) {
    // Upgrade path: STRIX_LLM with LLM_API_KEY, as before models were set up here.
    const fallback = runtime.fallbackModel
    return fallback && isRunnable(modelStatus(fallback, runtime))
      ? { ids: [fallback], defaultModel: fallback }
      : { ids: [], defaultModel: null }
  }
  const ids = models.enabled.filter((id) => isRunnable(modelStatus(id, runtime)))
  const defaultModel = ids.includes(models.default) ? models.default : (ids[0] ?? null)
  return { ids, defaultModel }
}

// A message saying what is wrong, or null when the section is consistent.
export function checkModelSettings(models: ModelSettings): string | null {
  const customIds = new Set<string>()
  for (const model of models.custom) {
    if (!checkModelId(model.id)) return `Invalid model: ${model.id}. Use <provider>/<model>.`
    const label = model.label.trim()
    if (label.length === 0 || label.length > MAX_MODEL_LABEL_LENGTH) {
      return `Give ${model.id} a name of 1 to ${MAX_MODEL_LABEL_LENGTH} characters`
    }
    if (BUILT_IN_MODELS.some((m) => m.id === model.id)) return `${model.id} is already built in`
    if (customIds.has(model.id)) return `${model.id} is listed twice`
    customIds.add(model.id)
  }
  for (const id of models.enabled) {
    if (!customIds.has(id) && !BUILT_IN_MODELS.some((m) => m.id === id)) {
      return `Unknown model: ${id}`
    }
  }
  if (new Set(models.enabled).size !== models.enabled.length) return 'A model is enabled twice'
  if (models.enabled.length === 0) {
    return models.default === '' ? null : 'The default model must be enabled'
  }
  if (!models.enabled.includes(models.default)) return 'Choose an enabled model as the default'
  return null
}
