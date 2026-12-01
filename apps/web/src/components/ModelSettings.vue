<script setup lang="ts">
import {
  BUILT_IN_MODELS,
  checkModelId,
  findProvider,
  MAX_MODEL_LABEL_LENGTH,
  type ModelSettings,
  type ModelStatus,
} from '@strix-panel/shared/models'
import { computed, ref } from 'vue'
import type { ModelCatalog } from '../lib/models'
import AppButton from './ui/AppButton.vue'
import AppSwitch from './ui/AppSwitch.vue'

const props = defineProps<{ catalog: ModelCatalog | null }>()
const models = defineModel<ModelSettings>({ required: true })

const STATUS_LABELS: Record<Exclude<ModelStatus, 'unchecked'>, string> = {
  ready: 'Key set',
  fallback_key: 'Fallback key set',
  no_key: 'No key',
}
const STATUS_STYLES: Record<Exclude<ModelStatus, 'unchecked'>, string> = {
  ready: 'border-success text-success',
  fallback_key: 'border-warning text-warning',
  no_key: 'border-danger text-danger',
}

const inputClass =
  'block h-10 w-full rounded-md border border-line bg-surface-raised px-3 text-sm focus:border-accent focus:outline-none'

function statusOf(id: string): ModelStatus | null {
  const known = [...(props.catalog?.builtIn ?? []), ...(props.catalog?.custom ?? [])].find(
    (m) => m.id === id,
  )
  // Added but not saved yet: its status shows after saving.
  return known?.status ?? null
}

const enabled = (id: string) => models.value.enabled.includes(id)

// Keeps the default valid: the first enabled model becomes it, and disabling it moves it to the next one.
function withEnabled(current: ModelSettings, id: string, on: boolean): ModelSettings {
  const list = current.enabled.filter((m) => m !== id)
  if (on) list.push(id)
  const keep = list.includes(current.default)
  return { ...current, enabled: list, default: keep ? current.default : (list[0] ?? '') }
}

// One assignment per change: the v-model value only updates after the parent re-renders.
function setEnabled(id: string, on: boolean) {
  models.value = withEnabled(models.value, id, on)
}

function setDefault(id: string) {
  models.value = { ...models.value, default: id }
}

const newId = ref('')
const newLabel = ref('')
const addError = ref<string | null>(null)

function addCustom() {
  const id = newId.value.trim()
  const label = newLabel.value.trim()
  if (!checkModelId(id)) {
    addError.value = 'Enter the model as <provider>/<model>, for example azure/my-deployment'
    return
  }
  if (BUILT_IN_MODELS.some((m) => m.id === id) || models.value.custom.some((m) => m.id === id)) {
    addError.value = `${id} is already listed`
    return
  }
  if (label.length === 0) {
    addError.value = 'Give the model a name'
    return
  }
  addError.value = null
  // A model added here is meant to be used, so it starts enabled.
  models.value = withEnabled(
    { ...models.value, custom: [...models.value.custom, { id, label }] },
    id,
    true,
  )
  newId.value = ''
  newLabel.value = ''
}

function removeCustom(id: string) {
  models.value = withEnabled(
    { ...models.value, custom: models.value.custom.filter((m) => m.id !== id) },
    id,
    false,
  )
}

const rows = computed(() => [
  ...BUILT_IN_MODELS.map((m) => ({
    id: m.id,
    label: m.label,
    provider: findProvider(m.id)?.label ?? m.provider,
    recommended: m.recommended ?? false,
    custom: false,
  })),
  ...models.value.custom.map((m) => ({
    id: m.id,
    label: m.label,
    provider: findProvider(m.id)?.label ?? null,
    recommended: false,
    custom: true,
  })),
])
</script>

<template>
  <div class="mt-4 divide-y divide-line rounded-lg border border-line bg-surface-raised">
    <p
      v-if="models.enabled.length === 0 && catalog?.fallbackModel"
      data-testid="fallback-note"
      class="flex gap-2 p-5 text-sm text-fg-muted"
    >
      <span class="icon-[lucide--info] mt-0.5 size-4 shrink-0" aria-hidden="true" />
      Scans use {{ catalog.fallbackModel }} from the worker's STRIX_LLM until you enable a model.
    </p>

    <ul>
      <li
        v-for="row in rows"
        :key="row.id"
        data-testid="model-row"
        :data-model="row.id"
        class="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-5 py-3 last:border-b-0"
      >
        <AppSwitch
          :id="`model-${row.id}`"
          :model-value="enabled(row.id)"
          :aria-label="`Enable ${row.label}`"
          @update:model-value="setEnabled(row.id, $event)"
        />
        <div class="min-w-0 flex-1">
          <label :for="`model-${row.id}`" class="text-sm font-medium">
            {{ row.label }}
            <span v-if="row.provider" class="font-normal text-fg-muted">· {{ row.provider }}</span>
          </label>
          <p class="truncate font-mono text-xs text-fg-muted">{{ row.id }}</p>
        </div>
        <span
          v-if="row.recommended"
          class="inline-flex items-center rounded-full border border-accent px-2 py-0.5 text-xs font-medium text-accent"
        >
          Recommended
        </span>
        <span
          v-if="statusOf(row.id) && statusOf(row.id) !== 'unchecked'"
          data-testid="model-status"
          class="inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap"
          :class="STATUS_STYLES[statusOf(row.id) as keyof typeof STATUS_STYLES]"
        >
          {{ STATUS_LABELS[statusOf(row.id) as keyof typeof STATUS_LABELS] }}
        </span>
        <label
          v-if="enabled(row.id)"
          class="flex items-center gap-1.5 text-sm text-fg-muted"
          data-testid="model-default"
        >
          <input
            type="radio"
            name="default-model"
            :value="row.id"
            :checked="models.default === row.id"
            class="accent-accent"
            @change="setDefault(row.id)"
          />
          Default
        </label>
        <AppButton
          v-if="row.custom"
          variant="ghost"
          :aria-label="`Remove ${row.label}`"
          data-testid="remove-model"
          @click="removeCustom(row.id)"
        >
          <span class="icon-[lucide--trash-2] size-4" aria-hidden="true" />
        </AppButton>
      </li>
    </ul>

    <form class="p-5" data-testid="add-model" @submit.prevent="addCustom">
      <p class="text-sm font-medium">Add a model</p>
      <p class="mt-1 text-sm text-fg-muted">
        Any model Strix supports, as &lt;provider&gt;/&lt;model&gt;. For Azure OpenAI, use
        azure/&lt;deployment name&gt;.
      </p>
      <div class="mt-3 grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
        <input
          v-model="newId"
          data-testid="new-model-id"
          placeholder="openrouter/vendor/model"
          aria-label="Model"
          :class="inputClass"
        />
        <input
          v-model="newLabel"
          data-testid="new-model-label"
          placeholder="Name shown to users"
          aria-label="Name"
          :maxlength="MAX_MODEL_LABEL_LENGTH"
          :class="inputClass"
        />
        <AppButton type="submit" variant="secondary">Add</AppButton>
      </div>
      <p v-if="addError" data-testid="add-model-error" class="mt-2 text-sm text-danger">
        {{ addError }}
      </p>
    </form>

    <div class="p-5 text-sm text-fg-muted">
      <p>
        API keys are set in the worker's environment, one per provider. LLM_API_KEY counts only for
        the provider of the worker's STRIX_LLM model, and never for Azure OpenAI. Restart the worker
        after changing them.
      </p>
      <ul class="mt-2 space-y-0.5">
        <li v-for="provider in catalog?.providers ?? []" :key="provider.id">
          {{ provider.label }}:
          <code class="font-mono text-xs">{{ provider.envVars.join(', ') }}</code>
        </li>
      </ul>
      <p class="mt-2">
        Budgets need Strix to know the model's price. For models it can't price, cost shows as $0.
      </p>
    </div>
  </div>
</template>
