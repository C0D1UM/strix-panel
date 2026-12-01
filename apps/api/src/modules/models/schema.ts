import { MODEL_STATUSES } from '@strix-panel/shared/models'
import { t } from 'elysia'

const ModelStatus = t.UnionEnum(MODEL_STATUSES)

export const AvailableModelsResponse = t.Object({
  models: t.Array(t.Object({ id: t.String(), label: t.String() })),
  defaultModel: t.Nullable(t.String()),
  // False until a worker has started and reported which keys it has.
  workerReady: t.Boolean(),
})

export const ModelCatalogResponse = t.Object({
  builtIn: t.Array(
    t.Object({
      id: t.String(),
      label: t.String(),
      providerLabel: t.String(),
      recommended: t.Boolean(),
      status: ModelStatus,
    }),
  ),
  custom: t.Array(
    t.Object({
      id: t.String(),
      label: t.String(),
      providerLabel: t.Nullable(t.String()),
      status: ModelStatus,
    }),
  ),
  providers: t.Array(t.Object({ id: t.String(), label: t.String(), envVars: t.Array(t.String()) })),
  // STRIX_LLM of the worker: what scans use while no model is enabled.
  fallbackModel: t.Nullable(t.String()),
  // When a worker last reported its providers; null if none has started yet.
  workerSeenAt: t.Nullable(t.String({ format: 'date-time' })),
})
