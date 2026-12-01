import { describe, expect, test } from 'bun:test'
import { buildLlmEnv, llmRuntimeFromEnv } from '../src/strix/llm-env'

const SONNET = 'anthropic/claude-sonnet-5-5'
const AZURE = { AZURE_API_KEY: 'az', AZURE_API_BASE: 'https://x', AZURE_API_VERSION: 'v1' }

describe('buildLlmEnv', () => {
  test("passes the provider's own key and removes the others", () => {
    const result = buildLlmEnv(SONNET, {
      PATH: '/bin',
      ANTHROPIC_API_KEY: 'a',
      OPENAI_API_KEY: 'o',
      LLM_API_KEY: 'f',
      ...AZURE,
    })
    expect(result).toEqual({
      ok: true,
      env: { PATH: '/bin', STRIX_LLM: SONNET, LLM_API_KEY: 'a' },
    })
  })

  test("uses LLM_API_KEY for STRIX_LLM's provider when it has no key of its own", () => {
    const env = { LLM_API_KEY: 'f', OPENAI_API_KEY: 'o', STRIX_LLM: 'anthropic/claude-sonnet-5' }
    expect(buildLlmEnv(SONNET, env)).toEqual({
      ok: true,
      env: { STRIX_LLM: SONNET, LLM_API_KEY: 'f' },
    })
  })

  test("does not send LLM_API_KEY to another provider than STRIX_LLM's", () => {
    const env = { LLM_API_KEY: 'f', STRIX_LLM: 'openrouter/z-ai/glm-5.3' }
    expect(buildLlmEnv(SONNET, env)).toEqual({ ok: false, error: 'No API key for Anthropic' })
  })

  test('fails without any key', () => {
    expect(buildLlmEnv(SONNET, { OPENAI_API_KEY: 'o' })).toEqual({
      ok: false,
      error: 'No API key for Anthropic',
    })
  })

  test('Azure without all three AZURE_* fails even with LLM_API_KEY', () => {
    expect(
      buildLlmEnv('azure/dep', {
        AZURE_API_BASE: 'https://x',
        AZURE_API_VERSION: 'v1',
        LLM_API_KEY: 'f',
        STRIX_LLM: 'azure/dep',
      }),
    ).toEqual({ ok: false, error: 'No API key for Azure OpenAI' })
  })

  test('Azure gets its AZURE_* settings instead of LLM_API_KEY', () => {
    expect(buildLlmEnv('azure/dep', { ...AZURE, LLM_API_KEY: 'f', OPENAI_API_KEY: 'o' })).toEqual({
      ok: true,
      env: { STRIX_LLM: 'azure/dep', ...AZURE },
    })
  })

  test('an unknown provider gets STRIX_LLM and LLM_API_KEY as they are', () => {
    expect(
      buildLlmEnv('bedrock/x', { LLM_API_KEY: 'f', AWS_REGION: 'r', OPENAI_API_KEY: 'o' }),
    ).toEqual({
      ok: true,
      env: { STRIX_LLM: 'bedrock/x', LLM_API_KEY: 'f', AWS_REGION: 'r' },
    })
  })
})

test('llmRuntimeFromEnv', () => {
  expect(
    llmRuntimeFromEnv({ OPENROUTER_API_KEY: 'k', LLM_API_KEY: 'f', STRIX_LLM: 'openai/x' }),
  ).toEqual({ providers: ['openrouter'], hasFallbackKey: true, fallbackModel: 'openai/x' })
  expect(llmRuntimeFromEnv({ STRIX_LLM: '' })).toEqual({
    providers: [],
    hasFallbackKey: false,
    fallbackModel: null,
  })
})
