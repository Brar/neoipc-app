/**
 * NeoIPC DHIS2 deployment constants.
 *
 * Pinned identifiers and paths that the app depends on. The values
 * are deployment-specific; when the deployment topology changes,
 * verify them against the DHIS2 deployment's own metadata export and
 * its reverse-proxy configuration.
 *
 * The three NeoIPC org-unit roles (Country / Hospital / Department) are
 * identified by **org-unit group code**, not by hierarchy *level*. The
 * level numbers are not a stable contract — the DHIS2
 * `organisationUnitLevels` are partly unnamed/auto-named (level 5 is
 * literally named "5", level 1 is "Reference Centre"), and a department
 * need not sit at a fixed depth (test or hospital-less deployments can
 * place one higher up). neoipcr — the normative data layer — selects
 * departments by `organisationUnitGroups.code:eq:NEO_DEPARTMENT` with no
 * level filter, and the analogous `COUNTRY` / `HOSPITAL` groups identify
 * the other two roles. The pickers and Auto-match mirror that.
 */

/** Org-unit group code for "Country" (id `V9axyIuqqs6`). */
export const COUNTRY_GROUP_CODE = 'COUNTRY'

/** Org-unit group code for "Hospital" (id `OuU4pHxMRe1`). */
export const HOSPITAL_GROUP_CODE = 'HOSPITAL'

/** Org-unit group code for "Department" (id `aYhPCaHuOnT`, "Neonatology Department"). */
export const DEPARTMENT_GROUP_CODE = 'NEO_DEPARTMENT'

/**
 * Code of the org-unit group (UID `H1frxxJMCb4`, "NeoIPC All patients
 * eligible") whose member departments have the birth-weight /
 * gestational-age eligibility criteria disabled — i.e. they
 * intentionally enrol *all* neonates, not just the core
 * very-low-birth-weight / very-preterm cohort. Non-core patients are
 * therefore a meaningful, intentional population only in these
 * departments, so the Partner Report's "include non-core patients"
 * toggle is offered only when at least one selected department belongs
 * to this group (the same `d2:inOrgUnitGroup('NEOIPC_ALL_PATIENTS_ELIGIBLE')`
 * predicate the DHIS2 program rules use).
 */
export const ELIGIBLE_PATIENTS_GROUP_CODE = 'NEOIPC_ALL_PATIENTS_ELIGIBLE'

/**
 * Code of the org-unit group that marks test departments (in the play
 * data, the `*_TEST_TEST2` departments such as `AT_TEST_TEST2`). neoipcr
 * drops the members of this group from the metadata *before* it applies
 * any department filter unless `include_test_data` is set
 * (`dhis2-metadata.R`): a member picked while test data is excluded is left
 * out of the report, and a filter naming only such members fails the render
 * (`neoipcr_empty_department_filter`). The report forms' department
 * pickers therefore leave out the direct members of this group unless
 * "Include test data" is on.
 */
export const TEST_UNITS_GROUP_CODE = 'TEST_UNITS'

/**
 * Code of the organisation-unit attribute that marks a test department on
 * its own: neoipcr drops a unit carrying it with value `true` under the
 * same `include_test_data` rule as a `TEST_UNITS` member
 * (`dhis2-metadata.R` reads group membership **and** this attribute), so
 * the pickers must exclude both kinds together — a department flagged
 * only here is otherwise offered, picked, and then dropped or aborted by
 * the data layer alone.
 */
export const TEST_UNIT_ATTRIBUTE_CODE = 'IsTestunit'

/**
 * Base path under which the new NeoIPC-Reporting service is mounted in
 * the DHIS2 deployment: its reverse proxy forwards this prefix to that
 * service, so changing it here alone breaks the mount.
 * Distinct from `/reporting/api` (legacy `neoipc-reporting-net`),
 * which keeps serving the legacy reportapp-js until end-of-2026.
 */
export const NEOIPC_REPORTING_BASE = '/neoipc/api'
