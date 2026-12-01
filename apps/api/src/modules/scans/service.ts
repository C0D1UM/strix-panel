import { schema } from '@strix-panel/db'
import { notifyScanUpdate } from '@strix-panel/db/notify'
import {
  enqueueReport,
  enqueueScan,
  getReportJob,
  releaseScanJob,
  removeScanJob,
} from '@strix-panel/db/queue'
import {
  checkScanResume,
  formatBudgetUsd,
  remainingBudget,
  SCAN_TAB_STATUSES,
  SCAN_TABS,
  type ScanMode,
  type ScanStatus,
  type ScanTab,
} from '@strix-panel/shared'
import { reportPdfPath, scanUploadDir } from '@strix-panel/shared/env'
import { type CustomModel, modelDisplayName } from '@strix-panel/shared/models'
import { rm } from 'node:fs/promises'
import { and, asc, count, desc, eq, gt, inArray, sql, type SQL } from 'drizzle-orm'
import type { AuthUser } from '../../lib/auth'
import { assertCanResumeScan, assertCanStartScan } from '../../lib/budget'
import { db } from '../../lib/db'
import { env } from '../../lib/env'
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../lib/errors'
import { reportQueue, scanQueue } from '../../lib/queue'
import { assertModelRunnable, resolveNewScanModel } from '../models/service'
import { getSettings } from '../settings/service'
import { parseScanTargets, writeTargetFiles } from './target-files'

type Viewer = Pick<AuthUser, 'id' | 'role'>
type Scanner = Pick<AuthUser, 'id' | 'role' | 'approvedAt'>
type ScanRow = typeof schema.scan.$inferSelect
type OwnerRow = { id: string; name: string; email: string; removed: boolean }

export interface CreateScanInput {
  name?: string
  targets: (string | File)[]
  scanMode: ScanMode
  model?: string
  instruction?: string
  maxBudgetUsd?: number
}

const owner = {
  id: schema.user.id,
  name: schema.user.name,
  email: schema.user.email,
  removed: sql<boolean>`${schema.user.deletedAt} is not null`,
}

function assertApproved(viewer: Scanner) {
  if (!viewer.approvedAt) {
    throw new ForbiddenError('Your account is waiting for admin approval', 'PENDING_APPROVAL')
  }
}

// `customModels` names custom models (Admin → Settings).
export function toScanDto(row: ScanRow, ownerRow: OwnerRow, customModels: readonly CustomModel[]) {
  return {
    id: row.id,
    name: row.name,
    targets: row.targets,
    scanMode: row.scanMode,
    model: row.model,
    modelLabel: modelDisplayName(row.model, customModels),
    instruction: row.instruction,
    maxBudgetUsd: row.maxBudgetUsd,
    status: row.status,
    runName: row.runName,
    error: row.error,
    requests: row.requests,
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    cachedTokens: row.cachedTokens,
    costUsd: row.costUsd,
    findings: {
      critical: row.findingsCritical,
      high: row.findingsHigh,
      medium: row.findingsMedium,
      low: row.findingsLow,
      info: row.findingsInfo,
    },
    hasReport: row.reportMd !== null,
    agents: row.agents,
    owner: ownerRow,
    startedAt: row.startedAt?.toISOString() ?? null,
    finishedAt: row.finishedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

export type ScanDto = ReturnType<typeof toScanDto>

// Users see their own scans; admins see everyone's. Anything else is a 404, so ids don't leak.
const visibleTo = (viewer: Viewer): SQL | undefined =>
  viewer.role === 'admin' ? undefined : eq(schema.scan.userId, viewer.id)

async function findScan(viewer: Viewer, id: string) {
  const [row] = await db
    .select({ scan: schema.scan, owner })
    .from(schema.scan)
    .innerJoin(schema.user, eq(schema.user.id, schema.scan.userId))
    .where(and(eq(schema.scan.id, id), visibleTo(viewer)))
    .limit(1)
  if (!row) throw new NotFoundError('Scan not found')
  return row
}

export async function createScan(viewer: Scanner, input: CreateScanInput): Promise<ScanDto> {
  assertApproved(viewer)
  const { scans } = await getSettings()
  const model = await resolveNewScanModel(input.model)
  const { targets, files } = await parseScanTargets(input.targets, scans.maxTargets)
  const budget = await assertCanStartScan(viewer.id)
  const remaining = remainingBudget(budget.limitUsd, budget.spentUsd)
  // An empty cap is fine: the worker caps the scan at the remaining budget when it starts.
  if (remaining !== null && input.maxBudgetUsd !== undefined && input.maxBudgetUsd > remaining) {
    throw new BadRequestError(
      'BUDGET_EXCEEDED',
      `At most ${formatBudgetUsd(remaining)} is left in your budget`,
    )
  }
  let uploadDir: string | null = null
  let row: ScanRow
  try {
    // Files are written inside the transaction: a failed write rolls the scan back.
    row = await db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(schema.scan)
        .values({
          userId: viewer.id,
          name: input.name?.trim() || null,
          targets,
          scanMode: input.scanMode,
          model,
          instruction: input.instruction?.trim() || null,
          maxBudgetUsd: input.maxBudgetUsd ?? null,
        })
        .returning()
      if (files.length > 0) {
        uploadDir = scanUploadDir(env.UPLOAD_DIR, inserted!.id)
        await writeTargetFiles(uploadDir, files)
      }
      return inserted!
    })
  } catch (error) {
    if (uploadDir) await rm(uploadDir, { recursive: true, force: true })
    throw error
  }
  try {
    await enqueueScan(scanQueue, row.id)
  } catch (error) {
    await db
      .update(schema.scan)
      .set({ status: 'failed', error: 'Could not enqueue the scan', finishedAt: new Date() })
      .where(eq(schema.scan.id, row.id))
    throw error
  }
  return getScan(viewer, row.id)
}

export async function getScan(viewer: Viewer, id: string): Promise<ScanDto> {
  const [row, settings] = await Promise.all([findScan(viewer, id), getSettings()])
  return toScanDto(row.scan, row.owner, settings.models.custom)
}

export interface ListScansFilters {
  page: number
  pageSize: number
  q?: string
  tab?: ScanTab
  ownerId?: string
}

// ILIKE treats % and _ as wildcards and a backslash as their escape.
const likePattern = (text: string) => `%${text.replace(/[\\%_]/g, '\\$&')}%`

function searchScans(q: string | undefined): SQL | undefined {
  const text = q?.trim()
  if (!text) return undefined
  const pattern = likePattern(text)
  return sql`(${schema.scan.name} ilike ${pattern} or exists (select 1 from jsonb_array_elements(${schema.scan.targets}) as target where coalesce(target->>'value', target->>'name') ilike ${pattern}))`
}

export async function listScans(viewer: Viewer, filters: ListScansFilters) {
  const { page, pageSize, tab = 'all' } = filters
  const where = and(
    visibleTo(viewer),
    viewer.role === 'admin' && filters.ownerId
      ? eq(schema.scan.userId, filters.ownerId)
      : undefined,
    searchScans(filters.q),
  )
  const [rows, byStatus, settings] = await Promise.all([
    db
      .select({ scan: schema.scan, owner })
      .from(schema.scan)
      .innerJoin(schema.user, eq(schema.user.id, schema.scan.userId))
      .where(
        and(where, tab === 'all' ? undefined : inArray(schema.scan.status, SCAN_TAB_STATUSES[tab])),
      )
      .orderBy(desc(schema.scan.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db
      .select({ status: schema.scan.status, value: count() })
      .from(schema.scan)
      .where(where)
      .groupBy(schema.scan.status),
    getSettings(),
  ])
  const counts = Object.fromEntries(SCAN_TABS.map((t) => [t, 0])) as Record<ScanTab, number>
  for (const { status, value } of byStatus) {
    counts.all += value
    for (const [t, statuses] of Object.entries(SCAN_TAB_STATUSES)) {
      if (statuses.includes(status)) counts[t as ScanTab] += value
    }
  }
  return {
    items: rows.map((row) => toScanDto(row.scan, row.owner, settings.models.custom)),
    page,
    pageSize,
    total: counts[tab],
    counts,
  }
}

export async function listEvents(viewer: Viewer, id: string, after?: string) {
  await findScan(viewer, id)
  return listEventsUnchecked(id, after)
}

// For the stream, which checks access once when it opens.
export async function listEventsUnchecked(id: string, after?: string) {
  const rows = await db
    .select()
    .from(schema.scanEvent)
    .where(and(eq(schema.scanEvent.scanId, id), after ? gt(schema.scanEvent.id, after) : undefined))
    .orderBy(asc(schema.scanEvent.id))
  return rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }))
}

export type ScanEventDto = Awaited<ReturnType<typeof listEventsUnchecked>>[number]

const severityRank = sql`case ${schema.scanFinding.severity}
  when 'critical' then 0 when 'high' then 1 when 'medium' then 2 when 'low' then 3 else 4 end`

export async function listFindings(viewer: Viewer, id: string) {
  await findScan(viewer, id)
  const rows = await db
    .select()
    .from(schema.scanFinding)
    .where(eq(schema.scanFinding.scanId, id))
    .orderBy(severityRank, asc(schema.scanFinding.foundAt))
  return rows.map(({ scanId: _scanId, createdAt: _c, updatedAt: _u, foundAt, ...rest }) => ({
    ...rest,
    foundAt: foundAt.toISOString(),
  }))
}

export type ScanFindingDto = Awaited<ReturnType<typeof listFindings>>[number]

export async function getReport(viewer: Viewer, id: string): Promise<string> {
  const { scan } = await findScan(viewer, id)
  if (scan.reportMd === null) {
    throw new NotFoundError('The report is not available yet', 'REPORT_NOT_AVAILABLE')
  }
  return scan.reportMd
}

// PDF reports are rendered on demand by the worker with Strix's own renderer, into a shared directory that only
// caches them: a file can disappear (the production volume lives in memory), and is then simply rendered again.
export interface ReportPdfStatus {
  state: 'none' | 'pending' | 'ready' | 'failed'
  error: string | null
}

async function reportPdfState(id: string): Promise<ReportPdfStatus> {
  if (await Bun.file(reportPdfPath(env.REPORT_DIR, id)).exists())
    return { state: 'ready', error: null }
  const job = await getReportJob(reportQueue, id)
  if (job.state === 'pending') return { state: 'pending', error: null }
  if (job.state === 'failed') return { state: 'failed', error: job.error }
  // `completed` without a file: the cached PDF is gone.
  return { state: 'none', error: null }
}

async function findCompletedScan(viewer: Viewer, id: string) {
  const { scan } = await findScan(viewer, id)
  if (scan.status !== 'completed') {
    throw new ConflictError('REPORT_NOT_AVAILABLE', 'Only a completed scan has a PDF report')
  }
  return scan
}

export async function getReportPdfStatus(viewer: Viewer, id: string): Promise<ReportPdfStatus> {
  await findCompletedScan(viewer, id)
  return reportPdfState(id)
}

// Starts a render unless the PDF is ready or already being made. A failed render is retried.
export async function requestReportPdf(viewer: Viewer, id: string): Promise<ReportPdfStatus> {
  await findCompletedScan(viewer, id)
  const current = await reportPdfState(id)
  if (current.state === 'ready' || current.state === 'pending') return current
  await enqueueReport(reportQueue, id)
  return { state: 'pending', error: null }
}

export async function getReportPdf(viewer: Viewer, id: string) {
  await findCompletedScan(viewer, id)
  const file = Bun.file(reportPdfPath(env.REPORT_DIR, id))
  if (!(await file.exists())) {
    throw new NotFoundError('The PDF report is not ready', 'REPORT_NOT_AVAILABLE')
  }
  return file
}

async function transition(id: string, from: ScanStatus, to: ScanStatus, message: string) {
  const changed = await db.transaction(async (tx) => {
    const rows = await tx
      .update(schema.scan)
      .set({ status: to, ...(to === 'stopped' ? { finishedAt: new Date() } : {}) })
      .where(and(eq(schema.scan.id, id), eq(schema.scan.status, from)))
      .returning({ id: schema.scan.id })
    if (rows.length === 0) return false
    await tx.insert(schema.scanEvent).values({ scanId: id, type: 'status', message })
    return true
  })
  if (changed) await notifyScanUpdate(db, id)
  return changed
}

export async function stopScan(viewer: Viewer, id: string): Promise<ScanDto> {
  const { scan } = await findScan(viewer, id)
  if (scan.status === 'queued') {
    await removeScanJob(scanQueue, id)
    await transition(id, 'queued', 'stopped', 'Scan cancelled before it started')
  } else if (scan.status === 'running') {
    await transition(id, 'running', 'stopping', 'Stop requested')
  } else {
    throw new ConflictError('SCAN_NOT_RUNNING', `Scan is ${scan.status} and cannot be stopped`)
  }
  return getScan(viewer, id)
}

// Queues a failed or stopped scan again. The worker continues its Strix run with `--resume`, or starts over when
// Strix never created one. Usage, findings and the original start time carry over.
export async function resumeScan(viewer: Scanner, id: string): Promise<ScanDto> {
  assertApproved(viewer)
  const { scan } = await findScan(viewer, id)
  const check = checkScanResume({ ...scan, agentCount: scan.agents.length })
  if (!check.ok) throw new ConflictError(check.code, check.message)
  await assertCanResumeScan(scan, viewer.id)
  await assertModelRunnable(scan.model)
  if (!(await releaseScanJob(scanQueue, id))) {
    throw new ConflictError(
      'SCAN_NOT_RESUMABLE',
      'The previous attempt is still finishing, try again shortly',
    )
  }
  const requeued = await db.transaction(async (tx) => {
    const rows = await tx
      .update(schema.scan)
      .set({ status: 'queued', error: null, finishedAt: null })
      .where(and(eq(schema.scan.id, id), eq(schema.scan.status, scan.status)))
      .returning({ id: schema.scan.id })
    if (rows.length === 0) return false
    await tx
      .insert(schema.scanEvent)
      .values({ scanId: id, type: 'status', message: 'Scan resumed' })
    return true
  })
  if (!requeued) {
    throw new ConflictError('SCAN_NOT_RESUMABLE', 'The scan changed in the meantime, try again')
  }
  try {
    await enqueueScan(scanQueue, id)
  } catch (error) {
    await db
      .update(schema.scan)
      .set({ status: 'failed', error: 'Could not enqueue the scan', finishedAt: new Date() })
      .where(eq(schema.scan.id, id))
    throw error
  } finally {
    await notifyScanUpdate(db, id)
  }
  return getScan(viewer, id)
}
