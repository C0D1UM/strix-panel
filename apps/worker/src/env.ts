import { Type } from '@sinclair/typebox'
import { devDatabaseUrl } from '@strix-panel/db'
import {
  DEFAULT_REPORT_DIR,
  DEFAULT_STRIX_TMP_DIR,
  DEFAULT_UPLOAD_DIR,
  parseEnv,
} from '@strix-panel/shared/env'

const schema = Type.Object({
  NODE_ENV: Type.String({ default: 'development' }),
  // Port of the dev Postgres (compose.dev.yaml); only used to build the development DATABASE_URL.
  DB_PORT: Type.Number({ default: 5432 }),
  DATABASE_URL: Type.String({ minLength: 1 }),
  WORKER_CONCURRENCY: Type.Integer({ minimum: 1, default: 1 }),
  WORKER_HEALTH_PORT: Type.Number({ default: 3001 }),
  // Passed through to the Strix CLI with the rest of the environment.
  STRIX_LLM: Type.String({ default: '' }),
  LLM_API_KEY: Type.String({ default: '' }),
  // Optional key per provider (LLM_PROVIDERS in @strix-panel/shared/models). Each scan gets only its model's key, as
  // LLM_API_KEY; LLM_API_KEY above is the fallback for providers without one, and STRIX_LLM the model used while no
  // model is enabled on Admin → Settings.
  OPENAI_API_KEY: Type.String({ default: '' }),
  ANTHROPIC_API_KEY: Type.String({ default: '' }),
  OPENROUTER_API_KEY: Type.String({ default: '' }),
  AI_GATEWAY_API_KEY: Type.String({ default: '' }),
  DEEPSEEK_API_KEY: Type.String({ default: '' }),
  MOONSHOT_API_KEY: Type.String({ default: '' }),
  AZURE_API_KEY: Type.String({ default: '' }),
  AZURE_API_BASE: Type.String({ default: '' }),
  AZURE_API_VERSION: Type.String({ default: '' }),
  // Strix executable. Development uses the one on PATH; the worker image installs it with uv.
  STRIX_BIN: Type.String({ default: 'strix' }),
  // Each scan runs in its own directory below this one, so its strix_runs/ holds exactly one run.
  STRIX_WORK_DIR: Type.String({ default: 'strix_runs' }),
  STRIX_POLL_INTERVAL_MS: Type.Integer({ minimum: 100, default: 2000 }),
  // Python interpreter of the Strix install, used to render PDF reports with Strix's own renderer. Empty turns PDF
  // reports off (a binary install of Strix has no Python to call). The worker image sets it.
  STRIX_PYTHON: Type.String({ default: '' }),
  // Rendered PDFs, read back by the API. Must be the same directory as the API's REPORT_DIR.
  REPORT_DIR: Type.String({ default: DEFAULT_REPORT_DIR }),
  // Uploaded spec files, written by the API. Must be the same directory as the API's UPLOAD_DIR.
  UPLOAD_DIR: Type.String({ default: DEFAULT_UPLOAD_DIR }),
  // TMPDIR for Strix. It bind-mounts spec files staged here into its sandbox, so the Docker daemon must see this path
  // at the same location: under $HOME in development (Colima), a same-path host bind in production.
  STRIX_TMP_DIR: Type.String({ default: DEFAULT_STRIX_TMP_DIR }),
})

// Runs with no .env in development; production must set DATABASE_URL.
export function loadEnv(source: Record<string, string | undefined> = process.env) {
  const production = source.NODE_ENV === 'production'
  const defaults: Record<string, string> = production
    ? {}
    : { DATABASE_URL: devDatabaseUrl(source.DB_PORT || 5432) }
  return parseEnv(schema, source, defaults)
}

export const env = loadEnv()
