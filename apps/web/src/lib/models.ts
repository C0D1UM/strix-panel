import type { api } from './api'

// Admin → Settings: every model with whether the worker has a key for it.
export type ModelCatalog = NonNullable<Awaited<ReturnType<typeof api.v1.admin.models.get>>['data']>
