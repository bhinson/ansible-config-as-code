---
name: automation-x2ansible-install-openshift
description: >-
  Install, configure or troubleshoot x2ansible (Chef, Puppet and Salt to Ansible conversion with a large language model)
  on OpenShift with the openshift_automation_x2ansible role - x2a plug-ins for Red Hat Developer Hub, convertor Jobs and
  image pinning, LLM provider (OpenAI-compatible or Vertex AI), GitHub sign-in and scopes, publishing to Ansible
  Automation Platform (AAP), target virtual machine, and reviewing converted roles. Use when editing that role or
  debugging a conversion phase (init, analyze, migrate, publish).
---

# x2ansible on OpenShift

Role: `roles/openshift_automation_x2ansible` (playbook `playbooks/openshift_automation_x2ansible.yml`, area
`automation_x2ansible`, job template "x2ansible | Install on OpenShift"). Read the role README first.

## How it works
- The user interface is the community x2a plug-ins for Red Hat Developer Hub (RHDH) in their own Backstage instance
  ("Conversion Hub" page, "Infrastructure Conversion Project" template). Each phase runs the `x2a-convertor` image as a
  Kubernetes Job in the same namespace; the Job clones the source repository, runs the phase and pushes results with the
  **signed-in user's Git token**, then reports to the backend Service (`x2a.callbackBaseUrl`).
- Phases: init (repository scan -> `migration-plan.md`), analyze (per module -> module plan), migrate (role +
  ansible-lint/APME validation with auto-fix), publish (Ansible project, push, AAP project + sync). Each project writes
  into its own folder (`<tech>-example-<id>/`), so using the source branch as target branch doesn't overwrite sources.
- **Projects snapshot settings:** when a project is created, the plug-in copies `x2a.credentials` (LLM, AAP) into
  Secret `x2a-project-secret-<project>` and the user's Git token into the project. Retries keep those values: after
  changing the LLM settings or the GitHub scopes, **create the project again**.

## Version pinning (plug-in and convertor must match)
- Plug-in OCI tags are `bs_<Backstage version>__<plug-in version>`; RHDH 1.10 = Backstage 1.49.4 = plug-in 2.0.x.
  Plug-in 2.1.0+ needs Backstage 1.54 (RHDH 2.1).
- Plug-in 2.0.0's Job script expects migrated roles at `modules/<module>/ansible/roles/<role>`. Convertor commit
  3055b1f (2026-10-15, "ansible creator usage") moved them into a collection
  (`ansible/collections/ansible_collections/x2a/project/roles/<role>`); with a newer image, publish fails with
  "Migrated role not found ... migrate phase must complete first". Pin the last image before it (`sha-e5126c8`).
  Upstream publishes commit tags only (`sha-<commit>`).
- That image's LiteLLM (1.102) imports the Vertex AI SDK, but the image ships google-cloud-aiplatform 1.13 without
  `vertexai` ("No module named 'vertexai'"). `openshift_automation_x2ansible_convertor_extra_python_packages:
  ["google-cloud-aiplatform>=1.38"]` builds pinned image + packages in the cluster (BuildConfig, ImageStream
  `x2a-convertor`, tag with a hash of the package list; `UV_NO_SYNC=1` keeps `uv run` from undoing it).
- Plug-in 2.0.0 ignores `x2a.kubernetes.deploymentPatch`: Jobs get no extra volumes or environment variables, so
  everything a Job needs must come through `x2a.credentials` (copied into the project Secret as environment variables).

## LLM
- The convertor is a multi-step agent: it needs reliable tool calling, structured output and **forced tool use**
  (`tool_choice` "required" in its goal validation). Tested: Claude Sonnet 4.5 works; mid-size open-weight models
  (14B-120B) answer but don't call the file-writing tool ("Migration plan was not created"); Claude Sonnet 5.5 rejects
  forced tool use. A single tool-call probe or the convertor's `health-check` is not enough: test a real init phase in a
  throwaway pod against a small repository.
- Vertex AI: LiteLLM reads `VERTEXAI_PROJECT`, `VERTEXAI_LOCATION` and `VERTEXAI_CREDENTIALS` (the credentials JSON as
  text, service account key or application default credentials), so no file mount is needed. Don't pass an empty
  `REASONING_EFFORT` (Claude rejects it).
- Plan time estimates ("1-2 hours") are LLM-written person-hours, not machine time (init minutes, migrate minutes).

## Sign-in and Git
- GitHub OAuth app; request write scope with `additionalScopes: [repo]` (`openshift_automation_x2ansible_github_scopes`).
  Without it the push fails with "Invalid username or token. Password authentication is not supported". Users must sign
  in again (GitHub asks for the new scope; else revoke the app and sign in) and recreate the projects.
- The x2a REST API (`/api/x2a`, OpenAPI in rhdh-plugins `workspaces/x2a/plugins/x2a-backend/src/schema/openapi.yaml`)
  rejects Backstage service tokens: "This endpoint does not allow 'service' credentials". Automation needs a user
  identity (for example the x2a MCP tools with OAuth dynamic client registration).

## Source technologies
- Chef, Puppet and PowerShell have analyzers. Salt is accepted, but `src/inputs/salt.py` is a placeholder: init works,
  analyze returns "Salt analysis not available"; migrate still works for simple states.

## Publishing and running in AAP
- Publish creates/updates one AAP project per x2a project (named after the project folder) as the dedicated user;
  no job template. Create job templates from it (target inventory + machine credential, become).
- The generated project lists no collections, and AAP installs collections only from `collections/requirements.yml` at
  the **repository root**; add it there (and mirror the collections in the private automation hub if projects only use
  the private hub).
- Migrated roles may generate `aap-configuration/controller_credential_types.yml` + `controller_credentials.yml` for
  secrets they found hardcoded (injected as extra vars, checked by `validate_credentials.yml`): create them in AAP and
  attach them to the job template.

## Reviewing converted roles (bugs seen on RHEL 9 targets)
Validation (ansible-lint, APME) doesn't check variables, templates or runtime behavior. Review before running:
- Variables used but never defined; templates referenced but missing; inconsistent variable names (`cache_x` vs `x`).
- Distribution details: packages that don't exist on the target (old RHEL 7-era names), service names (`redis@` vs
  `redis`), directory ownership the RHEL package uses (SELinux denials such as `dac_override`).
- Argument specs that describe a dict of named entries as flat options (the role then rejects its own defaults).
- Jinja whitespace with `trim_blocks`: `{% endif %}` at a line end swallows the newline.
- Newer collection parameters (`community.postgresql` 4+: `login_db` on postgresql_user/_privs, not on postgresql_db).
- Application/platform gaps the original code had too: Python version, unpinned dependencies, PostgreSQL `pg_hba`
  (RHEL default ident; PostgreSQL 13 stores md5 passwords).
- Check idempotency: run the job twice; a task that changes every run (often a service start) means the service dies.

## Troubleshooting
- Job logs: `oc logs -n <ns> job/<job>` (the UI only shows the final error); `ERROR_MESSAGE` in the Job script maps to
  the message the UI shows. The Job script is in the Job's container args.
- Projects stuck on an old token or LLM setting: recreate the project (see snapshot above).
- Throwaway tests: a Pod with the convertor image, `args: [health-check]`, or `git clone` + `uv run app.py init ...`.
