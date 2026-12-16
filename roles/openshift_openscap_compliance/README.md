# openshift_openscap_compliance

The OpenShift side of the OpenSCAP compliance use case (area `openscap_compliance`): Red Hat Satellite runs OpenSCAP
scans with its compliance policies, and Ansible Automation Platform (AAP) job templates start the scans, publish the
reports and remediate. Collections: `redhat.openshift`, `kubernetes.core`, `ansible.controller` (all Red Hat certified).

Work in progress: the Satellite configuration, scan and remediation playbooks are not written yet.

## What it creates

| Object | Purpose |
|---|---|
| Namespace `openscap-compliance` | Everything below |
| PersistentVolumeClaim, Deployment, Service, Route `openscap-compliance-reports` | Report web server: Red Hat Universal Base Image (UBI) 9 httpd serving the volume; the scan job copies HTML reports and an index page into it (`kubernetes.core.k8s_cp`). Optional source address allowlist on the Route |
| Optional: VirtualMachine + Service `<name>`, Secret `<name>-ssh-key` | Baseline virtual machine (RHEL from the cluster boot source), registered with an activation key (Satellite or Red Hat), the default scan and remediation target. SSH host name `<name>.<namespace>.svc.cluster.local`, which is also the name it registers with |
| Optional, AAP: limit on the job templates "OpenSCAP compliance \| Scan hosts" / "\| Remediate hosts", machine credential "OpenSCAP compliance - baseline virtual machine" | The VM name becomes the default limit (still changeable at launch); a credential with the VM's own SSH key |

## Inputs (see `defaults/main.yml`)

- `openshift_openscap_compliance_report_server` (default `true`), `_report_server_route_host`,
  `_report_server_allowed_cidrs` (the reports show each host's weaknesses; restrict them to trusted networks),
  `_report_server_storage_class`.
- `openshift_openscap_compliance_baseline_vm` (default `false`), `_baseline_vm_name` (a DNS label), registration:
  `_baseline_vm_activation_key`, `_baseline_vm_registration_organization`, `_baseline_vm_registration_server`
  (Satellite host name; installs its `katello-ca-consumer` package first).
- Satellite remote execution: the VM authorizes the Satellite (Capsule) SSH public key, read from
  `https://<registration server>:9090/ssh/pubkey` (or `_baseline_vm_remote_execution_ssh_key`), for the cloud image
  user and root, so Satellite can run "Run OpenSCAP scans" on it. `_satellite_ca_certificate` = PEM CA for that read.
- `openshift_openscap_compliance_baseline_vm_ssh_authorized_keys`: extra public keys, for example the one of the machine
  credential the remediation job template uses for all hosts.
- `openshift_openscap_compliance_platform_set_limit` / `_platform_machine_credential`: AAP changes (need `aap_hostname`
  and `aap_token`). The configure job template sets the limit from `site_openscap_compliance_default_limit` (or the
  site's VM name) again on its next run, so keep the site values in step.

## Notes

- cloud-init runs once per VM: changing the keys or the registration later needs a new VM (delete the VirtualMachine
  and rerun).
- Check mode on the very first run stops at the namespace (the server-side dry run can't create objects in a namespace
  that doesn't exist yet).
- Hardening profiles (CIS, STIG) disable root SSH login and passwordless sudo. Satellite remote execution as root and
  AAP's sudo user can then lose access: use a tailoring file or switch Satellite remote execution to the cloud image
  user with sudo before remediating.
