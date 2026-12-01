"""Writes a Strix run directory with Strix's own writer classes, without an LLM or a sandbox.

Usage: $STRIX_PYTHON generate_run.py <work_dir>

Creates <work_dir>/strix_runs/contract-run/ with run.json, vulnerabilities.json, .state/agents.json and
penetration_test_report.md, holding the fixed values check-run.ts expects. Any Strix API change makes this
script fail loudly: nothing here catches Strix errors.
"""

import asyncio
import os
import sys
from pathlib import Path

# Before Strix loads its settings: no telemetry, and a model Strix can price (no key needed, nothing is called).
os.environ["STRIX_TELEMETRY"] = "false"
os.environ["STRIX_LLM"] = "openai/gpt-4o"

from agents.usage import InputTokensDetails, OutputTokensDetails, Usage  # noqa: E402
from strix.core.agents import AgentCoordinator  # noqa: E402
from strix.core.paths import run_dir_for, runtime_state_dir  # noqa: E402
from strix.report.state import ReportState, set_global_report_state  # noqa: E402

RUN_NAME = "contract-run"
MODEL = "openai/gpt-4o"
FINDING_TITLE = "Contract check SQL injection"
AGENT_ERROR = "Contract check agent error"


async def write_agents(state_dir: Path) -> None:
    coordinator = AgentCoordinator()
    coordinator.set_snapshot_path(state_dir / "agents.json")
    await coordinator.register("root-agent", "Root agent", None)
    await coordinator.register("child-agent", "Recon agent", "root-agent")
    await coordinator.register("probe-agent", "Probe agent", "root-agent")
    await coordinator.set_status("child-agent", "completed")
    await coordinator.set_status("probe-agent", "failed", error=AGENT_ERROR)
    await coordinator.set_status("root-agent", "completed")


def main() -> None:
    if len(sys.argv) != 2:
        sys.exit("usage: generate_run.py <work_dir>")
    work_dir = Path(sys.argv[1]).resolve()
    work_dir.mkdir(parents=True, exist_ok=True)
    os.chdir(work_dir)

    report = ReportState(RUN_NAME)
    set_global_report_state(report)
    run_dir = report.get_run_dir()
    if run_dir != run_dir_for(RUN_NAME, cwd=work_dir):
        sys.exit(f"unexpected run dir: {run_dir}")

    asyncio.run(write_agents(runtime_state_dir(run_dir)))

    report.record_sdk_usage(
        agent_id="root-agent",
        agent_name="Root agent",
        model=MODEL,
        usage=Usage(
            requests=1,
            input_tokens=1200,
            output_tokens=300,
            total_tokens=1500,
            input_tokens_details=InputTokensDetails(cached_tokens=200, cache_write_tokens=0),
            output_tokens_details=OutputTokensDetails(reasoning_tokens=0),
        ),
    )
    report.add_vulnerability_report(
        title=FINDING_TITLE,
        severity="high",
        description="The login form builds its SQL query from the username field.",
        impact="An attacker can read the users table.",
        target="https://example.test",
        technical_analysis="A single quote in the username breaks the query.",
        poc_description="Send a quote in the username.",
        poc_script_code="curl -d \"username='\" https://example.test/login",
        remediation_steps="Use parameterized queries.",
        cvss=8.6,
        endpoint="/login",
        method="POST",
        cve="CVE-2024-0001",
        cwe="CWE-89",
        agent_id="root-agent",
        agent_name="Root agent",
    )
    report.update_scan_final_fields(
        executive_summary=f"One high-severity issue: {FINDING_TITLE}.",
        methodology="Contract check: no real testing was done.",
        technical_analysis="See the finding.",
        recommendations="Use parameterized queries.",
    )
    report.save_run_data(mark_complete=True)
    print(f"wrote {run_dir}")


if __name__ == "__main__":
    main()
