import { SCAN_TARGETS_HARD_LIMIT } from '@strix-panel/shared'
import { MAX_MODEL_ID_LENGTH, MAX_MODEL_LABEL_LENGTH } from '@strix-panel/shared/models'
import { t } from 'elysia'

const BudgetWindow = t.Union([
  t.Literal('week'),
  t.Literal('month'),
  t.Literal('year'),
  t.Literal('forever'),
])
// Same bounds as a user's budget (PATCH /admin/users/:id/budget).
const Usd = t.Number({ minimum: 0, maximum: 100_000 })
const ModelId = t.String({ minLength: 1, maxLength: MAX_MODEL_ID_LENGTH })
const CustomModel = t.Object(
  { id: ModelId, label: t.String({ minLength: 1, maxLength: MAX_MODEL_LABEL_LENGTH }) },
  { additionalProperties: false },
)

export const SettingsResponse = t.Object({
  auth: t.Object({
    registrationEnabled: t.Boolean(),
    autoApproveUsers: t.Boolean(),
  }),
  budget: t.Object({
    minToStartUsd: t.Number(),
    newUserLimitEnabled: t.Boolean(),
    newUserLimitUsd: t.Number(),
    newUserWindow: BudgetWindow,
  }),
  scans: t.Object({
    maxTargets: t.Integer(),
  }),
  models: t.Object({
    enabled: t.Array(t.String()),
    custom: t.Array(t.Object({ id: t.String(), label: t.String() })),
    default: t.String(),
  }),
})

// Every field is optional: send only what changed.
export const SettingsPatchBody = t.Object(
  {
    auth: t.Optional(
      t.Object(
        {
          registrationEnabled: t.Optional(t.Boolean()),
          autoApproveUsers: t.Optional(t.Boolean()),
        },
        { additionalProperties: false },
      ),
    ),
    budget: t.Optional(
      t.Object(
        {
          minToStartUsd: t.Optional(Usd),
          newUserLimitEnabled: t.Optional(t.Boolean()),
          newUserLimitUsd: t.Optional(Usd),
          newUserWindow: t.Optional(BudgetWindow),
        },
        { additionalProperties: false },
      ),
    ),
    scans: t.Optional(
      t.Object(
        {
          maxTargets: t.Optional(t.Integer({ minimum: 1, maximum: SCAN_TARGETS_HARD_LIMIT })),
        },
        { additionalProperties: false },
      ),
    ),
    // Checked as a whole after merging with the stored values (checkModelSettings).
    models: t.Optional(
      t.Object(
        {
          enabled: t.Optional(t.Array(ModelId, { maxItems: 100 })),
          custom: t.Optional(t.Array(CustomModel, { maxItems: 100 })),
          default: t.Optional(t.String({ maxLength: MAX_MODEL_ID_LENGTH })),
        },
        { additionalProperties: false },
      ),
    ),
  },
  { additionalProperties: false },
)
