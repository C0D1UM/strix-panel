import { jsonb, pgTable, text } from 'drizzle-orm/pg-core'
import { updatedAt } from './columns'

// State a process reports about itself, keyed by name (`llm`: what the worker can run). Unlike `setting`, nobody
// edits it from the UI.
export const runtimeState = pgTable('runtime_state', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedAt: updatedAt(),
})
