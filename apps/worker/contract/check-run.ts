// Strix output contract check: reads the run that generate_run.py wrote with Strix's own writer classes, through
// the worker's real parsers, and checks every value the panel takes from it. Run inside the worker image, so the
// Strix that wrote the files is the one that ships.
//
// Usage: bun apps/worker/contract/check-run.ts <work_dir>
// The expected values mirror generate_run.py: change both together.
import { diffRunState } from '../src/strix/diff'
import { findRunDir, readReport, readRunState } from '../src/strix/run-dir'

const RUN_NAME = 'contract-run'
const FINDING_TITLE = 'Contract check SQL injection'
const AGENT_ERROR = 'Contract check agent error'

class ContractError extends Error {}

function expectEqual(what: string, actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new ContractError(
      `${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
    )
  }
  console.log(`ok  ${what} = ${JSON.stringify(actual)}`)
}

function expectTrue(what: string, condition: boolean, detail: unknown) {
  if (!condition) throw new ContractError(`${what}: got ${JSON.stringify(detail)}`)
  console.log(`ok  ${what}`)
}

async function check(workDir: string) {
  const runDir = await findRunDir(workDir)
  expectEqual('run dir name', runDir?.split('/').at(-1) ?? null, RUN_NAME)

  const state = await readRunState(runDir!)
  expectTrue('run.json is readable', state !== null, state)
  const { run, agents, findings } = state!

  expectEqual('run status', run.status, 'completed')
  expectEqual('requests', run.usage.requests, 1)
  expectEqual('input tokens', run.usage.inputTokens, 1200)
  expectEqual('output tokens', run.usage.outputTokens, 300)
  expectEqual('cached tokens', run.usage.cachedTokens, 200)
  expectTrue(`cost > 0 (${run.usage.cost})`, run.usage.cost > 0, run.usage.cost)

  expectEqual('finding count', findings.length, 1)
  const finding = findings[0]!
  expectEqual('finding id', finding.id, 'vuln-0001')
  expectEqual('finding title', finding.title, FINDING_TITLE)
  expectEqual('finding severity', finding.severity, 'high')
  expectTrue(
    'finding timestamp parses',
    !Number.isNaN(new Date(finding.timestamp).getTime()),
    finding.timestamp,
  )

  const sortedAgents = [...agents].sort((a, b) => a.id.localeCompare(b.id))
  expectEqual('agents', sortedAgents, [
    {
      id: 'child-agent',
      name: 'Recon agent',
      parentId: 'root-agent',
      status: 'completed',
      error: null,
    },
    {
      id: 'probe-agent',
      name: 'Probe agent',
      parentId: 'root-agent',
      status: 'failed',
      error: AGENT_ERROR,
    },
    { id: 'root-agent', name: 'Root agent', parentId: null, status: 'completed', error: null },
  ])

  const diff = diffRunState(null, state!)
  expectEqual('patch run name', diff.patch.runName, RUN_NAME)
  expectEqual(
    'patch usage',
    [diff.patch.inputTokens, diff.patch.outputTokens, diff.patch.cachedTokens],
    [1200, 300, 200],
  )
  expectEqual('patch cost', diff.patch.costUsd, run.usage.cost)
  expectEqual('patch high findings', diff.patch.findingsHigh, 1)
  expectEqual('finding inserts', diff.findings.length, 1)
  const insert = diff.findings[0]!
  expectEqual(
    'finding insert fields',
    {
      strixId: insert.strixId,
      title: insert.title,
      severity: insert.severity,
      target: insert.target,
      endpoint: insert.endpoint,
      method: insert.method,
      cve: insert.cve,
      cwe: insert.cwe,
      cvss: insert.cvss,
    },
    {
      strixId: 'vuln-0001',
      title: FINDING_TITLE,
      severity: 'high',
      target: 'https://example.test',
      endpoint: '/login',
      method: 'POST',
      cve: 'CVE-2024-0001',
      cwe: 'CWE-89',
      cvss: 8.6,
    },
  )
  expectEqual(
    'agent finished events',
    diff.events.filter((event) => event.type === 'agent_finished').length,
    2,
  )
  expectEqual(
    'agent failed events',
    diff.events.filter((event) => event.type === 'agent_failed').map((event) => event.message),
    [`Agent Probe agent failed: ${AGENT_ERROR}`],
  )

  const report = await readReport(runDir!)
  expectTrue(
    'report mentions the finding',
    report?.includes(FINDING_TITLE) ?? false,
    report?.slice(0, 200) ?? null,
  )
}

const workDir = process.argv[2]
if (!workDir) {
  console.error('usage: bun check-run.ts <work_dir>')
  process.exit(2)
}
try {
  await check(workDir)
  console.log('Strix output contract check passed')
} catch (error) {
  if (!(error instanceof ContractError)) throw error
  console.error(`contract check failed: ${error.message}`)
  process.exit(1)
}
