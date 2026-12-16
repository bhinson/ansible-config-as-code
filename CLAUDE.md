# ansible-config-as-code: configuration as code (generic roles + site config)

Ansible roles and playbooks that recreate OpenShift and Ansible Automation Platform (AAP) configuration. **Roles must stay generic** (no site hostnames,
storage classes, org names in defaults; discover from the cluster/credentials when possible).
**The repo holds no site-specific values at all**: `configs/common/00_settings.yml` has documented example
values (`example.com`); real values live in a site vars file outside the repo, passed with `-e @site.yml` when applying,
and reach roles through job template survey defaults. Before every commit, check for site names (hostnames, domains,
IP addresses, user/credential/organization names, storage classes) and secrets. Do not push unless asked.

## Runtime: Ansible Automation Platform first
All configuration as code is meant to run **through AAP**: a project pointing at this repo, one job template
per playbook, credentials attached to the job templates, and an execution environment (EE) that has the needed
collections/Python libs. Local runs (`scripts/env.sh` + `ansible-playbook --check`) are for testing only.

## Content source preference (always)
1. **Red Hat certified** collections from console.redhat.com Automation Hub (`ansible.platform`, `ansible.controller`,
   `ansible.eda`, `ansible.hub`, `redhat.openshift`, `kubernetes.core`, ...).
2. **Red Hat validated** content (`infra.aap_configuration`, `infra.*`).
3. Community collections / Galaxy roles only when 1 and 2 don't cover the need. Note why in the role README.

AAP project sync installs `collections/requirements.yml` with the organization's Galaxy credentials (console.redhat.com
certified/validated, private hub, Galaxy, in that order), so the repo holds no galaxy servers or hub tokens.
`collections/requirements.yml` groups entries in preference order.

## Secrets
- Nothing secret is committed. In AAP, secrets come from AAP credentials injected into the job.
- Local testing: `scripts/env.sh` (source it) exports `aap.server/token` and `openshift.server/token` from a secrets file
  outside the repo (`CONFIGURATION_AS_CODE_SECRETS_FILE`, optional CA bundles via `CONFIGURATION_AS_CODE_*_CA_FILE`; see
  the script header) and builds a CA bundle in `.ansible/` (ignored).
- Generated passwords live only in cluster Secrets (created once, never rotated by re-runs) or in a vault file.
- Exported AAP secrets appear as `{{ vaulted_* }}` placeholders; their values go in a git-ignored/vaulted vars file.

## Layout
- `playbooks/` – entry points (`openshift_*` for OpenShift and for applying the AAP configuration, `export_automation_platform.yml`;
  `configure_automation_platform.yml` is only an alias of `openshift_automation_platform.yml`).
- `roles/<platform>_<thing>/` – our roles: `openshift_automation_platform` (installs/adopts the AAP operator through the shared
  `openshift_automation_platform_operator`, applies `configs/` with infra.aap_configuration.dispatch, optional OpenShift
  Virtualization inventory with a read-only service account, stopped VMs synced as disabled hosts; job template
  "Configuration as code | Apply Ansible Automation Platform configuration"), `openshift_automation_orchestrator` (install Automation Orchestrator (AO)), `automation_orchestrator_configuration` (connect AO to AAP),
  `automation_orchestrator_llm_integration` (connect AO to a large language model (LLM) provider),
  `automation_orchestrator_cve_remediation` (AO CVE remediation workflow; its job templates run
  `playbooks/cve_remediation_assess.yml` / `cve_remediation_apply.yml` on managed hosts),
  `openshift_automation_portal` (install Ansible automation portal with its operator and connect it to AAP; independent
  of AO), `openshift_automation_developer_hub` (Red Hat Developer Hub with the Ansible plug-ins, AAP sign-in) and the
  shared `openshift_automation_developer_hub_operator` (installs or adopts the RHDH operator for both; included with
  `include_role`, not a job template of its own), `openshift_automation_mcp` (Model Context Protocol (MCP) server for AAP through `spec.mcp`
  of the AnsibleAutomationPlatform custom resource, optional OAuth application), `openshift_automation_intelligent_assistant`
  (automation intelligent assistant: chatbot configuration Secret with a content-hash name + `spec.lightspeed`),
  `openshift_automation_x2ansible` (x2ansible: community x2a plug-ins for RHDH + convertor Jobs, dedicated AAP user for publishing),
  `openshift_openscap_compliance` (OpenSCAP compliance: report web server with retention CronJob and a namespace-scoped
  publisher service account, optional RHEL 9/10 baseline VMs registered to Satellite = default limit, AAP machine/publisher
  credentials, optional email notification), `satellite_openscap_compliance` (Satellite SCAP content and policies, scans
  run by AAP jobs with foreman_scap_client instead of Satellite remote execution, ARF summary, remediation). One role per concern, each with
  its own job template and survey.
- User inputs: AAP job template **surveys** (`configs/<area>/job_templates.yml`). Survey answers are strings, so roles accept
  comma-separated lists and `"true"`/`"false"`, and treat `""` as unset (`default(x, true)`).
- `configs/` – AAP objects as data for `infra.aap_configuration.dispatch`, by **area**: `common/` (always), one folder per
  use case, and opt-in `platform_management/` (AAP itself; never removed by cleanup). Each area defines
  `<dispatch variable>__<area>`; `common/aggregate.yml` merges the loaded areas; `roles/openshift_automation_platform/tasks/load_configuration.yml`
  (initialize/cleanup use it through `include_role` `tasks_from`, `public: true`) loads `common` + `site_configuration_areas`. A new use case = a new folder (and a line in aggregate.yml for any new
  dispatch variable). See `configs/README.md`.
- `inventory/` – localhost-only inventory; connection vars read from the environment.

## Conventions (from infra.aap_configuration / aap_configuration_extended)
- `.yml` extension; YAML documents start with `---` and end with `...`; 2-space indent; `{{ var }}` with spaces.
- **PEM/newline joins in double-quoted YAML**: in a folded block (`>-`) Ansible keeps `'\n'` as a literal backslash-n.
- **No file names containing `secrets`**: `.gitignore` excludes `*secrets*.yml`, so such a task file silently never
  reaches the repo (use `credentials.yml`). Check with `git ls-files --others --ignored --exclude-standard roles configs playbooks`.
- Role variables prefixed with the role name (`openshift_automation_orchestrator_*`); internal/loop vars prefixed `__`.
- Task names prefixed with the file stem: `Postgres | Wait for ...`.
- Always FQCNs (`redhat.openshift.k8s`, `ansible.builtin.include_vars`).
- AAP 2.5+: `aap_hostname` is the **platform gateway** URL; prefer `aap_token` over username/password.
- Variable names for AAP objects follow the dispatch role (`aap_organizations`, `aap_teams`, `aap_user_accounts`,
  `controller_projects`, `controller_templates`, `controller_workflows`, `eda_projects`, `hub_namespaces`, ...).
- **Names, never IDs** for object references and selectors.
- **No self-referential Jinja in task `vars:`** (`key: "{{ key | default([]) }}"` loops forever; see upstream
  [ansible-jinja-no-self-ref](https://github.com/redhat-cop/aap_configuration_extended/blob/devel/skills/ansible-jinja-no-self-ref/SKILL.md)). Local check (perl, since macOS `grep` here is
  ugrep without back-references) must print nothing:
  `perl -ne 'print "$ARGV:$.: $_" if /^\s+([a-z_]+): "\{\{ \1 \|/; close ARGV if eof' $(find roles playbooks -name '*.yml')`
- **TLS verification is always configurable**: each role has a `<role>_validate_certs` variable (default `true`) for
  the job's own calls (`module_defaults` for `group/kubernetes.core.k8s`, `validate_certs` on every `uri`), plus a
  separate variable for what AO itself verifies (`insecure_skip_tls_verify` on integrations). Expose them in the
  survey; survey answers are strings, so always apply `| bool`. Prefer passing a CA bundle over disabling checks.
- **Integers in API request bodies:** build the body (or parameter block) as one dict expression,
  `body: "{{ {'id': x | int, ...} }}"`. On ansible-core < 2.19 (AAP 2.7's execution environment runs 2.16) a standalone
  `"{{ x | int }}"` renders to a string; booleans, lists and dicts keep their types either way.
- **Local tests match the execution environment:** `.venv` uses Python 3.12 and `requirements-test.txt` (ansible-core
  2.16.x, like ee-supported-rhel9 for AAP 2.7). Re-check the EE's version after AAP upgrades and move the pin with it.
- **Cluster modules:** apply/patch tasks use `redhat.openshift.k8s` (Red Hat's OpenShift collection); lookups and exec use
  `kubernetes.core.k8s_info` / `k8s_exec` (redhat.openshift has none). ansible-lint's `fqcn[canonical]` misreads
  redhat.openshift's action-plugin redirect, hence `# noqa: fqcn[canonical]` on those tasks (verified: the module applies).
  `module_defaults` sets `validate_certs` for both `group/kubernetes.core.k8s` and `redhat.openshift.k8s`.
- Idempotent re-runs: secrets created only when missing; `redhat.openshift.k8s` with `apply: true`.
- Lint target: `ansible-lint` profile `production`, `yamllint`.

## Running
- **Bootstrap:** `playbooks/initialize_automation_platform.yml` (ansible-core only, `ansible.builtin.uri` against the AAP
  REST API) creates the credential type, the two credentials, the project, the localhost inventory and the
  "Configuration as code | Apply Ansible Automation Platform configuration" job template, then launches it. Never assume
  certified collections on the CLI; AAP installs them during project sync. `--check` prints the plan and stops.
  An API launch (`POST .../launch/`) does **not** fill in survey defaults: send them as `extra_vars` (initialize does).
- **Teardown:** `playbooks/cleanup_automation_platform.yml` deletes every object named in `configs/common` and the selected
  areas, never `platform_management` (exact names, site organization only; job history kept;
  `cleanup_automation_platform_keep_common=true` removes only the selected areas). When adding an object type to `configs/`, add it to the
  cleanup's lookup list too.
- **In AAP (normal):** project = this repo; job template per playbook (`playbooks/*.yml`, inventory with localhost);
  credentials: **"OpenShift API (configuration as code)"** (custom type defined in `configs/common/credential_types.yml`) for `openshift_*`
  playbooks, "Red Hat Ansible Automation Platform" for `openshift_automation_platform.yml` (plus the OpenShift API credential for its
  optional virtual machines inventory) / `export_automation_platform.yml`.
  - The localhost inventory's host is defined in `configs/common/inventories.yml` (no repo inventory sync); host variables
    holding a literal `{{` use the dispatch role's escape `{  {`. `inventory/hosts.yml` is for local runs only.
  - The managed "OpenShift or Kubernetes API Bearer Token" type has **no injectors** (container groups and the
    OpenShift Virtualization inventory source only), so it gives playbooks nothing, hence the custom type with host, token and CA.
  - The AAP credential injects `aap_hostname`/`aap_token`/`aap_validate_certs` as extra vars plus `AAP_*` environment variables.
    Its `AAP_REQUEST_TIMEOUT`/`CONTROLLER_REQUEST_TIMEOUT` are empty when the credential has no timeout, and
    `ansible.controller` modules then fail with "request_timeout ... unable to convert to float" (only in AAP, never
    locally): set `request_timeout` explicitly (module_defaults). `ansible.controller` has no CA bundle option; it honours
    `SSL_CERT_FILE` (task `environment`). A `no_log` task hides its error too: register it with `failed_when: false`
    and fail with only its `msg`.
  - The EE must provide the collections' Python deps (`kubernetes` for kubernetes.core); check the
    EE before the first run.
  - Credential type injectors in `configs/` must be tagged `!unsafe` so Ansible doesn't render them on load.
- **Locally (testing):**
  ```bash
  export CONFIGURATION_AS_CODE_SECRETS_FILE=/path/outside/repo/secrets.yml   # see scripts/env.sh header
  source scripts/env.sh
  python3.12 -m venv .venv && .venv/bin/pip install -r requirements.txt -r requirements-test.txt
  ansible-galaxy collection install -r collections/requirements.yml   # needs a hub source; AAP normally does this
  ansible-playbook playbooks/openshift_automation_orchestrator.yml --check
  ```

## Skills
Layout follows redhat-cop/aap_configuration_extended: tool-agnostic `skills/<name>/SKILL.md` (folded `description: >-`)
indexed in `AGENTS.md`; `.claude/skills` is a symlink to `skills/`. Skills in this repo must stay generic (no site
hostnames or names; use `example.com`). Add new skills to `AGENTS.md` under the right group.
**Don't copy upstream redhat-cop skills**: link them (in `AGENTS.md`/here) so they can't drift; only add a local skill
for what's specific to this repo.
- `skills/automation-platform-config-export` – capture the live AAP config into `configs/` with filetree_create.
- Upstream (linked): [ansible-jinja-no-self-ref](https://github.com/redhat-cop/aap_configuration_extended/blob/devel/skills/ansible-jinja-no-self-ref/SKILL.md),
  [export-jt-related-pre-pro](https://github.com/redhat-cop/aap_configuration_extended/blob/devel/skills/export-jt-related-pre-pro/SKILL.md).
- AO only: `skills/automation-orchestrator-install-openshift` (install/size/troubleshoot AO), `skills/automation-orchestrator-platform-integration` (AAP integration + single sign-on),
  `skills/automation-orchestrator-llm-integration` (LLM provider integration), `skills/automation-orchestrator-cve-remediation`
  (CVE remediation workflow, AO workflow definitions).
- Developer Hub only: `skills/automation-developer-hub-install-openshift` (Developer Hub with the Ansible plug-ins and the
  shared RHDH operator role).
- MCP server only: `skills/automation-mcp-install-openshift` (spec.mcp, AnsibleMCPServer recreation, OAuth 2.1).
- x2ansible only: `skills/automation-x2ansible-install-openshift` (plug-in/convertor version pinning, LLM requirements,
  GitHub scopes, publishing to AAP, reviewing converted roles).
- Automation portal only: `skills/automation-portal-install-openshift` (install/troubleshoot the portal operator and
  AutomationPortal, AAP OAuth application and catalog token).

## Documentation style
- Docs and comments: spell a term out on first use with the abbreviation in parentheses, e.g. "Ansible Automation
  Platform (AAP)", then use the abbreviation for the rest of that document. A term used only once stays spelled out.
- Variable names, role names, file names and other identifiers: long names, no abbreviations
  (`automation_orchestrator_*`, `openshift_*`), except names defined by other projects (`aap_hostname`, `infra.aap_*`).
- Strings shown on their own in the AAP UI (task names, survey questions, object descriptions): spelled out.
