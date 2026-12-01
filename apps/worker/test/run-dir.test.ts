import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readRunState } from '../src/strix/run-dir'

let runDir: string

beforeEach(async () => {
  runDir = join(await mkdtemp(join(tmpdir(), 'run-dir-test-')), 'example_1234')
})

afterEach(async () => {
  await rm(join(runDir, '..'), { recursive: true, force: true })
})

const writeUsage = (usage: Record<string, unknown>) =>
  Bun.write(join(runDir, 'run.json'), JSON.stringify({ status: 'running', llm_usage: usage }))

describe('readRunState usage', () => {
  test('reads cached tokens from Strix 1.8 list-shaped input_tokens_details', async () => {
    await writeUsage({
      requests: 2,
      input_tokens: 1200,
      output_tokens: 300,
      input_tokens_details: [
        { cache_write_tokens: 0, cached_tokens: 200 },
        { cache_write_tokens: 0, cached_tokens: 50 },
      ],
      cost: 0.5,
    })
    const state = await readRunState(runDir)
    expect(state?.run.usage).toEqual({
      requests: 2,
      inputTokens: 1200,
      outputTokens: 300,
      cachedTokens: 250,
      cost: 0.5,
    })
  })

  test('reads cached tokens from object-shaped input_tokens_details', async () => {
    await writeUsage({ input_tokens_details: { cached_tokens: 40 } })
    expect((await readRunState(runDir))?.run.usage.cachedTokens).toBe(40)
  })

  test('falls back to top-level cached_tokens', async () => {
    await writeUsage({ cached_tokens: 7 })
    expect((await readRunState(runDir))?.run.usage.cachedTokens).toBe(7)
  })
})
