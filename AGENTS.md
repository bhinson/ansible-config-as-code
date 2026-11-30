# Agent instructions

Repo conventions, layout and how to run things: [CLAUDE.md](CLAUDE.md). Skills live in [skills/](skills/) as
`skills/<name>/SKILL.md` (tool-agnostic; same layout works for Claude Code, Cursor, Codex, etc.;
`.claude/skills` is a symlink to `skills/`). Read a skill only when its task comes up.

## Ansible Automation Platform
- Exporting live Ansible Automation Platform (AAP) objects into an area under `configs/` (back up as code, migrate, start managing existing objects): follow
  [skills/automation-platform-config-export/SKILL.md](skills/automation-platform-config-export/SKILL.md).
- Single job template / workflow plus related objects between environments (pre-production to production): upstream
  [export-jt-related-pre-pro](https://github.com/redhat-cop/aap_configuration_extended/blob/devel/skills/export-jt-related-pre-pro/SKILL.md).

Upstream skills from [redhat-cop/aap_configuration_extended](https://github.com/redhat-cop/aap_configuration_extended/tree/devel/skills)
are linked, never copied, so they stay current.

## Automation Orchestrator (only when working on it)
- Installing Automation Orchestrator (AO) on OpenShift, `roles/openshift_automation_orchestrator`, PostgreSQL/Temporal problems, connection sizing:
  follow [skills/automation-orchestrator-install-openshift/SKILL.md](skills/automation-orchestrator-install-openshift/SKILL.md).
- Connecting AO to AAP, `roles/automation_orchestrator_configuration`, integration and single sign-on failures, AO REST API calls: follow
  [skills/automation-orchestrator-platform-integration/SKILL.md](skills/automation-orchestrator-platform-integration/SKILL.md).
- Connecting AO to a large language model (LLM) provider, `roles/automation_orchestrator_llm_integration`, model
  discovery and LLM integration failures: follow
  [skills/automation-orchestrator-llm-integration/SKILL.md](skills/automation-orchestrator-llm-integration/SKILL.md).
- AO CVE remediation workflow (`roles/automation_orchestrator_cve_remediation`, playbooks `cve_remediation_*.yml`),
  AO workflow definitions and run debugging: follow
  [skills/automation-orchestrator-cve-remediation/SKILL.md](skills/automation-orchestrator-cve-remediation/SKILL.md).
- Any AO API work: the OpenAPI specification at `https://<AO host>/api_docs/v1/openapi.json` is the documented contract.

## Ansible automation portal (only when working on it)
- Installing Ansible automation portal on OpenShift, `roles/openshift_automation_portal`, the AutomationPortal custom
  resource, portal sign-in or catalog synchronization failures: follow
  [skills/automation-portal-install-openshift/SKILL.md](skills/automation-portal-install-openshift/SKILL.md).

## Red Hat Developer Hub (only when working on it)
- Developer Hub with the Ansible plug-ins (`roles/openshift_automation_developer_hub`), the shared RHDH operator role
  (`roles/openshift_automation_developer_hub_operator`), sign-in, plug-in or catalog failures: follow
  [skills/automation-developer-hub-install-openshift/SKILL.md](skills/automation-developer-hub-install-openshift/SKILL.md).

## MCP server for Ansible Automation Platform (only when working on it)
- Deploying or configuring the MCP server on an operator-based AAP (`roles/openshift_automation_mcp`), `spec.mcp` /
  AnsibleMCPServer, OAuth 2.1 sign-in, certificate errors: follow
  [skills/automation-mcp-install-openshift/SKILL.md](skills/automation-mcp-install-openshift/SKILL.md).

## Automation intelligent assistant (only when working on it)
- Enabling the Lightspeed chat on an operator-based AAP (`roles/openshift_automation_intelligent_assistant`),
  `spec.lightspeed` / AnsibleLightspeed, chatbot configuration Secret, LLM changes: read the role's README.

## x2ansible (only when working on it)
- x2ansible on OpenShift (`roles/openshift_automation_x2ansible`): x2a plug-ins for Red Hat Developer Hub, convertor
  Jobs, GitHub sign-in, dedicated AAP user: read the role's README and
  [skills/automation-x2ansible-install-openshift](skills/automation-x2ansible-install-openshift/SKILL.md) (version
  pinning, LLM requirements, reviewing converted roles).

## Always
- **Never** write self-referential Jinja under task `vars:` (`key: "{{ key | default([]) }}"`); it causes recursive
  template loops. Follow upstream [ansible-jinja-no-self-ref](https://github.com/redhat-cop/aap_configuration_extended/blob/devel/skills/ansible-jinja-no-self-ref/SKILL.md) and run the
  perl check in [CLAUDE.md](CLAUDE.md) (Conventions).
- **Names, never IDs** for object references, selectors and extra vars.
- Roles stay generic: no site hostnames, storage classes or org names in role defaults or skills. Site values go only
  in `configs/common/00_settings.yml`; areas are selected with `site_configuration_areas` (see `configs/README.md`).
- Nothing secret is committed (see `.gitignore`).
