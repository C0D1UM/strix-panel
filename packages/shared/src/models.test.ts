import { describe, expect, test } from 'bun:test'
import {
  BUILT_IN_MODELS,
  checkModelId,
  checkModelSettings,
  configuredProviders,
  EMPTY_LLM_RUNTIME,
  effectiveModels,
  type LlmRuntime,
  modelDisplayName,
  modelStatus,
} from './models'

const rt = (patch: Partial<LlmRuntime> = {}): LlmRuntime => ({ ...EMPTY_LLM_RUNTIME, ...patch })
const SONNET = 'anthropic/claude-sonnet-5-5'
const OPUS = 'anthropic/claude-opus-5-5'
const GLM = 'openrouter/z-ai/glm-5.3'
const LUNA = 'openai/gpt-6-luna'

describe('catalog', () => {
  test('built-in ids are unique and valid', () => {
    const ids = BUILT_IN_MODELS.map((m) => m.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids.every(checkModelId)).toBe(true)
  })

  test('checkModelId', () => {
    expect(checkModelId('a/b')).toBe(true)
    expect(checkModelId('bedrock/us.anthropic.x')).toBe(true)
    expect(checkModelId('bad id')).toBe(false)
    expect(checkModelId('noprefix')).toBe(false)
    expect(checkModelId('/x')).toBe(false)
    expect(checkModelId(`a/${'x'.repeat(200)}`)).toBe(false)
  })
})

test('configuredProviders needs every var', () => {
  expect(
    configuredProviders({ ANTHROPIC_API_KEY: 'k', AZURE_API_KEY: 'k', AZURE_API_BASE: 'b' }),
  ).toEqual(['anthropic'])
  expect(configuredProviders({ OPENAI_API_KEY: '' })).toEqual([])
})

test('modelStatus', () => {
  expect(modelStatus(SONNET, rt({ providers: ['anthropic'] }))).toBe('ready')
  // LLM_API_KEY belongs to STRIX_LLM's provider, so it only counts for that provider.
  expect(
    modelStatus(SONNET, rt({ hasFallbackKey: true, fallbackModel: 'anthropic/claude-sonnet-5' })),
  ).toBe('fallback_key')
  expect(modelStatus(SONNET, rt({ hasFallbackKey: true, fallbackModel: GLM }))).toBe('no_key')
  expect(modelStatus(SONNET, rt({ hasFallbackKey: true }))).toBe('no_key')
  expect(modelStatus(SONNET, rt())).toBe('no_key')
  expect(modelStatus('bedrock/us.anthropic.claude-sonnet-5-5', rt())).toBe('unchecked')
  // Azure needs its endpoint and version too, so LLM_API_KEY alone can't run it.
  expect(modelStatus('azure/dep', rt({ hasFallbackKey: true, fallbackModel: 'azure/other' }))).toBe(
    'no_key',
  )
  expect(modelStatus('azure/dep', rt({ providers: ['azure'] }))).toBe('ready')
})

describe('effectiveModels', () => {
  test('falls back to STRIX_LLM when nothing is enabled', () => {
    const none = { enabled: [], custom: [], default: '' }
    expect(effectiveModels(none, rt({ fallbackModel: 'openai/x', hasFallbackKey: true }))).toEqual({
      ids: ['openai/x'],
      defaultModel: 'openai/x',
    })
    expect(effectiveModels(none, rt({ fallbackModel: 'openai/x', providers: ['openai'] }))).toEqual(
      { ids: ['openai/x'], defaultModel: 'openai/x' },
    )
    // A provider the panel doesn't know is not checked.
    expect(effectiveModels(none, rt({ fallbackModel: 'bedrock/x' }))).toEqual({
      ids: ['bedrock/x'],
      defaultModel: 'bedrock/x',
    })
  })

  test('does not offer STRIX_LLM when no key backs it', () => {
    expect(
      effectiveModels({ enabled: [], custom: [], default: '' }, rt({ fallbackModel: 'openai/x' })),
    ).toEqual({ ids: [], defaultModel: null })
    expect(effectiveModels({ enabled: [], custom: [], default: '' }, rt())).toEqual({
      ids: [],
      defaultModel: null,
    })
  })

  test('drops models that cannot run and moves the default', () => {
    const models = { enabled: [OPUS, GLM], custom: [], default: OPUS }
    expect(effectiveModels(models, rt({ providers: ['openrouter'] }))).toEqual({
      ids: [GLM],
      defaultModel: GLM,
    })
  })

  test('keeps the default when it can run', () => {
    const models = { enabled: [GLM, OPUS], custom: [], default: OPUS }
    const runtime = rt({ providers: ['openrouter'], hasFallbackKey: true, fallbackModel: SONNET })
    expect(effectiveModels(models, runtime)).toEqual({
      ids: [GLM, OPUS],
      defaultModel: OPUS,
    })
  })
})

test('checkModelSettings', () => {
  expect(checkModelSettings({ enabled: [LUNA], custom: [], default: LUNA })).toBeNull()
  expect(checkModelSettings({ enabled: [], custom: [], default: '' })).toBeNull()
  expect(checkModelSettings({ enabled: [LUNA], custom: [], default: '' })).not.toBeNull()
  expect(checkModelSettings({ enabled: [], custom: [], default: LUNA })).not.toBeNull()
  expect(
    checkModelSettings({ enabled: ['azure/dep'], custom: [], default: 'azure/dep' }),
  ).not.toBeNull()
  expect(
    checkModelSettings({
      enabled: ['azure/dep'],
      custom: [{ id: 'azure/dep', label: 'Azure GPT' }],
      default: 'azure/dep',
    }),
  ).toBeNull()
  expect(
    checkModelSettings({ enabled: [], custom: [{ id: 'bad id', label: 'x' }], default: '' }),
  ).not.toBeNull()
  expect(
    checkModelSettings({ enabled: [], custom: [{ id: LUNA, label: 'x' }], default: '' }),
  ).not.toBeNull()
  expect(
    checkModelSettings({
      enabled: [],
      custom: [
        { id: 'a/b', label: 'x' },
        { id: 'a/b', label: 'y' },
      ],
      default: '',
    }),
  ).not.toBeNull()
  expect(
    checkModelSettings({ enabled: [], custom: [{ id: 'a/b', label: ' ' }], default: '' }),
  ).not.toBeNull()
})

test('modelDisplayName', () => {
  expect(modelDisplayName(SONNET, [])).toBe('Claude Sonnet 5.5 (Anthropic)')
  expect(modelDisplayName('bedrock/x', [{ id: 'bedrock/x', label: 'My Claude' }])).toBe('My Claude')
  expect(modelDisplayName('azure/dep', [{ id: 'azure/dep', label: 'GPT' }])).toBe(
    'GPT (Azure OpenAI)',
  )
  expect(modelDisplayName('x/unknown', [])).toBe('x/unknown')
})
