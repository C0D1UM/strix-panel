import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { useToast } from '../src/composables/useToast'
import AdminSettingsPage from '../src/pages/AdminSettingsPage.vue'
import { session } from '../src/lib/session'

const get = vi.fn()
const patch = vi.fn()
const catalogGet = vi.fn()
vi.mock('../src/lib/api', () => ({
  api: {
    v1: {
      admin: {
        settings: { get: () => get(), patch: (body: unknown) => patch(body) },
        models: { get: () => catalogGet() },
      },
    },
  },
}))
vi.mock('../src/lib/public-config', () => ({ reloadPublicConfig: vi.fn() }))

const saved = {
  auth: { registrationEnabled: true, autoApproveUsers: true },
  budget: {
    minToStartUsd: 3,
    newUserLimitEnabled: false,
    newUserLimitUsd: 10,
    newUserWindow: 'month',
  },
  scans: { maxTargets: 3 },
  models: { enabled: [] as string[], custom: [] as { id: string; label: string }[], default: '' },
}
const GLM = 'openrouter/z-ai/glm-5.3'
const OPUS = 'anthropic/claude-opus-5-5'
const catalog = {
  builtIn: [
    { id: GLM, label: 'GLM-5.3', providerLabel: 'OpenRouter', recommended: true, status: 'ready' },
    {
      id: OPUS,
      label: 'Claude Opus 5.5',
      providerLabel: 'Anthropic',
      recommended: false,
      status: 'fallback_key',
    },
    {
      id: 'openai/gpt-6-luna',
      label: 'GPT-6 Luna',
      providerLabel: 'OpenAI',
      recommended: false,
      status: 'no_key',
    },
  ],
  custom: [],
  providers: [{ id: 'openrouter', label: 'OpenRouter', envVars: ['OPENROUTER_API_KEY'] }],
  fallbackModel: 'openai/legacy',
  workerSeenAt: '2026-12-01T00:00:00.000Z',
}
const Empty = { template: '<div />' }
const router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/admin/settings', name: 'admin-settings', component: AdminSettingsPage },
    { path: '/dashboard', name: 'dashboard', component: Empty },
  ],
})

beforeEach(async () => {
  session.value = { user: { id: 'me' } } as unknown as typeof session.value
  get.mockResolvedValue({ data: structuredClone(saved), error: null })
  catalogGet.mockResolvedValue({ data: structuredClone(catalog), error: null })
  patch.mockReset()
  await router.push('/admin/settings')
})
afterEach(() => {
  useToast().toasts.value = []
})

// Mounted through the router so onBeforeRouteLeave applies.
const mountPage = async () => {
  const wrapper = mount(
    { template: '<RouterView />' },
    {
      global: { plugins: [router] },
      attachTo: document.body,
    },
  )
  await flushPromises()
  return wrapper
}
type Wrapper = Awaited<ReturnType<typeof mountPage>>
// The settings switches, not the per-model ones.
const switches = (w: Wrapper) =>
  w.findAll('[role="switch"]').filter((s) => !s.attributes('id')?.startsWith('model-'))
const saveBar = (w: Wrapper) => w.find('[data-testid="save-bar"]')

test('shows the sign-up section in the outline and the saved values', async () => {
  const wrapper = await mountPage()
  const outline = wrapper.get('nav[aria-label="On this page"]').text()
  expect(outline).toContain('Sign-up')
  expect(outline).toContain('Budgets')
  expect(outline).toContain('Scans')
  expect((wrapper.get('[data-testid="max-targets"]').element as HTMLInputElement).value).toBe('3')
  expect(switches(wrapper).map((s) => s.attributes('aria-checked'))).toEqual([
    'true',
    'true',
    'false',
  ])
  expect(wrapper.find('[data-testid="new-user-limit-fields"]').exists()).toBe(false)
  expect((wrapper.get('[data-testid="min-to-start"]').element as HTMLInputElement).value).toBe('3')
  expect(saveBar(wrapper).exists()).toBe(false)
  wrapper.unmount()
})

test('discard restores the saved values', async () => {
  const wrapper = await mountPage()
  await switches(wrapper)[0]!.trigger('click')
  expect(saveBar(wrapper).exists()).toBe(true)
  await wrapper.get('[data-testid="discard"]').trigger('click')
  expect(saveBar(wrapper).exists()).toBe(false)
  expect(switches(wrapper)[0]!.attributes('aria-checked')).toBe('true')
  wrapper.unmount()
})

test('save sends only the changed fields', async () => {
  patch.mockResolvedValue({
    data: { ...saved, auth: { registrationEnabled: true, autoApproveUsers: false } },
    error: null,
  })
  const wrapper = await mountPage()
  await switches(wrapper)[1]!.trigger('click')
  await wrapper.get('[data-testid="save"]').trigger('click')
  await flushPromises()
  expect(patch).toHaveBeenCalledWith({ auth: { autoApproveUsers: false } })
  expect(saveBar(wrapper).exists()).toBe(false)
  expect(useToast().toasts.value.at(-1)).toMatchObject({
    message: 'Settings saved.',
    tone: 'success',
  })
  wrapper.unmount()
})

test('limiting new users shows the amount and period, and saves them', async () => {
  patch.mockImplementation(async (body: { budget: object }) => ({
    data: { ...saved, budget: { ...saved.budget, ...body.budget } },
    error: null,
  }))
  const wrapper = await mountPage()
  await switches(wrapper)[2]!.trigger('click')
  expect(wrapper.find('[data-testid="new-user-limit-fields"]').exists()).toBe(true)
  await wrapper.get('[data-testid="new-user-limit-amount"]').setValue('25')
  await wrapper.get('[data-testid="new-user-limit-window"]').setValue('week')
  await wrapper.get('[data-testid="save"]').trigger('click')
  await flushPromises()
  expect(patch).toHaveBeenCalledWith({
    budget: { newUserLimitEnabled: true, newUserLimitUsd: 25, newUserWindow: 'week' },
  })
  expect(saveBar(wrapper).exists()).toBe(false)
  wrapper.unmount()
})

test('an invalid amount blocks saving', async () => {
  const wrapper = await mountPage()
  await wrapper.get('[data-testid="min-to-start"]').setValue('')
  expect(wrapper.text()).toContain('Enter an amount')
  expect(wrapper.get('[data-testid="save"]').attributes('disabled')).toBeDefined()
  await wrapper.get('[data-testid="min-to-start"]').setValue('1.234')
  expect(wrapper.text()).toContain('Use whole cents')
  await wrapper.get('[data-testid="save"]').trigger('click')
  expect(patch).not.toHaveBeenCalled()
  wrapper.unmount()
})

test('saves the max targets per scan, and blocks values outside 1 to 20', async () => {
  patch.mockResolvedValue({
    data: { ...structuredClone(saved), scans: { maxTargets: 10 } },
    error: null,
  })
  const wrapper = await mountPage()
  const input = wrapper.get('[data-testid="max-targets"]')
  for (const bad of ['0', '21', '2.5', '']) {
    await input.setValue(bad)
    expect(wrapper.find('[data-testid="max-targets-error"]').text()).toBe(
      'Enter a whole number from 1 to 20',
    )
    expect(wrapper.get('[data-testid="save"]').attributes('disabled')).toBeDefined()
  }
  await input.setValue('10')
  expect(wrapper.find('[data-testid="max-targets-error"]').exists()).toBe(false)
  await wrapper.get('[data-testid="save"]').trigger('click')
  await flushPromises()
  expect(patch).toHaveBeenCalledWith({ scans: { maxTargets: 10 } })
  wrapper.unmount()
})

test('warns when the default limit is below the minimum to start', async () => {
  const wrapper = await mountPage()
  await switches(wrapper)[2]!.trigger('click')
  await wrapper.get('[data-testid="new-user-limit-amount"]').setValue('2')
  expect(wrapper.get('[data-testid="limit-below-minimum"]').text()).toContain('$3.00 minimum')
  wrapper.unmount()
})

test('a failed save keeps the changes and shows an error', async () => {
  patch.mockResolvedValue({ data: null, error: { status: 500 } })
  const wrapper = await mountPage()
  await switches(wrapper)[0]!.trigger('click')
  await wrapper.get('[data-testid="save"]').trigger('click')
  await flushPromises()
  expect(saveBar(wrapper).exists()).toBe(true)
  expect(useToast().toasts.value.at(-1)?.tone).toBe('error')
  wrapper.unmount()
})

test('leaving with unsaved changes asks first', async () => {
  const wrapper = await mountPage()
  await switches(wrapper)[0]!.trigger('click')
  await router.push('/dashboard')
  await flushPromises()
  expect(router.currentRoute.value.name).toBe('admin-settings')
  expect(document.body.textContent).toContain('Discard unsaved changes?')
  wrapper.unmount()
})

test('signing out with unsaved changes goes to the login page without asking', async () => {
  const wrapper = await mountPage()
  await switches(wrapper)[0]!.trigger('click')
  session.value = null
  await router.push('/dashboard')
  await flushPromises()
  expect(router.currentRoute.value.name).toBe('dashboard')
  expect(document.body.textContent).not.toContain('Discard unsaved changes?')
  wrapper.unmount()
})

test('a failed load shows an inline error', async () => {
  get.mockResolvedValue({ data: null, error: { status: 500 } })
  const wrapper = await mountPage()
  expect(wrapper.get('[role="alert"]').text()).toBe('Could not load settings.')
  wrapper.unmount()
})

const modelRow = (w: Wrapper, id: string) => w.find(`[data-testid="model-row"][data-model="${id}"]`)

test('models: shows key status per model and the fallback note', async () => {
  const w = await mountPage()
  expect(modelRow(w, GLM).find('[data-testid="model-status"]').text()).toBe('Key set')
  expect(modelRow(w, OPUS).find('[data-testid="model-status"]').text()).toBe('Fallback key set')
  expect(modelRow(w, 'openai/gpt-6-luna').find('[data-testid="model-status"]').text()).toBe(
    'No key',
  )
  expect(w.find('[data-testid="fallback-note"]').text()).toBe(
    "Scans use openai/legacy from the worker's STRIX_LLM until you enable a model.",
  )
  w.unmount()
})

test('models: enabling sets the default, and disabling the default moves it', async () => {
  patch.mockImplementation(async (body: { models: unknown }) => ({
    data: {
      ...structuredClone(saved),
      models: { ...saved.models, ...JSON.parse(JSON.stringify(body.models)) },
    },
    error: null,
  }))
  const w = await mountPage()
  await modelRow(w, GLM).find('[role="switch"]').trigger('click')
  await modelRow(w, OPUS).find('[role="switch"]').trigger('click')
  expect(w.find('[data-testid="fallback-note"]').exists()).toBe(false)
  await modelRow(w, GLM).find('[role="switch"]').trigger('click')
  await w.find('[data-testid="save"]').trigger('click')
  await flushPromises()
  expect(patch).toHaveBeenCalledWith({ models: { enabled: [OPUS], default: OPUS } })
  w.unmount()
})

test('models: adds and removes a custom model', async () => {
  const w = await mountPage()
  await w.find('[data-testid="new-model-id"]').setValue('bad id')
  await w.find('[data-testid="add-model"]').trigger('submit')
  expect(w.find('[data-testid="add-model-error"]').exists()).toBe(true)
  await w.find('[data-testid="new-model-id"]').setValue('azure/my-dep')
  await w.find('[data-testid="new-model-label"]').setValue('Azure GPT')
  await w.find('[data-testid="add-model"]').trigger('submit')
  const row = modelRow(w, 'azure/my-dep')
  expect(row.text()).toContain('Azure GPT')
  expect(row.find('[role="switch"]').attributes('aria-checked')).toBe('true')
  await row.find('[data-testid="remove-model"]').trigger('click')
  expect(modelRow(w, 'azure/my-dep').exists()).toBe(false)
  expect(saveBar(w).exists()).toBe(false)
  w.unmount()
})
