import { schema } from '@strix-panel/db'
import { setLlmRuntime } from '@strix-panel/db/runtime'
import { EMPTY_LLM_RUNTIME, findProvider, type LlmRuntime } from '@strix-panel/shared/models'
import { app } from '../src/app'
import { db } from '../src/lib/db'
import { updateSettings } from '../src/modules/settings/service'

export const ORIGIN = 'http://localhost:5173'

export function request(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers)
  headers.set('origin', ORIGIN)
  if (typeof init.body === 'string') headers.set('content-type', 'application/json')
  return app.handle(new Request(`${ORIGIN}${path}`, { ...init, headers }))
}

export async function signUp(email: string) {
  const res = await request('/api/auth/sign-up/email', {
    method: 'POST',
    body: JSON.stringify({ email, password: 'correct-horse-battery', name: email.split('@')[0] }),
  })
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ')
  return { res, cookie }
}

export const GLM = 'openrouter/z-ai/glm-5.3'

// Enables `model` as the only (default) model and reports its provider's key as set, as a worker would.
export async function setupModels(model = GLM, runtime: Partial<LlmRuntime> = {}) {
  const provider = findProvider(model)?.id
  await setLlmRuntime(db, {
    ...EMPTY_LLM_RUNTIME,
    providers: provider ? [provider] : [],
    ...runtime,
  })
  await updateSettings({ models: { enabled: [model], custom: [], default: model } }, null)
}

// Test files share one database: don't leak models into the next file.
export async function clearModels() {
  await db.delete(schema.runtimeState)
  await db.delete(schema.setting)
}
