// The LLM part of Strix's environment for one scan: STRIX_LLM is the scan's model and LLM_API_KEY its provider's key.
// Every other provider's key is removed, so the agent sees only the key it needs.
import {
  configuredProviders,
  findProvider,
  LLM_PROVIDER_ENV_VARS,
  type LlmRuntime,
} from '@strix-panel/shared/models'

type Env = Record<string, string | undefined>

export function buildLlmEnv(
  model: string,
  source: Env,
): { ok: true; env: Env } | { ok: false; error: string } {
  const env: Env = Object.fromEntries(
    Object.entries(source).filter(([key]) => !LLM_PROVIDER_ENV_VARS.includes(key)),
  )
  env.STRIX_LLM = model
  const provider = findProvider(model)
  // Not a provider the panel knows (e.g. one configured by hand): STRIX_LLM plus whatever LLM_API_KEY is.
  if (!provider) return { ok: true, env }
  const own = provider.envVars.every((name) => !!source[name])
  if (own && provider.id === 'azure') {
    // Strix reads Azure's settings from AZURE_*, not LLM_API_KEY.
    for (const name of provider.envVars) env[name] = source[name]
    delete env.LLM_API_KEY
    return { ok: true, env }
  }
  if (own) {
    env.LLM_API_KEY = source[provider.envVars[0]!]
    return { ok: true, env }
  }
  // LLM_API_KEY belongs to STRIX_LLM's provider: never send it to another one.
  const fallbackFor =
    typeof source.STRIX_LLM === 'string' ? findProvider(source.STRIX_LLM) : undefined
  if (provider.fallbackKey && source.LLM_API_KEY && fallbackFor?.id === provider.id) {
    return { ok: true, env }
  }
  return { ok: false, error: `No API key for ${provider.label}` }
}

// What this worker can run, published for the API at startup.
export function llmRuntimeFromEnv(source: Readonly<Record<string, unknown>>): LlmRuntime {
  const model = source.STRIX_LLM
  return {
    providers: configuredProviders(source),
    hasFallbackKey: !!source.LLM_API_KEY,
    fallbackModel: typeof model === 'string' && model !== '' ? model : null,
  }
}
