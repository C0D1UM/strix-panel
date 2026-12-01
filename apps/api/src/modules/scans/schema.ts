import {
  FINDING_SEVERITIES,
  MAX_SCAN_INSTRUCTION_LENGTH,
  MAX_SCAN_NAME_LENGTH,
  SCAN_EVENT_TYPES,
  SCAN_MODES,
  SCAN_STATUSES,
  SCAN_TARGETS_HARD_LIMIT,
  SCAN_TABS,
} from '@strix-panel/shared'
import { MAX_MODEL_ID_LENGTH } from '@strix-panel/shared/models'
import { t } from 'elysia'

const Timestamp = t.String({ format: 'date-time' })

export const ScanAgentSchema = t.Object({
  id: t.String(),
  name: t.String(),
  parentId: t.Nullable(t.String()),
  status: t.String(),
  error: t.Nullable(t.String()),
})

export const ScanOwner = t.Object({
  id: t.String(),
  name: t.String(),
  email: t.String(),
  removed: t.Boolean(),
})

export const ScanTargetSchema = t.Union([
  t.Object({ type: t.Literal('url'), value: t.String() }),
  t.Object({ type: t.Literal('file'), name: t.String() }),
])

export const ScanResponse = t.Object({
  id: t.String(),
  name: t.Nullable(t.String()),
  targets: t.Array(ScanTargetSchema),
  scanMode: t.UnionEnum(SCAN_MODES),
  // STRIX_LLM of the scan, and its display name.
  model: t.String(),
  modelLabel: t.String(),
  instruction: t.Nullable(t.String()),
  maxBudgetUsd: t.Nullable(t.Number()),
  status: t.UnionEnum(SCAN_STATUSES),
  runName: t.Nullable(t.String()),
  error: t.Nullable(t.String()),
  requests: t.Number(),
  inputTokens: t.Number(),
  outputTokens: t.Number(),
  cachedTokens: t.Number(),
  costUsd: t.Number(),
  findings: t.Object({
    critical: t.Number(),
    high: t.Number(),
    medium: t.Number(),
    low: t.Number(),
    info: t.Number(),
  }),
  hasReport: t.Boolean(),
  agents: t.Array(ScanAgentSchema),
  owner: ScanOwner,
  startedAt: t.Nullable(Timestamp),
  finishedAt: t.Nullable(Timestamp),
  createdAt: Timestamp,
  updatedAt: Timestamp,
})

export const CreateScanBody = t.Object({
  name: t.Optional(t.String({ maxLength: MAX_SCAN_NAME_LENGTH })),
  targets: t.Array(t.Union([t.String({ minLength: 1, maxLength: 2048 }), t.File()]), {
    minItems: 1,
    // The real limit is the scans.maxTargets setting, checked by the service.
    maxItems: SCAN_TARGETS_HARD_LIMIT,
    description:
      'In order: http(s) URLs and API spec files (.json, .yaml, .yml; OpenAPI, Swagger or Postman). Send multipart/form-data, repeating the targets field, when a file is included.',
  }),
  scanMode: t.UnionEnum(SCAN_MODES),
  model: t.Optional(
    t.String({
      maxLength: MAX_MODEL_ID_LENGTH,
      description: 'One of GET /api/v1/models; the default model when omitted.',
    }),
  ),
  instruction: t.Optional(t.String({ maxLength: MAX_SCAN_INSTRUCTION_LENGTH })),
  // Numeric: multipart sends every field as a string.
  maxBudgetUsd: t.Optional(t.Numeric({ exclusiveMinimum: 0, maximum: 100_000 })),
})

export const ScanIdParams = t.Object({ id: t.String({ format: 'uuid' }) })

export const ListScansQuery = t.Object({
  page: t.Optional(t.Integer({ minimum: 1, default: 1 })),
  pageSize: t.Optional(t.Integer({ minimum: 1, maximum: 100, default: 20 })),
  q: t.Optional(
    t.String({
      maxLength: 200,
      description: 'Matches the scan name, any target URL or file name, any case',
    }),
  ),
  // A Union of Literals, not UnionEnum: an optional UnionEnum query param defaults to its first value.
  tab: t.Optional(t.Union(SCAN_TABS.map((tab) => t.Literal(tab)))),
  ownerId: t.Optional(
    t.String({ format: 'uuid', description: 'Admins only; ignored for other users' }),
  ),
})

export const ScanListResponse = t.Object({
  items: t.Array(ScanResponse),
  page: t.Integer(),
  pageSize: t.Integer(),
  total: t.Integer({ description: 'Scans in the selected tab' }),
  counts: t.Object(
    {
      all: t.Integer(),
      active: t.Integer(),
      completed: t.Integer(),
      failed: t.Integer(),
      stopped: t.Integer(),
    },
    { description: 'Scans per tab, with the search and owner filters applied' },
  ),
})

export const ListEventsQuery = t.Object({ after: t.Optional(t.String({ format: 'uuid' })) })

export const ScanEventResponse = t.Object({
  id: t.String(),
  type: t.UnionEnum(SCAN_EVENT_TYPES),
  message: t.String(),
  data: t.Nullable(t.Record(t.String(), t.Unknown())),
  createdAt: Timestamp,
})

export const ScanFindingResponse = t.Object({
  id: t.String(),
  strixId: t.String(),
  title: t.String(),
  severity: t.UnionEnum(FINDING_SEVERITIES),
  target: t.Nullable(t.String()),
  endpoint: t.Nullable(t.String()),
  method: t.Nullable(t.String()),
  cve: t.Nullable(t.String()),
  cwe: t.Nullable(t.String()),
  confidence: t.Nullable(t.String()),
  cvss: t.Nullable(t.Number()),
  foundAt: Timestamp,
  report: t.Record(t.String(), t.Unknown()),
})

export const ErrorResponse = t.Object({
  error: t.Object({ code: t.String(), message: t.String() }),
})

export const ReportPdfResponse = t.Object({
  state: t.Union(
    [t.Literal('none'), t.Literal('pending'), t.Literal('ready'), t.Literal('failed')],
    { description: 'none: never requested, or the cached PDF expired. Request it again.' },
  ),
  error: t.Nullable(t.String()),
})
