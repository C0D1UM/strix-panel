import { schema } from '@strix-panel/db'
import { setLlmRuntime } from '@strix-panel/db/runtime'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { db } from '../src/lib/db'
import { updateSettings } from '../src/modules/settings/service'
import { clearModels, GLM, request, signUp } from './helpers'

const OPUS = 'anthropic/claude-opus-5-5'
let admin: string
let alice: string

beforeEach(async () => {
  await db.delete(schema.user)
  await clearModels()
  admin = (await signUp('admin@example.com')).cookie
  alice = (await signUp('alice@example.com')).cookie
})
afterEach(clearModels)

const get = async (path: string, cookie: string) => {
  const res = await request(path, { headers: { cookie } })
  return { res, body: (await res.json()) as Record<string, unknown> }
}

describe('GET /api/v1/models', () => {
  test('lists enabled models the worker can run', async () => {
    await setLlmRuntime(db, {
      providers: ['openrouter'],
      hasFallbackKey: false,
      fallbackModel: null,
    })
    await updateSettings({ models: { enabled: [OPUS, GLM], default: OPUS } }, null)
    const { res, body } = await get('/api/v1/models', alice)
    expect(res.status).toBe(200)
    expect(body).toEqual({
      models: [{ id: GLM, label: 'GLM-5.3 (OpenRouter)' }],
      defaultModel: GLM,
      workerReady: true,
    })
  })

  test('says when no worker has reported yet', async () => {
    await updateSettings({ models: { enabled: [GLM], default: GLM } }, null)
    const { body } = await get('/api/v1/models', alice)
    expect(body).toEqual({ models: [], defaultModel: null, workerReady: false })
  })

  test('needs a session', async () => {
    expect((await request('/api/v1/models')).status).toBe(401)
  })
})

describe('GET /api/v1/admin/models', () => {
  test('shows each model with its key status', async () => {
    await setLlmRuntime(db, {
      providers: ['openrouter'],
      hasFallbackKey: true,
      fallbackModel: 'anthropic/claude-sonnet-5',
    })
    await updateSettings(
      {
        models: {
          enabled: ['bedrock/x'],
          custom: [{ id: 'bedrock/x', label: 'My model' }],
          default: 'bedrock/x',
        },
      },
      null,
    )
    const { res, body } = await get('/api/v1/admin/models', admin)
    expect(res.status).toBe(200)
    const builtIn = body.builtIn as { id: string; status: string; recommended: boolean }[]
    expect(builtIn.find((m) => m.id === GLM)).toMatchObject({ status: 'ready', recommended: true })
    expect(builtIn.find((m) => m.id === OPUS)?.status).toBe('fallback_key')
    // The fallback key belongs to STRIX_LLM's provider (Anthropic), not OpenAI.
    expect(builtIn.find((m) => m.id === 'openai/gpt-6-luna')?.status).toBe('no_key')
    expect(body.custom).toEqual([
      { id: 'bedrock/x', label: 'My model', providerLabel: null, status: 'unchecked' },
    ])
    expect(body.fallbackModel).toBe('anthropic/claude-sonnet-5')
    expect(typeof body.workerSeenAt).toBe('string')
  })

  test('no key without a provider key or the fallback key', async () => {
    await setLlmRuntime(db, { providers: [], hasFallbackKey: false, fallbackModel: null })
    const { body } = await get('/api/v1/admin/models', admin)
    const builtIn = body.builtIn as { id: string; status: string }[]
    expect(builtIn.find((m) => m.id === OPUS)?.status).toBe('no_key')
  })

  test('admins only', async () => {
    expect((await get('/api/v1/admin/models', alice)).res.status).toBe(403)
  })
})
