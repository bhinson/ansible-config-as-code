# openshift_automation_x2ansible

Deploys [x2ansible](https://x2ansible.github.io) on OpenShift. It converts Chef, Puppet and Salt code to Ansible with a
large language model (LLM).

- **User interface:** the community x2a plug-ins for Red Hat Developer Hub (RHDH), in their own Backstage instance
  ("Conversion Hub" page and a "conversion project" software template).
- **Work:** each migration phase (init, analyze, migrate, publish) runs the `x2a-convertor` image as a Kubernetes Job in
  the same namespace. The Job clones the source repository and pushes results with the signed-in user's GitHub token.
- **Publish:** a dedicated Ansible Automation Platform (AAP) user ("Organization Project Admin" in the chosen
  organization, default `Default`) creates an AAP project for each migration.

The x2a plug-ins and the convertor are community projects, not supported by Red Hat. Source technologies: Chef, Puppet
and PowerShell have analyzers; Salt is accepted, but its analyzer is still a placeholder upstream (init works, analyze
returns "Salt analysis not available"). Collections: `redhat.openshift`,
`kubernetes.core`, `ansible.platform` (all Red Hat certified).

## What it creates

| Object | Purpose |
|---|---|
| RHDH operator (shared role `openshift_automation_developer_hub_operator`) | Installs or adopts the operator |
| Namespace, ServiceAccount `x2a-sa`, Role/RoleBinding, ClusterRole `x2a-list-pods-<namespace>` | The backend creates Jobs and temporary Secrets; the plug-in's connection test lists pods |
| AAP user `x2ansible` + role + token, Secret `<name>-platform-user` | Publishing; a token is created only when the stored one is missing or rejected |
| Secret `<name>-secrets` | GitHub OAuth app, LLM and AAP settings (environment variables) |
| ConfigMap `<name>-ca-bundle` | Cluster root CA + AAP CA, trusted by the backend and every Job |
| ConfigMaps `<name>-app-config`, `<name>-dynamic-plugins`, Backstage `<name>` | The instance (Route `backstage-<name>`) |
| Optional: VirtualMachine + Service `x2ansible-target`, Secret `x2ansible-target-ssh-key`, AAP machine credential + inventory "x2ansible - target virtual machine" | A RHEL host for running converted roles (registered with an activation key, to Satellite or Red Hat) |

## Inputs (see `defaults/main.yml`)

- LLM: `openshift_automation_x2ansible_llm_provider` `openai` (`_llm_url` with `/v1`, `_llm_token`) or `vertex_ai`
  (`_vertex_project`, `_vertex_location`, `_vertex_credentials` = Google credentials JSON, stored in Secret
  `<name>-llm-credentials` and passed to the Jobs as `VERTEXAI_CREDENTIALS`), plus `_llm_model` (LiteLLM name).
  x2a copies the LLM and AAP settings into a per-project Secret when a project is created: after changing them,
  create the projects again (their retries keep the old values).
- `openshift_automation_x2ansible_convertor_extra_python_packages`: non-empty = custom convertor image built in the
  cluster (BuildConfig + ImageStream `x2a-convertor`, internal registry). Vertex AI with the pinned image needs
  `["google-cloud-aiplatform>=1.38"]` ("No module named 'vertexai'" otherwise).
- Plug-in 2.0.0 ignores `x2a.kubernetes.deploymentPatch`, so the Jobs don't get the CA bundle: set
  `openshift_automation_x2ansible_platform_verify_ssl: false` when the AAP certificate isn't publicly trusted. The convertor is a multi-step
  agent: the model must handle tool calling and forced tool use (`tool_choice` "required") reliably. Tested: Claude
  Sonnet 4.5 on Vertex AI works; smaller open-weight models (14B to 120B) didn't write the migration plan; Claude Sonnet
  5.5 rejects forced tool use.
- Sign-in: `openshift_automation_x2ansible_github_client_id` / `_github_client_secret`. Create a GitHub OAuth app with
  the x2ansible URL as homepage and `<URL>/api/auth/github/handler/frame` as callback (the job output shows both).
  Without one, `openshift_automation_x2ansible_allow_guest_sign_in: true` deploys with guest sign-in (Git steps fail).
- `openshift_automation_x2ansible_github_scopes` (default `[repo]`): extra scopes requested at GitHub sign-in. x2a
  pushes results with the user's token, so without write scope the push fails with "Invalid username or token".
- On reruns an empty LLM token or GitHub client secret keeps the stored one.
- `openshift_automation_x2ansible_resource_profile`: `small` lowers CPU requests for x2ansible and the Jobs.
- Images: the convertor tag is pinned (`sha-<commit>`; upstream has no version tags); plug-in tag
  `bs_<Backstage version>__<plug-in version>` must match the Backstage version of the RHDH release. The two must also
  match each other: plug-in 2.0.0's Job script expects the pre-collection role layout, so the convertor is pinned to the
  last image before that change (see defaults). Change them together.

## Running a converted role

After x2ansible publishes a migration, AAP has a project for it. Create a job template with that project, the inventory
and the machine credential "x2ansible - target virtual machine", and launch it.

## Remove

Delete the namespace (Jobs, Secrets and the database go with it), the ClusterRole and ClusterRoleBinding labelled
`app.kubernetes.io/part-of=x2ansible`, the AAP user and the projects it published, the target VM's
AAP inventory and credential, and its Satellite or Red Hat registration.
