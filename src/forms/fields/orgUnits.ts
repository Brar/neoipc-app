import {
    TEST_UNIT_ATTRIBUTE_CODE,
    TEST_UNITS_GROUP_CODE,
} from '../../config/dhis2Constants'

/**
 * A single org-unit row as fetched by {@link loadOrgUnitRows}. Beyond the
 * `code` the pickers select on, each row carries the data the report
 * forms derive facts from:
 *  - `organisationUnitGroups[code]` — group membership (the Partner
 *    form checks for `NEOIPC_ALL_PATIENTS_ELIGIBLE`);
 *  - `ancestors[code,organisationUnitGroups[code]]` — so a department
 *    can be resolved to its country (the ancestor in the `COUNTRY`
 *    group) for benchmark Auto-match, without depending on hierarchy
 *    depth;
 *  - `testUnitMarked` — set on a row the picker's test-department lookup
 *    marked: the picker asked for the **ids of the test departments** and this
 *    row's id came back. `pickableCodeSet` drops such a row while
 *    `TEST_UNITS` is excluded, the way `TEST_UNITS` membership is dropped.
 *    Absent where the caller did not ask for the marks.
 */
export interface OrgUnitRow {
    id: string
    /**
     * DHIS2 leaves the key out of the answer where the unit has no code, so
     * the value is `null`, an empty string, or the key missing altogether —
     * all three mean "no code", and every reader tests all three.
     */
    code?: string | null
    displayName: string
    parent?: { displayName: string }
    organisationUnitGroups?: { code: string | null }[]
    testUnitMarked?: boolean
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
 * Subtree reads in flight at once within one {@link loadOrgUnitRows} call —
 * the bound of one picker, not of the form around it: pickers of one form
 * share only the `/api/me` read, so a form holding several pickers can have
 * the sum of their reads in flight on one DHIS2 instance. One account can
 * hold hundreds of capture units; four keeps a load quick without the app
 * hammering the server.
 */
const SUBTREE_READ_CONCURRENCY = 4

/**
 * Runs `tasks` with at most `limit` of them in flight and answers their
 * results in task order. Once a task rejects, no task that has not
 * started begins; the tasks already in flight run on and their answers
 * go unread, so a failing instance is not handed a queue of reads whose
 * results nobody will read.
 */
const runBounded = async <T>(
    tasks: (() => Promise<T>)[],
    limit: number
): Promise<T[]> => {
    const results: T[] = []
    let next = 0
    let stopped = false
    const worker = async (): Promise<void> => {
        while (!stopped && next < tasks.length) {
            const index = next
            next += 1
            try {
                results[index] = await tasks[index]()
            } catch (error) {
                stopped = true
                throw error
            }
        }
    }
    const workers: Promise<void>[] = []
    for (let i = 0; i < Math.min(limit, tasks.length); i += 1) {
        workers.push(worker())
    }
    await Promise.all(workers)
    return results
}

/**
 * In-flight `/api/me` reads by engine: two pickers of one form start
 * together and share one read. Only the in-flight promise is held — the
 * entry goes when the read settles, so sharing covers the in-flight
 * overlap and never a past read.
 */
const captureUnitReads = new WeakMap<QueryEngine, Promise<CaptureUnit[]>>()

/**
 * The current account's own capture units, read from `/api/me`. DHIS2
 * 2.42.0 to 2.43.2.1 apply `withinUserHierarchy=true` as one condition
 * per capture unit joined with AND (introduced in dhis2-core
 * `5dbac13f41`, repaired in 2.43.3 by `1a38963c1b`), which for several
 * capture units matches only org units whose
 * path holds **every** one of them — nothing at all for capture units in
 * separate subtrees. The app therefore asks for each capture unit's
 * subtree itself instead of using that parameter anywhere.
 */
const readCaptureUnits = (engine: QueryEngine): Promise<CaptureUnit[]> => {
    const inFlight = captureUnitReads.get(engine)
    if (inFlight !== undefined) {
        return inFlight
    }
    const shared = engine
        .query({
            me: { resource: 'me', params: { fields: CAPTURE_UNIT_FIELDS } },
        })
        .then((result) => {
            captureUnitReads.delete(engine)
            return ((result as MeResult).me?.organisationUnits ?? [])
        })
        .catch((error: unknown) => {
            captureUnitReads.delete(engine)
            throw error
        })
    captureUnitReads.set(engine, shared)
    return shared
}

/**
 * The capture units that need a read of their own: `path:like:<UID>`
 * already matches the unit **and every descendant** below it (the filter
 * compares case-sensitively and a path lists eleven-character UIDs
 * between slashes), so a capture unit beneath another capture unit adds
 * no org unit the outer read will not return, and needs no read of its
 * own. A unit whose id is missing or blank gets nothing either: with
 * nothing behind it, `path:like:` is an unfiltered read over the whole
 * instance. Order follows `/api/me`.
 */
export const captureUnitsToRead = (units: CaptureUnit[]): CaptureUnit[] =>
    units.filter(
        (unit) =>
            !!unit.id &&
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
 * The read for the `IsTestunit` attribute's id: the organisation-unit
 * attribute definition by code, `id` only. The picker asks for the **ids of
 * the test departments**, and the marked read below filters on this id
 * (`<id>:eq:true`), so it reads no attribute value (see
 * {@link loadOrgUnitRows}). An empty answer marks no department, leaving
 * group membership alone to decide; a failed read rejects the whole load.
 */
const testUnitAttributeIdQuery = () => ({
    attr: {
        resource: 'attributes',
        params: {
            filter: [
                `code:eq:${TEST_UNIT_ATTRIBUTE_CODE}`,
                'organisationUnitAttribute:eq:true',
            ],
            fields: 'id',
        },
    },
})

interface TestUnitAttributeIdResult {
    attr?: { attributes?: { id: string }[] }
}

/**
 * One page of the marked-departments read for one capture unit: the ids of the
 * org units carrying the `IsTestunit` attribute as true within the subtree,
 * `id` only. The `true` comparison runs in DHIS2's `:eq:true` attribute filter
 * — the same filter neoipcr applies (`dhis2-metadata-orgunits.R`) — so the app
 * reads ids, never values. Scoped to one capture unit with `path:like:<UID>`
 * like every org-unit read here, and intersected with the group-filtered rows
 * by id, so it needs no group filter of its own.
 */
const markedOrgUnitsPageQuery = (
    attributeId: string,
    captureUnitId: string,
    page: number
) => ({
    marked: {
        resource: 'organisationUnits',
        params: {
            filter: [
                `${attributeId}:eq:true`,
                `path:like:${captureUnitId}`,
            ],
            fields: 'id',
            order: 'id:asc',
            pageSize: PAGE_SIZE,
            page,
        },
    },
})

interface MarkedOrgUnitsPage {
    marked: {
        pager?: { page: number; pageCount: number }
        organisationUnits: { id: string }[]
    }
}

/** What one {@link loadOrgUnitRows} call answers. */
export interface OrgUnitLoad {
    /** The joined rows of every subtree read. */
    rows: OrgUnitRow[]
    /**
     * How many capture units the load read. Zero rows with a read of none
     * is an account with no organisation unit assigned — distinct from
     * capture units whose subtrees hold nothing of the group; the picker
     * says the first in its status region and stays silent for the second.
     */
    captureUnitsRead: number
}

/**
 * Every org unit of group `groupCode` within the current user's
 * hierarchy, for the pickers and the name lookup alike: read `/api/me`
 * for the account's capture units (a read already in flight is shared),
 * then one paged read per capture unit that is not beneath another one,
 * up to {@link SUBTREE_READ_CONCURRENCY} subtrees side by side — pages
 * inside one subtree run one after another because the pager's
 * `pageCount` comes back with the first page — and join the answers by
 * UID in capture-unit order.
 *
 * When `fetchTestUnitMarks` is set — the picker of the departments group
 * sets it on every load, so the "Include test data" switch applies marks it
 * already holds and starts no read of its own, while a picker of another
 * group asks for none because it could not apply them — the test departments
 * are looked up the way neoipcr does: the `IsTestunit` attribute's id once,
 * then a per-capture-unit read of the ids carrying it as true, and a row
 * whose id comes back is flagged `testUnitMarked`. An empty attribute list
 * marks nothing and makes no marked read, so group membership alone decides;
 * a failed read rejects the whole load like any other.
 *
 * Every request carries the capture unit's own `path:like:` filter:
 * **which org units take part in NeoIPC is not every account's business**,
 * so nothing is ever read instance-wide and filtered afterwards — the
 * same confidentiality boundary `withinUserHierarchy` was meant to
 * enforce, restored on the versions where it broke.
 * NEOIPC-COMPAT(capture_unit_scoped_orgunit_reads): remove once every
 * instance the app is served on runs beyond DHIS2 2.42.7.1 and 2.43.2.1
 * (repaired in 2.43.3; the reason is in `readCaptureUnits`), when
 * `withinUserHierarchy` can carry the boundary again — never an
 * instance-wide read filtered afterwards. A failed read of any
 * one capture unit rejects the whole load (the caller shows the error):
 * a partial answer must not read as "no departments".
 */
export const loadOrgUnitRows = async (
    engine: QueryEngine,
    groupCode: string,
    fields: string,
    fetchTestUnitMarks = false
): Promise<OrgUnitLoad> => {
    const captureUnits = captureUnitsToRead(await readCaptureUnits(engine))
    const rowsById = new Map<string, OrgUnitRow>()
    const readSubtreeRows = async (unit: CaptureUnit): Promise<OrgUnitRow[]> => {
        const rows: OrgUnitRow[] = []
        let page = 1
        let pageCount = 1
        do {
            const result = (await engine.query(
                orgUnitsPageQuery(groupCode, unit.id, fields, page)
            )) as unknown as OrgUnitsPage
            rows.push(...result.ous.organisationUnits)
            pageCount = result.ous.pager?.pageCount ?? 1
            page += 1
        } while (page <= pageCount)
        return rows
    }
    const rowsBySubtree = await runBounded(
        captureUnits.map((unit) => () => readSubtreeRows(unit)),
        SUBTREE_READ_CONCURRENCY
    )
    for (const rows of rowsBySubtree) {
        for (const row of rows) {
            rowsById.set(row.id, row)
        }
    }

    if (fetchTestUnitMarks && captureUnits.length > 0) {
        const attributeResult = (await engine.query(
            testUnitAttributeIdQuery()
        )) as unknown as TestUnitAttributeIdResult
        const attributeId = attributeResult.attr?.attributes?.[0]?.id
        if (attributeId !== undefined) {
            const readMarkedIds = async (unit: CaptureUnit): Promise<string[]> => {
                const ids: string[] = []
                let page = 1
                let pageCount = 1
                do {
                    const result = (await engine.query(
                        markedOrgUnitsPageQuery(attributeId, unit.id, page)
                    )) as unknown as MarkedOrgUnitsPage
                    ids.push(...result.marked.organisationUnits.map((m) => m.id))
                    pageCount = result.marked.pager?.pageCount ?? 1
                    page += 1
                } while (page <= pageCount)
                return ids
            }
            const markedIds = new Set(
                (
                    await runBounded(
                        captureUnits.map((unit) => () => readMarkedIds(unit)),
                        SUBTREE_READ_CONCURRENCY
                    )
                ).flat()
            )
            for (const row of rowsById.values()) {
                if (markedIds.has(row.id)) {
                    row.testUnitMarked = true
                }
            }
        }
    }

    return {
        rows: [...rowsById.values()],
        captureUnitsRead: captureUnits.length,
    }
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
            !!row.code &&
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
        if (!row.code || !selected.has(row.code)) continue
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
 * The set of pickable `code`s in `rows`: those with a non-empty code that
 * are not test units while `excludeGroupCodes` holds `TEST_UNITS`. A row is
 * a test unit when it belongs to any excluded group **or** the read marked
 * it as a test department (`testUnitMarked`, see {@link loadOrgUnitRows}),
 * because neoipcr drops both kinds before applying any department filter
 * and the picker must never offer what the data layer removes.
 * `OrganisationUnitMultiSelect` shares one call across the option list,
 * the crash-guard on `selected`, and the selection reconciliation, so all
 * three agree on exactly what is currently pickable.
 */
export const pickableCodeSet = (
    rows: OrgUnitRow[],
    excludeGroupCodes: readonly string[]
): Set<string> => {
    const excluded = new Set(excludeGroupCodes)
    const excludeTestUnits = excluded.has(TEST_UNITS_GROUP_CODE)
    const codes = new Set<string>()
    for (const row of rows) {
        // A missing, null, or empty code all mean the unit cannot travel on
        // the wire.
        if (!row.code) continue
        const inExcludedGroup = (row.organisationUnitGroups ?? []).some(
            (group) => group.code !== null && excluded.has(group.code)
        )
        if (inExcludedGroup || (excludeTestUnits && row.testUnitMarked === true))
            continue
        codes.add(row.code)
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
