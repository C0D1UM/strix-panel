import { getLlmRuntime } from '@strix-panel/db/runtime'
import {
  BUILT_IN_MODELS,
  effectiveModels,
  findProvider,
  isRunnable,
  LLM_PROVIDERS,
  modelDisplayName,
  modelStatus,
  type ModelStatus,
} from '@strix-panel/shared/models'
import { db } from '../../lib/db'
import { BadRequestError, ServiceUnavailableError } from '../../lib/errors'
import { getSettings } from '../settings/service'

// What new scans may use (enabled models whose provider can run, or the worker's STRIX_LLM while none are enabled)
// and the model preselected for them.
// `workerReady` is false until a worker has reported which keys it has: nothing is offered until then.
export async function getAvailableModels() {
  const [settings, { runtime, updatedAt }] = await Promise.all([getSettings(), getLlmRuntime(db)])
  if (updatedAt === null) return { models: [], defaultModel: null, workerReady: false }
  const { ids, defaultModel } = effectiveModels(settings.models, runtime)
  return {
    models: ids.map((id) => ({ id, label: modelDisplayName(id, settings.models.custom) })),
    defaultModel,
    workerReady: true,
  }
}

const workerNotReady = () =>
  new ServiceUnavailableError(
    'WORKER_NOT_READY',
    "The worker hasn't started yet. Try again in a moment.",
  )

// The model a new scan runs on: the one asked for, or the default.
export async function resolveNewScanModel(requested: string | undefined): Promise<string> {
  const { models, defaultModel, workerReady } = await getAvailableModels()
  if (!workerReady) throw workerNotReady()
  if (defaultModel === null) {
    throw new BadRequestError('NO_MODEL_AVAILABLE', 'No models are set up. Ask an admin.')
  }
  const model = requested ?? defaultModel
  if (!models.some((m) => m.id === model)) {
    throw new BadRequestError('MODEL_UNAVAILABLE', `${model} is not available for new scans`)
  }
  return model
}

// A resume keeps the scan's model, enabled or not, as long as the worker has a key for it.
export async function assertModelRunnable(model: string): Promise<void> {
  const { runtime, updatedAt } = await getLlmRuntime(db)
  if (updatedAt === null) throw workerNotReady()
  if (isRunnable(modelStatus(model, runtime))) return
  const provider = findProvider(model)
  throw new BadRequestError('MODEL_UNAVAILABLE', `No API key for ${provider?.label ?? model}`)
}

// Admin → Settings: every model with whether the worker can run it.
export async function getModelCatalog() {
  const [settings, { runtime, updatedAt }] = await Promise.all([getSettings(), getLlmRuntime(db)])
  const status = (id: string): ModelStatus => modelStatus(id, runtime)
  return {
    builtIn: BUILT_IN_MODELS.map((m) => ({
      id: m.id,
      label: m.label,
      providerLabel: findProvider(m.id)?.label ?? m.provider,
      recommended: m.recommended ?? false,
      status: status(m.id),
    })),
    custom: settings.models.custom.map((m) => ({
      id: m.id,
      label: m.label,
      providerLabel: findProvider(m.id)?.label ?? null,
      status: status(m.id),
    })),
    providers: LLM_PROVIDERS.map((p) => ({ id: p.id, label: p.label, envVars: [...p.envVars] })),
    fallbackModel: runtime.fallbackModel,
    workerSeenAt: updatedAt?.toISOString() ?? null,
  }
}
