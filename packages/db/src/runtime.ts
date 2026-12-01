// What the worker can run, written by the worker at startup and read by the API. Names and flags only, never keys.
import { EMPTY_LLM_RUNTIME, type LlmRuntime } from '@strix-panel/shared/models'
import { eq, sql } from 'drizzle-orm'
import type { Database } from './index'
import { runtimeState } from './schema'

const LLM_KEY = 'llm'

// `updatedAt` is null when no worker has reported yet.
export async function getLlmRuntime(
  db: Database,
): Promise<{ runtime: LlmRuntime; updatedAt: Date | null }> {
  const [row] = await db.select().from(runtimeState).where(eq(runtimeState.key, LLM_KEY)).limit(1)
  if (!row) return { runtime: EMPTY_LLM_RUNTIME, updatedAt: null }
  return {
    runtime: { ...EMPTY_LLM_RUNTIME, ...(row.value as Partial<LlmRuntime>) },
    updatedAt: row.updatedAt,
  }
}

export async function setLlmRuntime(db: Database, runtime: LlmRuntime): Promise<void> {
  await db
    .insert(runtimeState)
    .values({ key: LLM_KEY, value: runtime })
    .onConflictDoUpdate({
      target: runtimeState.key,
      set: { value: sql`excluded.value`, updatedAt: sql`now()` },
    })
}
