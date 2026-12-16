# satellite_openscap_compliance

OpenSCAP compliance scans with Red Hat Satellite's compliance features (SCAP content, compliance policies, ARF reports),
run on the hosts by Ansible Automation Platform (AAP) jobs, plus remediation. Satellite remote execution is not used:
the policies use the "manual" deployment, and the scan job installs and configures `foreman_scap_client` on each host
the way Satellite's `theforeman.foreman_scap_client` role does, then runs it; the client uploads the ARF report to the
Satellite OpenSCAP proxy. Follows the Satellite 6.19 guide "Managing security compliance". Collections:
`redhat.satellite`, `kubernetes.core` (Red Hat certified); the SCAP Security Guide remediation playbooks that RHEL ships
also need `ansible.posix` (certified) and `community.general` (`ini_file`; community, as the playbooks are generated
upstream and no certified collection replaces it). Note: Satellite 6.20 drops the OpenSCAP compliance features;
a plain `oscap` scan mode (`satellite_openscap_compliance_scan_mode`) can be added next to `satellite`.

## Entry points (`tasks_from`)

| Tasks | Job template | What it does |
|---|---|---|
| `configure.yml` | "OpenSCAP compliance \| Configure Satellite" (localhost) | Enables and synchronizes the Satellite Client repository per RHEL major version (and optionally a release's BaseOS/AppStream), adds them to the content views, publishes and promotes a new version only when something was added |
| `scan.yml` | "OpenSCAP compliance \| Scan hosts" and "\| Scan selected rules" (target hosts) | Checks the hosts (unreachable/non-RHEL hosts are reported, not failed), installs `rubygem-foreman_scap_client` and `scap-security-guide`, uploads each RHEL major version's data stream as SCAP content (title with the guide's version), creates or updates the policy `OpenSCAP compliance - <profile> - RHEL <major>` with the hosts, sets their OpenSCAP proxy, runs the scan, waits for the ARF reports, prints a pass/fail summary with Satellite links, stores it as job artifacts and publishes HTML reports and `scan.json` (front page data) to the report web server. With `satellite_openscap_compliance_selected_rules`, the policy is `... - selected rules` with a tailoring file `<policy> <hash>` that deselects every other rule of the baseline (rule list read from the host's data stream with `files/profile_rules.py`), so the ARF report in Satellite and on the report site has only those rules (report folder `...-selected-job<ID>`) |
| `remediate.yml` | "OpenSCAP compliance \| Remediate hosts" and "\| Remediate selected rules" (target hosts) | Runs the SCAP Security Guide Ansible remediation for the profile (`profile`) or only the rules that failed in the host's latest ARF report (`failed_rules`, generated with `oscap xccdf generate fix`), in check mode when `satellite_openscap_compliance_check_only` is true; `satellite_openscap_compliance_selected_rules` keeps only the tasks tagged with the listed rule IDs (fails when a rule is not in the baseline) |

## Design choices

- Baselines have readable labels (`satellite_openscap_compliance_profile_labels`, shortened from the data stream
  titles, release-specific ones marked "RHEL 9 only" / "RHEL 10 only"); the survey offers the labels, and the role maps
  them back to profile IDs. Short or full profile IDs are accepted too. Satellite object names keep the profile ID.
- One profile ID per run, applied with each host's own RHEL major version content: policies are per profile and major
  version. Hosts whose content lacks the profile are skipped and reported.
- **Tailoring (default on, survey "Keep passwordless sudo for the automation user"):** for the baselines in
  `satellite_openscap_compliance_tailoring_profiles` (cis, cis_workstation_l2, stig, stig_gui) the scan creates a
  Satellite tailoring file "<policy name> - tailored" per RHEL major that deselects
  `satellite_openscap_compliance_tailoring_deselect_rules` (`sudo_remove_nopasswd`), and the policy uses its tailored
  profile; remediation leaves those rules' tasks out. An existing tailoring file is kept: delete it in Satellite after
  changing the rule list.
- Configure Satellite synchronizes a repository only when it was just enabled or never synchronized successfully, so a
  rerun changes nothing; add the repositories to a Satellite sync plan for regular updates.
- A non-compliant result does not fail the scan job.
- Reports are published with `kubernetes.core.k8s_cp` as a service account limited to the report web server's namespace
  (credential "OpenSCAP compliance - report publisher", created by `openshift_openscap_compliance`).
- Satellite connection: `satellite_server_url` / `satellite_username` / `satellite_password` / `satellite_ca_certificate`
  (credential type "Red Hat Satellite (configuration as code)") or the role variables.
- Proxy host: when the hosts reach the OpenSCAP proxy under another name than its URL, set
  `satellite_openscap_compliance_proxy_host` (the proxy certificate must cover it).
