/**
 * A single org-unit row as fetched by {@link loadOrgUnitRows}. Beyond the
 * `code` the pickers select on, each row carries the data the report
 * forms derive facts from:
 *  - `organisationUnitGroups[code]` — group membership (the Partner
 *    form checks for `NEOIPC_ALL_PATIENTS_ELIGIBLE`);
 *  - `ancestors[code,organisationUnitGroups[code]]` — so a department
 *    can be resolved to its country (the ancestor in the `COUNTRY`
 *    group) for benchmark Auto-match, without depending on hierarchy
 *    depth.
 */
export interface OrgUnitRow {
    id: string
    code: string | null
    displayName: string
    parent?: { displayName: string }
    organisationUnitGroups?: { code: string | null }[]
    ancestors?: {
        code: string | null
        organisationUnitGroups?: { code: string | null }[]
    }[]
}

export interface OrgUnitsPage {
    ous: {
        pager?: { page: number; pageCount: number }
        organisationUnits: OrgUnitRow[]
    }
}

// Per-request page size. The picker pages through *every* page of *every*
// subtree read and accumulates the results, so this is only the request
// granularity — not a cap on how many org units are selectable. This
// replaces the deprecated `paging: false`, which loaded everything in one
// unbounded request.
export const PAGE_SIZE = 500

/**
 * One capture unit of the current account, as `/api/me` lists it. The
 * `path` is the slash-separated chain of UIDs from the root to the unit,
 * so a unit's `path` contains another unit's UID exactly when that other
 * unit is the unit itself or one of its ancestors.
 */
export interface CaptureUnit {
    id: string
    path: string
}

/** Fields of `/api/me` the subtree reads are derived from. */
export const CAPTURE_UNIT_FIELDS = 'organisationUnits[id,path]'

/** The row fields the pickers need (group membership + ancestors). */
export const ORG_UNIT_ROW_FIELDS =
    'id,code,displayName,parent[displayName],' +
    'organisationUnitGroups[code],' +
    'ancestors[code,organisationUnitGroups[code]]'

/** The row fields the name lookup needs. */
export const ORG_UNIT_NAME_FIELDS = 'id,code,displayName'

interface QueryEngine {
    query: (query: unknown) => Promise<unknown>
}

interface MeResult {
    me?: { organisationUnits?: CaptureUnit[] }
}

/**
 * The current account's own capture units, read from `/api/me`. DHIS2
 * 2.42 and later apply `withinUserHierarchy=true` as one condition per
 * capture unit joined with AND (dhis2-core `5dbac13f41`, first in
 * 2.42.0), which for several capture units matches only org units whose
 * path holds **every** one of them — nothing at all for capture units in
 * separate subtrees. The app therefore asks for each capture unit's
 * subtree itself instead of using that parameter anywhere.
 */
const readCaptureUnits = async (
    engine: QueryEngine
): Promise<CaptureUnit[]> => {
    const result = (await engine.query({
        me: { resource: 'me', params: { fields: CAPTURE_UNIT_FIELDS } },
    })) as MeResult
    return result.me?.organisationUnits ?? []
}

/**
 * The capture units that need a read of their own: `path:like:<UID>`
 * already matches the unit **and every descendant** below it (the filter
 * compares case-sensitively and a path lists eleven-character UIDs
 * between slashes), so a capture unit beneath another capture unit adds
 * no org unit the outer read will not return, and needs no read of its
 * own. Order follows `/api/me`.
 */
export const captureUnitsToRead = (units: CaptureUnit[]): CaptureUnit[] =>
    units.filter(
        (unit) =>
            !units.some(
                (other) =>
                    other.id !== unit.id &&
                    (unit.path.includes(`/${other.id}/`) ||
                        unit.path.endsWith(`/${other.id}`))
            )
    )

/**
 * One page of the org-unit query for one capture unit's subtree: the
 * org-unit **group** that identifies the role (Country / Hospital /
 * Department) intersected with `path:like:<UID>`, which restricts the
 * answer to that capture unit and its descendants. The DHIS2 Web API
 * joins repeated `filter` parameters with AND —
 * `WebOptions.getRootJunction()` only returns OR when the caller asks
 * for it, which no request here does — so the group filter still applies
 * inside the subtree. This mirrors neoipcr's metadata query
 * (`organisationUnitGroups.code:eq:NEO_DEPARTMENT`) scoped to the user's
 * own units — role by group membership, never hierarchy level, which is
 * not a stable contract (see `dhis2Constants`).
 */
export const orgUnitsPageQuery = (
    groupCode: string,
    captureUnitId: string,
    fields: string,
    page: number
) => ({
    ous: {
        resource: 'organisationUnits',
        params: {
            filter: [
                `organisationUnitGroups.code:eq:${groupCode}`,
                `path:like:${captureUnitId}`,
            ],
            fields,
            // Deterministic order so pages don't overlap or skip rows.
            order: 'id:asc',
            pageSize: PAGE_SIZE,
            page,
        },
    },
})

/**
 * Every org unit of group `groupCode` within the current user's
 * hierarchy, for the pickers and the name lookup alike: read `/api/me`
 * for the account's capture units, then one paged read per capture unit
 * that is not beneath another one, and join the answers by UID.
 *
 * Every request carries the capture unit's own `path:like:` filter:
 * **which org units take part in NeoIPC is not every account's business**,
 * so nothing is ever read instance-wide and filtered afterwards — the
 * same confidentiality boundary `withinUserHierarchy` was meant to
 * enforce, restored on the versions where it broke. A failed read of any
 * one capture unit rejects the whole load (the caller shows the error):
 * a partial answer must not read as "no departments".
 */
export const loadOrgUnitRows = async (
    engine: QueryEngine,
    groupCode: string,
    fields: string
): Promise<OrgUnitRow[]> => {
    const captureUnits = captureUnitsToRead(await readCaptureUnits(engine))
    const rowsById = new Map<string, OrgUnitRow>()
    for (const unit of captureUnits) {
        let page = 1
        let pageCount = 1
        do {
            const result = (await engine.query(
                orgUnitsPageQuery(groupCode, unit.id, fields, page)
            )) as unknown as OrgUnitsPage
            for (const row of result.ous.organisationUnits) {
                rowsById.set(row.id, row)
            }
            pageCount = result.ous.pager?.pageCount ?? 1
            page += 1
        } while (page <= pageCount)
    }
    return [...rowsById.values()]
}

/**
 * `true` if any of `selectedCodes` resolves to a row that belongs to the
 * org-unit group `groupCode`. Used to gate the Partner Report's
 * "include non-core patients" toggle on membership of
 * `NEOIPC_ALL_PATIENTS_ELIGIBLE`. Rows not present in `rows` (not yet
 * loaded, or outside the user's scope) simply don't contribute.
 */
export const anySelectedInGroup = (
    rows: OrgUnitRow[],
    selectedCodes: string[],
    groupCode: string
): boolean => {
    const selected = new Set(selectedCodes)
    return rows.some(
        (row) =>
            row.code !== null &&
            selected.has(row.code) &&
            (row.organisationUnitGroups ?? []).some(
                (group) => group.code === groupCode
            )
    )
}

/**
 * Distinct ancestor-country codes of the selected org-units. A
 * department's country is the ancestor that belongs to the `COUNTRY`
 * org-unit group (`countryGroupCode`) — resolved by group membership,
 * not by hierarchy level, so it holds regardless of how deep the
 * department sits. Codeless ancestors and unmatched selections are
 * skipped. Feeds the benchmark Auto-match country comparison.
 */
export const ancestorCountryCodesForSelection = (
    rows: OrgUnitRow[],
    selectedCodes: string[],
    countryGroupCode: string
): string[] => {
    const selected = new Set(selectedCodes)
    const countries = new Set<string>()
    for (const row of rows) {
        if (row.code === null || !selected.has(row.code)) continue
        for (const ancestor of row.ancestors ?? []) {
            const isCountry = (ancestor.organisationUnitGroups ?? []).some(
                (group) => group.code === countryGroupCode
            )
            if (isCountry && ancestor.code) {
                countries.add(ancestor.code)
            }
        }
    }
    return [...countries]
}

/**
 * The set of pickable `code`s in `rows`: those with a non-empty code that do
 * not belong to any group in `excludeGroupCodes`. `OrganisationUnitMultiSelect`
 * shares one call across the option list, the crash-guard on `selected`, and
 * the selection reconciliation, so all three agree on exactly what is
 * currently pickable.
 */
export const pickableCodeSet = (
    rows: OrgUnitRow[],
    excludeGroupCodes: readonly string[]
): Set<string> => {
    const excluded = new Set(excludeGroupCodes)
    const codes = new Set<string>()
    for (const row of rows) {
        if (row.code === null || row.code === '') continue
        const inExcluded = (row.organisationUnitGroups ?? []).some(
            (group) => group.code !== null && excluded.has(group.code)
        )
        if (!inExcluded) codes.add(row.code)
    }
    return codes
}

/**
 * The selection the picker should hold, given what is currently pickable.
 *
 * Two rules, in order:
 *  - with `collapseWhenSingle` and exactly one pickable option, that option —
 *    it is the only valid non-empty selection, so it is taken rather than
 *    asked for;
 *  - otherwise the current selection minus anything no longer pickable (a
 *    decommissioned unit, or a test department once "Include test data" is
 *    switched off).
 *
 * Pure, so the picker's reconciliation can be reasoned about and tested without
 * a data engine or a rendered component. Returns a new array; compare it to the
 * current selection by **contents**, not length — replacing an unavailable code
 * with the single available one leaves the length at 1.
 */
export const desiredSelection = (
    rows: OrgUnitRow[],
    excludeGroupCodes: readonly string[],
    selectedCodes: string[],
    collapseWhenSingle: boolean
): string[] => {
    const available = pickableCodeSet(rows, excludeGroupCodes)
    if (collapseWhenSingle && available.size === 1) return [...available]
    return selectedCodes.filter((code) => available.has(code))
}

/**
 * True when `rows` has coded units but every one is removed by
 * `excludeGroupCodes` — i.e. the picker is empty *because of the exclusion*,
 * not because the scope is empty. Drives the Partner and Validation forms'
 * "all your departments are excluded test units" notice, so a non-admin
 * scoped only to test units gets an explanation instead of a silent empty
 * picker.
 */
export const allCodedUnitsExcluded = (
    rows: OrgUnitRow[],
    excludeGroupCodes: readonly string[]
): boolean =>
    pickableCodeSet(rows, []).size > 0 &&
    pickableCodeSet(rows, excludeGroupCodes).size === 0
