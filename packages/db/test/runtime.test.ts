import { afterAll, beforeEach, expect, test } from 'bun:test'
import { EMPTY_LLM_RUNTIME } from '@strix-panel/shared/models'
import { createDb, schema } from '../src'
import { getLlmRuntime, setLlmRuntime } from '../src/runtime'

const { db, pool } = createDb(process.env.DATABASE_URL!)

afterAll(() => pool.end())
beforeEach(async () => {
  await db.delete(schema.runtimeState)
})

test('empty until a worker reports', async () => {
  expect(await getLlmRuntime(db)).toEqual({ runtime: EMPTY_LLM_RUNTIME, updatedAt: null })
})

test('the last report wins', async () => {
  await setLlmRuntime(db, { providers: ['openai'], hasFallbackKey: false, fallbackModel: null })
  const second = { providers: ['anthropic'], hasFallbackKey: true, fallbackModel: 'openai/x' }
  await setLlmRuntime(db, second)
  const got = await getLlmRuntime(db)
  expect(got.runtime).toEqual(second)
  expect(got.updatedAt).toBeInstanceOf(Date)
  expect(await db.select().from(schema.runtimeState)).toHaveLength(1)
})
