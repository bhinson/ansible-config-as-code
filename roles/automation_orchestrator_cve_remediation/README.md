# automation_orchestrator_cve_remediation

Adds a **CVE remediation** workflow to a configured Red Hat Automation Orchestrator (AO). Someone enters a CVE ID, the
workflow finds the vulnerable hosts, a person approves, and the fix is installed from Red Hat Satellite. Modeled on the
OS patch path of the solution guide
[AO-driven CVE routing](https://ansible-tmm.github.io/solution-guides/README-AO-driven-CVE-routing), without Lightwell,
Trusted Profile Analyzer or software bills of materials: CVE data comes from the
[Red Hat CVE database](https://access.redhat.com/security/security-updates/cve) (Red Hat security data API) and host
data from the hosts themselves.

## The workflow

```mermaid
graph LR
    T["Manual start:<br>CVE ID, optional host limit"] --> L["REST API:<br>Red Hat CVE lookup"]
    L --> A["Job template:<br>CVE remediation | Assess hosts"]
    A --> AI["Task agent (LLM):<br>vulnerable and fixable hosts"]
    AI --> S{"Switch on route"}
    S -- remediate --> P["Approval<br>(admins, 24h)"]
    P -- approved --> F["Job template:<br>CVE remediation | Apply fix"]
    F --> R["Task agent:<br>remediation report"]
    S -- no_fix_available --> N["Task agent:<br>no-fix report"]
```

| Step | What it does | Changes hosts |
|---|---|---|
| Enter a CVE | Start form: `cve_id` (pattern `CVE-YYYY-NNNN`), optional `limit` | No |
| Red Hat CVE lookup | `GET <security data URL>/cve/<CVE>.json`; an unknown CVE fails the workflow here | No |
| Assess hosts | Playbook `cve_remediation_assess.yml`: installed packages built from the CVE's source packages, `dnf updateinfo list --cve` (fixes installable from the host's Satellite repositories), fixes already installed, registration server; reported with `set_stats` | No |
| Triage (large language model (LLM)) | Reads the CVE record and the host data and returns typed JSON: `route`, vulnerable and remediable hosts, advisories, packages, reasoning | No |
| Route | `remediate` → approval; `no_fix_available` → report; anything else (`not_affected`) ends the workflow | No |
| Approval | Members of the approver groups/users approve or reject; no decision within the window stops the workflow | No |
| Apply fix | Playbook `cve_remediation_apply.yml` on the remediable hosts only: re-checks applicability, `dnf update-minimal --cve`, reboots only if `dnf needs-restarting -r` asks, re-checks | **Yes** |
| Reports | LLM summaries of the results, or of why no fix is available (content view, registration, unreleased fix, Red Hat mitigation) | No |

Size limits: AO caps a rendered Task agent prompt at 10,000 characters and an approval message at 2,000. The assess job
therefore reports only what matters (fixed releases and product states for the hosts' RHEL major versions, trimmed
mitigation and statement text, installed fixes as advisory IDs). One host uses about 3,000 characters of the triage
prompt and each additional host about 1,200, so check roughly five hosts per run (use the start form's host limit) until
the inventory work aggregates hosts.

Safety: the LLM decides, but the apply playbook re-checks each host and `dnf update-minimal --cve` only installs the
advisory's packages, so a wrong host in the limit is left alone.

## Daily check (optional)

A schedule trigger in the same workflow that processes the CVEs Red Hat **newly fixed** (default: critical CVEs whose
fixes were released for RHEL 8/9/10 in the last 24 hours). The manual path stays exactly as it is; a run follows only
the branch of the trigger that started it.

```mermaid
graph LR
    D["Schedule:<br>daily"] --> FN["Job template:<br>Find newly fixed CVEs"]
    FN --> C1{"Any?"}
    C1 -- true --> L1(("For each CVE"))
    L1 --> AS["Job template:<br>Assess hosts"] --> TR["Task agent:<br>triage"] --> L1
    L1 -- complete --> SU["Job template:<br>Summarize daily check"]
    SU --> C2{"Anything<br>to fix?"}
    C2 -- true --> AP["Approval<br>(one for the batch)"]
    AP -- approved --> L2(("For each CVE<br>to fix"))
    L2 --> FX["Job template:<br>Apply fix"] --> RP["Task agent:<br>report"] --> L2
```

- **Find newly fixed CVEs** (`playbooks/cve_remediation_find_fixed.yml`, localhost, read-only): the CSAF advisory list
  of the Red Hat security data API, advisories released in the window that ship RHEL 8/9/10 packages, their CVEs
  filtered by the CVE's own severity (an advisory's severity is its highest CVE, so filtering advisories would pull in
  many lower CVEs), highest CVSS score first, capped at `_daily_check_max_cves`; the overflow is listed in the run.
- **Loop 1** runs the same assess job and triage prompt as the manual path for each CVE (the CVE data comes from the
  find job instead of the lookup step). No approval inside a loop: AO runs iterations one at a time, so one pending
  approval would block the rest.
- **Summarize daily check** (`playbooks/cve_remediation_daily_summary.yml`, localhost, read-only) turns the triage
  results into one approval message (at most 2,000 characters: full lines, or CVE IDs and host counts for big batches)
  and the list of CVEs to fix with their host limits. A job instead of an agent step: the loop output holds every
  step's full output (over AO's prompt limit), AO expressions can't pick a single entry out of it, and host limits
  should not be retyped by an LLM.
- **One approval** for the batch, then **loop 2** applies and reports each approved CVE like the manual path.

Switching it on and off: `automation_orchestrator_cve_remediation_daily_check` = `"true"` adds the trigger and its
steps, `"false"` removes them (the workflow is then exactly the manual-only workflow), `""` (default) keeps what the
workflow in AO has, so re-running "Automation Orchestrator | Configure CVE remediation workflow" doesn't switch it.
The job templates **Automation Orchestrator | Enable CVE remediation daily check** and **... | Disable ...** run this
role with `"true"` / `"false"` and the same survey. Each switch publishes a new version of the same workflow.

### Known design choice: no catch-up

The daily check looks only at fixes released in the **last 24 hours** and keeps no state. CVEs fixed while the daily
check is disabled, while AO is down, or on a day the run fails are never picked up by it; run them through the manual
trigger. Missing those is acceptable for now.

What catch-up would need:
1. A window "since the last successful check" instead of 24 hours: the find job asks the AAP API for its own last
   successful job (capped, for example 90 days); needs an AAP credential on the find job template.
2. Bigger batches: the approval message already shrinks to CVE IDs and host counts (about 40 CVEs fit) and the per-run
   cap limits the work, but for the cap to lose nothing the window must end at the last processed CVE's fix time, not
   "now" (store it as a job artifact the next run reads, or process oldest first and advance only past processed CVEs).
3. Optionally one approval per chunk of about 10 CVEs if batches still don't fit.
4. A "Catch up after a pause" survey choice on the enable job template (since last success, or last 24 hours).

## Requirements

- AO with an Ansible Automation Platform (AAP) integration (role `automation_orchestrator_configuration`) and an LLM
  provider integration with an enabled model (role `automation_orchestrator_llm_integration`).
- AAP job templates **CVE remediation | Assess hosts** and **CVE remediation | Apply fix**
  (`configs/cve_remediation/job_templates.yml`), with "prompt on launch" for limit and variables, a machine
  credential with sudo on the hosts, and an inventory of RHEL hosts registered to Satellite. The daily check also
  needs **CVE remediation | Find newly fixed CVEs** and **CVE remediation | Summarize daily check** (localhost,
  "prompt on launch" for variables).
- AO must reach `access.redhat.com` (public, so no allowlist entry); the job execution environment needs it too.
- Collections: `redhat.openshift` (Red Hat certified; applies objects) and `kubernetes.core` (Red Hat certified; lookups). AO REST calls use `ansible.builtin.uri`.
- Credential (in AAP, attach to the job template that runs this role): *OpenShift API (configuration as code)*.

## How the role works

Discovers AO from the cluster, resolves the project, the AAP integration and its credential, and the LLM model by name,
renders the definition (`vars/main.yml`), checks it with `POST /api/v1/workflows/validate`, then creates the workflow
or saves a new version, and publishes it. The definition's SHA-256 is stored in the workflow labels, so re-runs with the
same inputs change nothing. Request shapes come from the OpenAPI specification AO serves at `/api_docs/v1/openapi.json`;
step output expressions (`${trigger.x}`, `${id.body}`, `${id.artifacts}`, `${id.output}`) follow the AO reference
guide.

## Variables

See `defaults/main.yml`. Inputs normally supplied by the job template survey:

| Variable | Default | Notes |
|---|---|---|
| `automation_orchestrator_cve_remediation_workflow_name` | `CVE remediation` | |
| `automation_orchestrator_cve_remediation_platform_integration_name` | `Ansible Automation Platform` | AO integration that launches AAP jobs |
| `automation_orchestrator_cve_remediation_platform_credential_name` | `""` | Empty = that integration's management credential |
| `automation_orchestrator_cve_remediation_llm_integration_name` | `LLM provider` | |
| `automation_orchestrator_cve_remediation_llm_model` | `""` | Provider model ID; empty = default, else first enabled |
| `automation_orchestrator_cve_remediation_assess_job_template` / `_apply_job_template` | `CVE remediation \| Assess hosts` / `CVE remediation \| Apply fix` | Launched by name in `_organization_name` |
| `automation_orchestrator_cve_remediation_approver_groups` / `_approver_users` | `[admins]` / `[]` | List or comma-separated |
| `automation_orchestrator_cve_remediation_decision_window` | `86400` | Seconds |
| `automation_orchestrator_cve_remediation_reboot` | `true` | Passed to the apply playbook |
| `automation_orchestrator_cve_remediation_validate_certs` | `true` | This job verifies the cluster API and AO certificates |
| `automation_orchestrator_cve_remediation_daily_check` | `""` | `"true"` on, `"false"` off, `""` keep the state in AO |
| `automation_orchestrator_cve_remediation_daily_check_cron` / `_timezone` | `0 6 * * *` / `UTC` | When the daily check runs |
| `automation_orchestrator_cve_remediation_daily_check_severities` | `critical` | CVE-level severities, comma-separated |
| `automation_orchestrator_cve_remediation_daily_check_max_cves` | `20` | Per run, highest CVSS score first |
| `automation_orchestrator_cve_remediation_daily_check_limit` | `""` | Hosts the daily check assesses; empty = all |

## Run it

In AO, open **Workflows > CVE remediation**, start it, and enter the CVE ID (and a host limit for testing). Approvers
see the request under **Approvals** with the hosts, advisories and packages. The workflow run history keeps every step's
input and output, including the LLM decisions.
