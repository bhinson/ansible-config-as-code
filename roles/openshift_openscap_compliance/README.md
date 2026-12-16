# openshift_openscap_compliance

The OpenShift side of the OpenSCAP compliance use case (area `openscap_compliance`). Red Hat Satellite holds the SCAP
content, compliance policies and ARF reports; Ansible Automation Platform (AAP) job templates run the scans on the hosts
and remediate (role `satellite_openscap_compliance`). This role deploys the report web server, optional baseline
virtual machines and the AAP objects that depend on them. Collections: `redhat.openshift`, `kubernetes.core`,
`ansible.controller` (all Red Hat certified).

## What it creates

| Object | Purpose |
|---|---|
| Namespace `openscap-compliance` | Everything below |
| PersistentVolumeClaim, ConfigMap, Deployment, Service, Route `openscap-compliance-reports` | Report web server: Red Hat Universal Base Image (UBI) 9 httpd serving the volume. Each scan adds a folder `<date>-<time>-<baseline>[-selected]-job<ID>/` with one HTML report per host, `summary.html` and `scan.json`. Front page (ConfigMap `<name>-frontend`, static HTML/CSS/JavaScript, no build step): scans newest first with baseline, scope, hosts, status and score, links to the reports, the summary and Satellite, and optional "Remediate" links (`openshift_openscap_compliance_report_portal_url`) to the automation portal launch page `<portal>/self-service/create/templates/default/<job template entity name>?formData={...}` with hosts, baseline and (for selected-rules scans) the rules filled in. It reads the directory listing at `/scans/`, so the retention CronJob needs no index update. Optional source address allowlist on the Route |
| CronJob `openscap-compliance-reports-retention` | Daily: deletes scan folders older than the retention (default 30 days). Mounts the same ReadWriteOnce volume, so it runs on the web server's node (pod affinity) |
| ServiceAccount, Role, RoleBinding, token Secret `openscap-compliance-report-publisher` | The scan job publishes with this account: get/list pods and Routes, exec into pods, in this namespace only (`kubernetes.core.k8s_cp`) |
| Optional: VirtualMachine + Service per selected RHEL release (9, 10), Secret `openscap-compliance-baseline-ssh-key` | Baseline virtual machines (RHEL from the cluster boot source `rhel<major>`), registered with an activation key (Satellite or Red Hat), the default scan and remediation targets. SSH host name `<name>.<namespace>.svc.cluster.local`, also the name they register with. One SSH key pair for all of them |
| AAP: limit on "OpenSCAP compliance \| Scan hosts" / "\| Scan selected rules" / "\| Remediate hosts" / "\| Remediate selected rules"; machine credential "OpenSCAP compliance - baseline virtual machine"; credential "OpenSCAP compliance - report publisher" filled in | The VM names become the default limit (comma-joined, changeable at launch); a credential with the VMs' SSH key (cloud image user, sudo); the publisher token, API URL and CA |
| Optional, AAP: notification template "OpenSCAP compliance - email report" | Email on success and failure of the scan job template, body from the scan's job artifacts (summary lines, report URL). SMTP settings from the credential "OpenSCAP compliance - SMTP server" (`smtp_*`) |

## Inputs (see `defaults/main.yml`)

- `openshift_openscap_compliance_report_server` (default `true`), `_report_server_route_host`,
  `_report_server_allowed_cidrs` (the reports show each host's weaknesses; restrict them to trusted networks),
  `_report_server_storage_class`, `_report_retention_days` (default 30).
- `openshift_openscap_compliance_baseline_vm_releases`: list or newline/comma-separated string of `RHEL 9` / `RHEL 10`
  (the install survey's multiple-select answer); `_baseline_vm_rhel9_name` / `_baseline_vm_rhel10_name`, each used only
  when its release is selected. Registration: `_baseline_vm_activation_key`, `_baseline_vm_registration_organization`,
  `_baseline_vm_registration_server` (Satellite host name; installs its `katello-ca-consumer` package first). The
  activation key's content view needs each release's repositories (BaseOS, AppStream, Satellite Client).
- `openshift_openscap_compliance_baseline_vm_ssh_authorized_keys`: extra public keys.
- AAP (need `aap_hostname` / `aap_token`): `_platform_set_limit`, `_platform_machine_credential`,
  `_platform_report_credential` (default `true`), `_email` + `_email_recipients`. The configure job template sets the
  limit from the site values again on its next run, so keep them in step.

## Design choices and notes

- **No sign-in on the report site** (design choice): anyone who reaches the Route can read the reports. Limit it with
  the source address allowlist. Possible next step: an OpenShift OAuth proxy sidecar in front of httpd (sign-in with
  cluster accounts) with a reencrypt Route.
- **Removing a VM is manual:** deselecting a release never deletes its VM. Delete it by hand:
  `oc delete vm <name> -n <namespace>` (its disk goes with it), `oc delete service <name> -n <namespace>`, and the host
  in Satellite (Hosts > All Hosts > Delete), then rerun the install job template so the default limit drops the name.
- cloud-init runs once per VM: changing the keys or the registration later needs a new VM (delete it and rerun).
- Check mode on the very first run stops at the namespace (the server-side dry run can't create objects in a namespace
  that doesn't exist yet).
- Hardening profiles: `cis_server_l1` keeps passwordless sudo; `cis` and `stig` remove `NOPASSWD` (rule
  `sudo_remove_nopasswd`), so after remediating with them AAP needs a become password (or a tailoring file that
  deselects that rule). All of them disable root SSH login; AAP never logs in as root.
