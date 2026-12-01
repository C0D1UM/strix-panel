import { Elysia } from 'elysia'
import { authPlugin } from '../../plugins/auth'
import { AvailableModelsResponse, ModelCatalogResponse } from './schema'
import { getAvailableModels, getModelCatalog } from './service'

const tags = ['Models']

export const modelsModule = new Elysia({ name: 'models' })
  .use(authPlugin)
  .get('/models', () => getAvailableModels(), {
    requireAuth: true,
    response: AvailableModelsResponse,
    detail: { tags, summary: 'Models a new scan can use, and the default' },
  })
  .get('/admin/models', () => getModelCatalog(), {
    requireRole: 'admin',
    response: ModelCatalogResponse,
    detail: { tags, summary: 'Every model with whether the worker has a key for it (admin)' },
  })
