import {
    ORG_UNIT_NAME_FIELDS,
    ORG_UNIT_ROW_FIELDS,
    OrgUnitRow,
    allCodedUnitsExcluded,
    ancestorCountryCodesForSelection,
    anySelectedInGroup,
    captureUnitsToRead,
    desiredSelection,
    loadOrgUnitRows,
    orgUnitsPageQuery,
    pickableCodeSet,
} from './orgUnits'

const row = (
    code: string | null,
    groups: string[] = [],
    ancestors: { code: string | null; groups: string[] }[] = []
): OrgUnitRow => ({
    id: code ?? 'no-code',
    code,
    displayName: code ?? 'Unnamed',
    organisationUnitGroups: groups.map((c) => ({ code: c })),
    ancestors: ancestors.map((a) => ({
        code: a.code,
        organisationUnitGroups: a.groups.map((c) => ({ code: c })),
    })),
})

const ELIGIBLE = 'NEOIPC_ALL_PATIENTS_ELIGIBLE'
const COUNTRY = 'COUNTRY'

describe('captureUnitsToRead', () => {
    // The UIDs have DHIS2's eleven-character form, so a path lists them as
    // whole segments between slashes and a near miss never prunes.
    it('keeps capture units in separate subtrees', () => {
        const hospital = { id: 'QWERTYUI111', path: '/QWERTYUI111' }
        const clinic = { id: 'ABCDEFGH123', path: '/ABCDEFGH123' }
        expect(captureUnitsToRead([hospital, clinic])).toEqual([
            hospital,
            clinic,
        ])
    })

    it('keeps units of a like-shaped UID in separate subtrees', () => {
        const outer = { id: 'QWERTYUI111', path: '/QWERTYUI111' }
        const underOther = {
            id: 'QWERTYUI112',
            path: '/ABCDEFGH123/QWERTYUI112',
        }
        expect(captureUnitsToRead([outer, underOther])).toEqual([
            outer,
            underOther,
        ])
    })

    it('prunes every capture unit beneath another, whole chains alike', () => {
        const country = { id: 'IkelFsGOYXa', path: '/IkelFsGOYXa' }
        const hospital = { id: 'VrkTqzLmPcb', path: '/IkelFsGOYXa/VrkTqzLmPcb' }
        const ward = {
            id: 'NxUdHjYsWre',
            path: '/IkelFsGOYXa/VrkTqzLmPcb/NxUdHjYsWre',
        }
        expect(captureUnitsToRead([country, hospital, ward])).toEqual([country])
    })

    it('follows the order of /api/me', () => {
        const ward = {
            id: 'NxUdHjYsWre',
            path: '/IkelFsGOYXa/VrkTqzLmPcb/NxUdHjYsWre',
        }
        const hospital = { id: 'VrkTqzLmPcb', path: '/IkelFsGOYXa/VrkTqzLmPcb' }
        const other = { id: 'QWERTYUI111', path: '/QWERTYUI111' }
        expect(captureUnitsToRead([ward, hospital, other])).toEqual([
            hospital,
            other,
        ])
    })

    // `path:like:` with nothing behind it is an unfiltered read over the
    // whole instance, so a capture unit whose id DHIS2 left out gets no
    // read of its own.
    it('gives a capture unit with a blank id no read of its own', () => {
        const blank = { id: '', path: '/QWERTYUI111' }
        expect(captureUnitsToRead([blank])).toEqual([])
    })

    it('keeps real capture units and drops the blank one beside them', () => {
        const hospital = { id: 'QWERTYUI111', path: '/QWERTYUI111' }
        const blank = { id: '', path: '/ABCDEFGH123' }
        expect(captureUnitsToRead([hospital, blank])).toEqual([hospital])
    })
})

describe('anySelectedInGroup', () => {
    const rows = [
        row('D1', ['NEO_DEPARTMENT', ELIGIBLE]),
        row('D2', ['NEO_DEPARTMENT']),
    ]

    it('is true when a selected unit is in the group', () => {
        expect(anySelectedInGroup(rows, ['D1'], ELIGIBLE)).toBe(true)
    })
    it('is false when the only eligible unit is not selected', () => {
        expect(anySelectedInGroup(rows, ['D2'], ELIGIBLE)).toBe(false)
    })
    it('is false for a selection of codes not present in the rows', () => {
        expect(anySelectedInGroup(rows, ['X9'], ELIGIBLE)).toBe(false)
    })
    // A row whose `code` key is missing has an `undefined` code; matched by
    // coercion it would answer for the string 'undefined' as if a real unit
    // of that code were selected.
    it('is false for the string undefined against a row whose code key is missing', () => {
        const withKeyless = [
            ...rows,
            {
                id: 'x9KdLpQrZt1',
                displayName: 'No code key',
                organisationUnitGroups: [{ code: ELIGIBLE }],
            },
        ]
        expect(anySelectedInGroup(withKeyless, ['undefined'], ELIGIBLE)).toBe(
            false
        )
    })
    it('is false on an empty selection', () => {
        expect(anySelectedInGroup(rows, [], ELIGIBLE)).toBe(false)
    })
})

describe('ancestorCountryCodesForSelection', () => {
    it('resolves the country ancestor by group membership, not level', () => {
        const rows = [
            row('D1', ['NEO_DEPARTMENT'], [
                { code: 'C1', groups: [COUNTRY] },
                { code: 'H1', groups: ['HOSPITAL'] },
            ]),
        ]
        expect(ancestorCountryCodesForSelection(rows, ['D1'], COUNTRY)).toEqual([
            'C1',
        ])
    })

    it('returns distinct countries across the selection', () => {
        const rows = [
            row('D1', [], [{ code: 'C1', groups: [COUNTRY] }]),
            row('D2', [], [{ code: 'C1', groups: [COUNTRY] }]),
            row('D3', [], [{ code: 'C2', groups: [COUNTRY] }]),
        ]
        expect(
            ancestorCountryCodesForSelection(rows, ['D1', 'D2', 'D3'], COUNTRY)
        ).toEqual(['C1', 'C2'])
    })

    it('ignores unselected rows and codeless ancestors', () => {
        const rows = [
            row('D1', [], [{ code: 'C1', groups: [COUNTRY] }]),
            row('D2', [], [{ code: null, groups: [COUNTRY] }]),
        ]
        expect(ancestorCountryCodesForSelection(rows, ['D2'], COUNTRY)).toEqual(
            []
        )
    })

    it('ignores a selected row whose code key is missing', () => {
        const rows = [
            {
                id: 'x9KdLpQrZt1',
                displayName: 'No code key',
                ancestors: [{ code: 'C1', organisationUnitGroups: [{ code: COUNTRY }] }],
            },
        ]
        expect(ancestorCountryCodesForSelection(rows, ['undefined'], COUNTRY)).toEqual(
            []
        )
    })
})

describe('pickableCodeSet', () => {
    it('includes coded rows and drops codeless ones', () => {
        const rows = [row('D1', ['NEO_DEPARTMENT']), row(null, ['NEO_DEPARTMENT'])]
        expect([...pickableCodeSet(rows, [])]).toEqual(['D1'])
    })

    it('drops rows belonging to an excluded group', () => {
        const rows = [
            row('D1', ['NEO_DEPARTMENT']),
            row('T1', ['NEO_DEPARTMENT', 'TEST_UNITS']),
        ]
        const set = pickableCodeSet(rows, ['TEST_UNITS'])
        expect(set.has('D1')).toBe(true)
        expect(set.has('T1')).toBe(false)
    })

    it('keeps every coded row when no groups are excluded', () => {
        const rows = [row('D1', ['TEST_UNITS']), row('D2', [])]
        expect([...pickableCodeSet(rows, [])].sort()).toEqual(['D1', 'D2'])
    })

    // DHIS2 omits the `code` key entirely where a unit carries none, and an
    // undefined code is no guard material: it must never stand in the set.
    it('drops a row that carries no code key at all', () => {
        const rows = [{ id: 'x9KdLpQrZt1', displayName: 'No code key' }]
        expect(pickableCodeSet(rows, []).size).toBe(0)
    })

    it('drops a row without a code key beside an excluded group exclusion', () => {
        const rows = [
            row('D1', ['NEO_DEPARTMENT']),
            row('T1', ['NEO_DEPARTMENT', 'TEST_UNITS']),
            {
                id: 'x9KdLpQrZt1',
                displayName: 'No code key',
                organisationUnitGroups: [{ code: 'NEO_DEPARTMENT' }],
            },
        ]
        expect([...pickableCodeSet(rows, ['TEST_UNITS'])]).toEqual(['D1'])
    })
})

describe('allCodedUnitsExcluded', () => {
    it('is true when every coded unit is in an excluded group', () => {
        const rows = [row('T1', ['NEO_DEPARTMENT', 'TEST_UNITS'])]
        expect(allCodedUnitsExcluded(rows, ['TEST_UNITS'])).toBe(true)
    })
    it('is false when at least one coded unit survives exclusion', () => {
        const rows = [
            row('D1', ['NEO_DEPARTMENT']),
            row('T1', ['NEO_DEPARTMENT', 'TEST_UNITS']),
        ]
        expect(allCodedUnitsExcluded(rows, ['TEST_UNITS'])).toBe(false)
    })
    it('is false when nothing is excluded', () => {
        const rows = [row('T1', ['TEST_UNITS'])]
        expect(allCodedUnitsExcluded(rows, [])).toBe(false)
    })
    it('is false when there are no coded units at all', () => {
        const rows = [row(null, ['TEST_UNITS'])]
        expect(allCodedUnitsExcluded(rows, ['TEST_UNITS'])).toBe(false)
    })
})

// A department is a test unit when it is a member of the `TEST_UNITS` group
// **or** the `IsTestunit` attribute marks it. The picker asks for the **ids
// of the test departments** — one `code:eq:IsTestunit` read for the
// attribute's id, then a per-capture-unit read filtered by
// `<attribute id>:eq:true` — and a returned row is flagged by
// `testUnitMarked` alone. The `true` comparison happens in DHIS2's
// `:eq:true` filter, the same filter neoipcr applies
// (`dhis2-metadata-orgunits.R`), so the picker reads no attribute value.
// The pickers' standing rule: a department the data layer will drop must
// never be offered, or it aborts the render alone or vanishes from it
// silently beside other units.
describe('test-unit exclusion by the marked department ids', () => {
    const TEST = 'TEST_UNITS'
    const marked = (code: string): OrgUnitRow => ({
        id: code,
        code,
        displayName: code,
        organisationUnitGroups: [{ code: 'NEO_DEPARTMENT' }],
        testUnitMarked: true,
    })

    it('drops a row the read marked as a test department', () => {
        const rows = [row('D1', ['NEO_DEPARTMENT']), marked('T1')]
        const set = pickableCodeSet(rows, [TEST])
        expect(set.has('D1')).toBe(true)
        expect(set.has('T1')).toBe(false)
    })

    it('keeps every coded row while test units are not excluded', () => {
        const rows = [marked('T1'), row('D2', ['NEO_DEPARTMENT'])]
        expect([...pickableCodeSet(rows, [])].sort()).toEqual(['D2', 'T1'])
    })

    it('holds the all-excluded notice when the only coded units are marked', () => {
        const rows = [marked('T1'), marked('T2')]
        expect(allCodedUnitsExcluded(rows, [TEST])).toBe(true)
    })

    it('reconciles a marked department out of the selection once test units are excluded', () => {
        const rows = [row('D1', ['NEO_DEPARTMENT']), marked('T1')]
        expect(desiredSelection(rows, [TEST], ['D1', 'T1'], false)).toEqual([
            'D1',
        ])
    })

    it('asks for the row fields without attribute values', () => {
        const params = (
            orgUnitsPageQuery('NEO_DEPARTMENT', 'u1', ORG_UNIT_ROW_FIELDS, 1) as {
                ous: { params: Record<string, unknown> }
            }
        ).ous.params
        expect(params.fields).not.toContain('attributeValues')
    })
})

describe('desiredSelection', () => {
    const TEST = 'TEST_UNITS'

    describe('without collapseWhenSingle', () => {
        const rows = [row('D1', ['NEO_DEPARTMENT'])]

        it('leaves an empty selection empty even with one option', () => {
            expect(desiredSelection(rows, [], [], false)).toEqual([])
        })
        it('still drops a selection that is no longer pickable', () => {
            const withTest = [...rows, row('T1', ['NEO_DEPARTMENT', TEST])]
            expect(desiredSelection(withTest, [TEST], ['D1', 'T1'], false)).toEqual(['D1'])
        })
    })

    describe('with collapseWhenSingle', () => {
        it('selects the only option when nothing is selected', () => {
            const rows = [row('D1', ['NEO_DEPARTMENT'])]
            expect(desiredSelection(rows, [], [], true)).toEqual(['D1'])
        })
        it('leaves a multi-option picker alone', () => {
            const rows = [row('D1', ['NEO_DEPARTMENT']), row('D2', ['NEO_DEPARTMENT'])]
            expect(desiredSelection(rows, [], [], true)).toEqual([])
        })
        it('does not auto-select when nothing is pickable', () => {
            const rows = [row('T1', ['NEO_DEPARTMENT', TEST])]
            expect(desiredSelection(rows, [TEST], [], true)).toEqual([])
        })
        it('replaces a stale selection with the only pickable option', () => {
            // Same length before and after, so a length-only comparison would
            // miss this and leave the picker holding an unavailable code.
            const rows = [row('D1', ['NEO_DEPARTMENT']), row('T1', ['NEO_DEPARTMENT', TEST])]
            expect(desiredSelection(rows, [TEST], ['T1'], true)).toEqual(['D1'])
        })
        it('never collapses onto a row that carries no code key', () => {
            // The picker's only row is codeless, so nothing is pickable and
            // nothing may be selected; a collapse that handed out the row's
            // undefined code would put `undefined` into the form's value.
            const rows = [{ id: 'x9KdLpQrZt1', displayName: 'No code key' }]
            expect(desiredSelection(rows, [], [], true)).toEqual([])
        })
    })

    // The corner case the collapse was designed around: an admin whose scope is
    // one ordinary department plus test departments. The picker must collapse
    // while test units are excluded and reappear — still holding the ordinary
    // department — once they are included.
    describe('across the "Include test data" toggle', () => {
        const rows = [
            row('AT_TEST_TEST', ['NEO_DEPARTMENT']),
            row('AT_TEST_TEST2', ['NEO_DEPARTMENT', TEST]),
        ]

        it('collapses onto the non-test department while test units are excluded', () => {
            expect(desiredSelection(rows, [TEST], [], true)).toEqual(['AT_TEST_TEST'])
        })
        it('keeps that department, and stops collapsing, once they are included', () => {
            expect(desiredSelection(rows, [], ['AT_TEST_TEST'], true)).toEqual([
                'AT_TEST_TEST',
            ])
        })
        it('drops a test department again when they are re-excluded', () => {
            expect(
                desiredSelection(rows, [TEST], ['AT_TEST_TEST', 'AT_TEST_TEST2'], true)
            ).toEqual(['AT_TEST_TEST'])
        })
    })
})

// The reads behind the pickers and the name lookup: DHIS2 2.42 and later
// join `withinUserHierarchy` across capture units with AND, so the app must
// ask for each capture unit's subtree itself (`path:like:<UID>`) and join the
// answers. These tests hold the two halves of that contract: what goes out
// (every organisation-unit request carries the account's own path filter)
// and what comes back (the union of the subtrees, or a failure).
const FIELDS = 'id,code,displayName'

interface CaptureUnit {
    id: string
    path: string
}

interface FakeReads {
    // The account's capture units, as /api/me lists them.
    units: CaptureUnit[]
    // Answer /api/me without the `organisationUnits` key at all.
    meWithoutUnitsKey?: boolean
    // The rows each subtree read answers with, by capture unit id.
    rowsByUnit?: Record<string, OrgUnitRow[]>
    // Pages per subtree read, for a read that spans more than one page.
    pagesByUnit?: Record<string, OrgUnitRow[][]>
    // Pages per marked-ids read, for a marked read that spans more than one
    // page.
    markedPagesByUnit?: Record<string, string[][]>
    // A capture unit whose subtree read fails.
    failUnit?: string
    // The id the `attributes` read answers with for the IsTestunit
    // definition. Null (the default) answers with an empty list, which marks
    // no department.
    attributeId?: string | null
    // The id read of the attribute definition itself fails.
    failAttribute?: boolean
    // The org-unit ids each subtree's marked-ids read answers with.
    markedByUnit?: Record<string, string[]>
    // A capture unit whose marked-ids read fails.
    failMarkedUnit?: string
    // Milliseconds a subtree read waits before answering, by capture unit
    // id, so one subtree can be made to finish before another started
    // earlier.
    delayMsByUnit?: Record<string, number>
}

interface FakeEngine {
    engine: { query: jest.Mock }
    query: jest.Mock
    organisationUnitCalls: () => { params: Record<string, unknown> }[]
    attributeCalls: () => { params: Record<string, unknown> }[]
    markedCalls: () => { params: Record<string, unknown> }[]
    pathFilters: (unitId: string) => number
    meCalls: () => number
    // Row and marked reads answer after a macrotask, so reads that
    // genuinely overlap show up in these maxima; sequential awaits hold
    // them at 1.
    stats: { maxConcurrentRowReads: number; maxConcurrentMarkedReads: number }
}

const fakeEngine = ({
    units,
    meWithoutUnitsKey,
    rowsByUnit = {},
    pagesByUnit = {},
    markedPagesByUnit = {},
    failUnit,
    attributeId = null,
    failAttribute,
    markedByUnit = {},
    failMarkedUnit,
    delayMsByUnit = {},
}: FakeReads): FakeEngine => {
    const queries: { ous?: { params: Record<string, unknown> } }[] = []
    const attrQueries: { attr?: { params: Record<string, unknown> } }[] = []
    const markedQueries: { marked?: { params: Record<string, unknown> } }[] = []
    let meReads = 0
    let concurrentRowReads = 0
    let concurrentMarkedReads = 0
    const stats = {
        maxConcurrentRowReads: 0,
        maxConcurrentMarkedReads: 0,
    }
    const settle = (ms = 0) =>
        new Promise((resolve) => setTimeout(resolve, ms))
    const delayFor = (filter: string[]): number => {
        const like = filter.find((f) => f.startsWith('path:like:'))
        return delayMsByUnit[like?.slice('path:like:'.length) ?? ''] ?? 0
    }
    const subtreeUnitId = (filter: string[]): string => {
        const like = filter.find((f) => f.startsWith('path:like:'))
        const unitId = like?.slice('path:like:'.length) ?? ''
        if (unitId === '') {
            throw new Error(
                `subtree read sent without a whole identifier behind path:like: ${JSON.stringify(filter)}`
            )
        }
        return unitId
    }
    const query = jest.fn(async (q: Record<string, unknown>) => {
        if ('me' in q) {
            meReads += 1
            return meWithoutUnitsKey ? { me: {} } : { me: { organisationUnits: units } }
        }
        if ('attr' in q) {
            const params = (q as { attr: { params: Record<string, unknown> } }).attr.params
            attrQueries.push({ attr: { params } })
            if (failAttribute) {
                throw new Error('attribute-id read failed')
            }
            const attributes = attributeId === null ? [] : [{ id: attributeId }]
            return { attr: { attributes } }
        }
        if ('marked' in q) {
            const params = (q as { marked: { params: Record<string, unknown> } }).marked.params
            markedQueries.push({ marked: { params } })
            concurrentMarkedReads += 1
            stats.maxConcurrentMarkedReads = Math.max(
                stats.maxConcurrentMarkedReads,
                concurrentMarkedReads
            )
            try {
                await settle(delayFor(params.filter as string[]))
                const unitId = subtreeUnitId(params.filter as string[])
                if (unitId === failMarkedUnit) {
                    throw new Error(`marked-ids read of ${unitId} failed`)
                }
                const pages =
                    markedPagesByUnit[unitId] ?? [markedByUnit[unitId] ?? []]
                const page = params.page as number
                return {
                    marked: {
                        pager: { page, pageCount: pages.length },
                        organisationUnits: (pages[page - 1] ?? []).map(
                            (id) => ({ id })
                        ),
                    },
                }
            } finally {
                concurrentMarkedReads -= 1
            }
        }
        const params = (q as { ous: { params: Record<string, unknown> } }).ous.params
        queries.push({ ous: { params } })
        concurrentRowReads += 1
        stats.maxConcurrentRowReads = Math.max(
            stats.maxConcurrentRowReads,
            concurrentRowReads
        )
        try {
            const filter = params.filter as string[]
            await settle(delayFor(filter))
            // A row read answers only what it was asked for: the role's
            // org-unit group and a subtree, never the whole instance, and
            // only the requested fields.
            if (
                !filter.some((f) =>
                    /^organisationUnitGroups\.code:eq:[^,]+$/.test(f)
                )
            ) {
                throw new Error(
                    `row read sent without a group filter: ${JSON.stringify(filter)}`
                )
            }
            if (typeof params.fields !== 'string' || params.fields === '') {
                throw new Error(
                    `row read sent without requested fields: ${JSON.stringify(params)}`
                )
            }
            const unitId = subtreeUnitId(filter)
            if (unitId === failUnit) {
                throw new Error(`read of ${unitId} failed`)
            }
            const pages = pagesByUnit[unitId] ?? [rowsByUnit[unitId] ?? []]
            const page = params.page as number
            return {
                ous: {
                    pager: { page, pageCount: pages.length },
                    organisationUnits: pages[page - 1] ?? [],
                },
            }
        } finally {
            concurrentRowReads -= 1
        }
    })
    return {
        engine: { query },
        query,
        organisationUnitCalls: () =>
            queries.map((q) => ({ params: q.ous?.params as Record<string, unknown> })),
        attributeCalls: () =>
            attrQueries.map((q) => ({ params: q.attr?.params as Record<string, unknown> })),
        markedCalls: () =>
            markedQueries.map((q) => ({ params: q.marked?.params as Record<string, unknown> })),
        pathFilters: (unitId: string) =>
            queries.filter((q) =>
                (q.ous?.params as { filter: string[] }).filter.includes(`path:like:${unitId}`)
            ).length,
        meCalls: () => meReads,
        stats,
    }
}

const unitRow = (id: string, code: string): OrgUnitRow => ({
    id,
    code,
    displayName: `Unit ${code}`,
})

describe('loadOrgUnitRows', () => {
    it('reads the account itself for its own capture units, ids and paths only', async () => {
        const { engine, query, organisationUnitCalls } = fakeEngine({
            units: [{ id: 'u1', path: '/root/u1' }],
        })
        await loadOrgUnitRows(engine as never, 'NEO_DEPARTMENT', FIELDS)
        const meQuery = query.mock.calls[0][0] as {
            me: { resource: string; params: Record<string, unknown> }
        }
        expect(meQuery.me.resource).toBe('me')
        expect(meQuery.me.params.fields).toBe('organisationUnits[id,path]')
        expect(organisationUnitCalls().length).toBe(1)
    })

    it('offers an account with two capture units in separate subtrees both subtrees joined', async () => {
        const { engine } = fakeEngine({
            units: [
                { id: 'u1', path: '/root/h1/u1' },
                { id: 'u2', path: '/root/h2/u2' },
            ],
            rowsByUnit: {
                u1: [unitRow('d1', 'DEPT_A')],
                u2: [unitRow('d2', 'DEPT_B')],
            },
        })
        const { rows, captureUnitsRead } = await loadOrgUnitRows(engine as never, 'NEO_DEPARTMENT', FIELDS)
        expect(rows.map((r) => r.code).sort()).toEqual(['DEPT_A', 'DEPT_B'])
        expect(captureUnitsRead).toBe(2)
    })

    it('gives a capture unit beneath another one no read of its own', async () => {
        const { engine, organisationUnitCalls, pathFilters } = fakeEngine({
            units: [
                { id: 'u1', path: '/root/u1' },
                { id: 'u2', path: '/root/u1/u2' },
                { id: 'u3', path: '/root/other/u3' },
            ],
        })
        await loadOrgUnitRows(engine as never, 'NEO_DEPARTMENT', FIELDS)
        expect(organisationUnitCalls().length).toBe(2)
        expect(pathFilters('u1')).toBe(1)
        expect(pathFilters('u2')).toBe(0)
        expect(pathFilters('u3')).toBe(1)
    })

    // NEOIPC-COMPAT(capture_unit_scoped_orgunit_reads): see loadOrgUnitRows
    // in orgUnits.ts.
    it("sends no organisation-unit request without the account's own path filter, and none with withinUserHierarchy", async () => {
        const { engine, organisationUnitCalls } = fakeEngine({
            units: [
                { id: 'u1', path: '/root/h1/u1' },
                { id: 'u2', path: '/root/h2/u2' },
            ],
        })
        await loadOrgUnitRows(engine as never, 'NEO_DEPARTMENT', FIELDS)
        for (const call of organisationUnitCalls()) {
            const filter = call.params.filter as string[]
            expect(
                filter.some((f) => f === 'path:like:u1' || f === 'path:like:u2')
            ).toBe(true)
            expect('withinUserHierarchy' in call.params).toBe(false)
        }
    })

    it('pages through every subtree read, not only the first page of each', async () => {
        const { engine, organisationUnitCalls } = fakeEngine({
            units: [
                { id: 'u1', path: '/root/u1' },
                { id: 'u2', path: '/root/u2' },
            ],
            pagesByUnit: {
                u1: [[unitRow('d1', 'A1')], [unitRow('d2', 'A2')]],
                u2: [[unitRow('d3', 'B1')]],
            },
        })
        const { rows } = await loadOrgUnitRows(engine as never, 'NEO_DEPARTMENT', FIELDS)
        expect(rows.map((r) => r.code).sort()).toEqual(['A1', 'A2', 'B1'])
        expect(organisationUnitCalls().length).toBe(3)
    })

    it('fails the whole load when one subtree read fails, rather than answering with the others', async () => {
        const { engine } = fakeEngine({
            units: [
                { id: 'u1', path: '/root/h1/u1' },
                { id: 'u2', path: '/root/h2/u2' },
            ],
            rowsByUnit: { u1: [unitRow('d1', 'DEPT_A')] },
            failUnit: 'u2',
        })
        await expect(
            loadOrgUnitRows(engine as never, 'NEO_DEPARTMENT', FIELDS)
        ).rejects.toThrow('read of u2 failed')
    })

    it('answers no rows and no reads for an account with no organisation unit assigned', async () => {
        const { engine, organisationUnitCalls } = fakeEngine({ units: [] })
        const { rows, captureUnitsRead } = await loadOrgUnitRows(
            engine as never, 'NEO_DEPARTMENT', FIELDS
        )
        expect(rows).toEqual([])
        expect(captureUnitsRead).toBe(0)
        expect(organisationUnitCalls().length).toBe(0)
    })

    it('answers no rows and no reads when /api/me omits the organisationUnits key', async () => {
        const { engine, organisationUnitCalls } = fakeEngine({
            units: [],
            meWithoutUnitsKey: true,
        })
        const { rows, captureUnitsRead } = await loadOrgUnitRows(
            engine as never, 'NEO_DEPARTMENT', FIELDS
        )
        expect(rows).toEqual([])
        expect(captureUnitsRead).toBe(0)
        expect(organisationUnitCalls().length).toBe(0)
    })

    // `path:like:` with nothing behind it matches every unit of the instance,
    // so a capture unit whose id DHIS2 left blank gets no read at all — and
    // the count says so, which is what lets the picker name the account's
    // missing assignment instead of showing a silent empty list.
    it('reads nothing for a capture unit whose id is blank, and counts no read', async () => {
        const { engine, organisationUnitCalls } = fakeEngine({
            units: [{ id: '', path: '/root/unnameable' }],
        })
        const { rows, captureUnitsRead } = await loadOrgUnitRows(
            engine as never, 'NEO_DEPARTMENT', FIELDS
        )
        expect(organisationUnitCalls().length).toBe(0)
        expect(rows).toEqual([])
        expect(captureUnitsRead).toBe(0)
    })

    it('keeps the reads of the capture units that do have ids beside a blank one', async () => {
        const { engine, organisationUnitCalls } = fakeEngine({
            units: [
                { id: '', path: '/root/unnameable' },
                { id: 'u1', path: '/root/u1' },
            ],
            rowsByUnit: { u1: [unitRow('d1', 'DEPT_A')] },
        })
        const { rows, captureUnitsRead } = await loadOrgUnitRows(
            engine as never, 'NEO_DEPARTMENT', FIELDS
        )
        expect(organisationUnitCalls().length).toBe(1)
        expect(rows.map((r) => r.code)).toEqual(['DEPT_A'])
        expect(captureUnitsRead).toBe(1)
    })

    describe('the test-department lookup', () => {
        it('reads the IsTestunit attribute id once, by code, when the caller asks for the marks', async () => {
            const { engine, attributeCalls } = fakeEngine({
                units: [
                    { id: 'u1', path: '/root/u1' },
                    { id: 'u2', path: '/root/u2' },
                ],
                attributeId: 'attr1',
            })
            await loadOrgUnitRows(engine as never, 'NEO_DEPARTMENT', FIELDS, true)
            const attrs = attributeCalls()
            expect(attrs.length).toBe(1)
            const params = attrs[0].params as { filter: string[]; fields: string }
            expect(params.filter).toEqual([
                'code:eq:IsTestunit',
                'organisationUnitAttribute:eq:true',
            ])
            expect(params.fields).toBe('id')
        })

        it('reads the marked ids once per capture unit, by the attribute id and the subtree', async () => {
            const { engine, markedCalls } = fakeEngine({
                units: [
                    { id: 'u1', path: '/root/u1' },
                    { id: 'u2', path: '/root/u2' },
                ],
                attributeId: 'attr1',
                markedByUnit: { u1: ['d1'] },
            })
            await loadOrgUnitRows(
                engine as never, 'NEO_DEPARTMENT', ORG_UNIT_ROW_FIELDS, true
            )
            const calls = markedCalls()
            expect(calls.length).toBe(2)
            for (const call of calls) {
                const filter = call.params.filter as string[]
                expect(filter).toContain('attr1:eq:true')
                expect(
                    filter.some(
                        (f) => f === 'path:like:u1' || f === 'path:like:u2'
                    )
                ).toBe(true)
                expect(call.params.fields).toBe('id')
            }
        })

        it('marks a returned department so the picker drops it while test units are excluded', async () => {
            const { engine } = fakeEngine({
                units: [{ id: 'u1', path: '/root/u1' }],
                attributeId: 'attr1',
                rowsByUnit: {
                    u1: [
                        { id: 'd1', code: 'DEPT_A', displayName: 'A' },
                        { id: 't1', code: 'DEPT_T', displayName: 'T' },
                    ],
                },
                markedByUnit: { u1: ['t1'] },
            })
            const { rows } = await loadOrgUnitRows(
                engine as never, 'NEO_DEPARTMENT', ORG_UNIT_ROW_FIELDS, true
            )
            const pickable = pickableCodeSet(rows, ['TEST_UNITS'])
            expect(pickable.has('DEPT_T')).toBe(false)
            expect(pickable.has('DEPT_A')).toBe(true)
        })

        // The paging of the marked read is what makes a marked department
        // beyond its first page known, so the picker can drop it. The marks
        // of both pages must accumulate into one set: a last-page-wins
        // assignment loses the marked department of page 1, and a stop after
        // the first page loses the one of page 2.
        it('keeps paging the marked ids until the pager is exhausted', async () => {
            const { engine, markedCalls } = fakeEngine({
                units: [{ id: 'u1', path: '/root/u1' }],
                attributeId: 'attr1',
                rowsByUnit: {
                    u1: [
                        { id: 'd1', code: 'DEPT_A', displayName: 'A' },
                        { id: 't1', code: 'DEPT_T', displayName: 'T' },
                    ],
                },
                markedPagesByUnit: { u1: [['d1'], ['t1']] },
            })
            const { rows } = await loadOrgUnitRows(
                engine as never, 'NEO_DEPARTMENT', ORG_UNIT_ROW_FIELDS, true
            )
            const pickable = pickableCodeSet(rows, ['TEST_UNITS'])
            expect(pickable.has('DEPT_T')).toBe(false)
            expect(pickable.has('DEPT_A')).toBe(false)
            expect(markedCalls().length).toBe(2)
            expect(markedCalls().map((call) => call.params.page)).toEqual([1, 2])
        })

        // The page-by-page reads of the rows and of the marked ids answer one
        // DHIS2 order; without it the two can overlap or skip, and a marked
        // department or a whole department goes missing at random.
        it('reads rows and marked ids in one order', async () => {
            const { engine, organisationUnitCalls, markedCalls } = fakeEngine({
                units: [{ id: 'u1', path: '/root/u1' }],
                attributeId: 'attr1',
                rowsByUnit: { u1: [unitRow('d1', 'DEPT_A')] },
                markedByUnit: { u1: ['t1'] },
            })
            await loadOrgUnitRows(
                engine as never, 'NEO_DEPARTMENT', ORG_UNIT_ROW_FIELDS, true
            )
            expect(organisationUnitCalls().length).toBeGreaterThan(0)
            expect(markedCalls().length).toBeGreaterThan(0)
            for (const call of [...organisationUnitCalls(), ...markedCalls()]) {
                expect(call.params.order).toBe('id:asc')
            }
        })

        it('marks nothing and reads no marked ids on an empty attribute list', async () => {
            const { engine, markedCalls } = fakeEngine({
                units: [{ id: 'u1', path: '/root/u1' }],
                attributeId: null,
                rowsByUnit: { u1: [{ id: 't1', code: 'DEPT_T', displayName: 'T' }] },
            })
            const { rows } = await loadOrgUnitRows(
                engine as never, 'NEO_DEPARTMENT', ORG_UNIT_ROW_FIELDS, true
            )
            expect(markedCalls().length).toBe(0)
            expect(pickableCodeSet(rows, ['TEST_UNITS']).has('DEPT_T')).toBe(true)
        })

        it('fails the whole load when a marked-ids read fails', async () => {
            const { engine } = fakeEngine({
                units: [
                    { id: 'u1', path: '/root/u1' },
                    { id: 'u2', path: '/root/u2' },
                ],
                attributeId: 'attr1',
                failMarkedUnit: 'u2',
            })
            await expect(
                loadOrgUnitRows(
                    engine as never, 'NEO_DEPARTMENT', ORG_UNIT_ROW_FIELDS, true
                )
            ).rejects.toThrow('marked-ids read of u2 failed')
        })

        it('fails the whole load when the attribute-id read fails', async () => {
            const { engine } = fakeEngine({
                units: [{ id: 'u1', path: '/root/u1' }],
                failAttribute: true,
            })
            await expect(
                loadOrgUnitRows(
                    engine as never, 'NEO_DEPARTMENT', ORG_UNIT_ROW_FIELDS, true
                )
            ).rejects.toThrow('attribute-id read failed')
        })

        it('reads neither the attribute nor the marked ids when the caller does not ask', async () => {
            const { engine, attributeCalls, markedCalls } = fakeEngine({
                units: [{ id: 'u1', path: '/root/u1' }],
                attributeId: 'attr1',
            })
            await loadOrgUnitRows(engine as never, 'NEO_DEPARTMENT', FIELDS)
            expect(attributeCalls().length).toBe(0)
            expect(markedCalls().length).toBe(0)
        })
    })

    describe('bounded subtree reads and the shared /api/me', () => {
        const separateUnits = (n: number): CaptureUnit[] =>
            Array.from({ length: n }, (_, i) => ({
                id: `u${i + 1}`,
                path: `/root/u${i + 1}`,
            }))
        const oneRowPerUnit = (n: number): Record<string, OrgUnitRow[]> =>
            Object.fromEntries(
                Array.from({ length: n }, (_, i) => [
                    `u${i + 1}`,
                    [unitRow(`id${i + 1}`, `DEPT_${i + 1}`)],
                ])
            )

        it('reads at most four capture-unit subtrees side by side', async () => {
            const { engine, stats } = fakeEngine({
                units: separateUnits(6),
                rowsByUnit: oneRowPerUnit(6),
            })
            const load = await loadOrgUnitRows(
                engine as never,
                'NEO_DEPARTMENT',
                ORG_UNIT_ROW_FIELDS
            )
            expect(load.rows).toHaveLength(6)
            expect(stats.maxConcurrentRowReads).toBe(4)
            expect(stats.maxConcurrentMarkedReads).toBe(0)
        })

        it('keeps the answers in capture-unit order when a later subtree finishes first', async () => {
            const { engine } = fakeEngine({
                units: separateUnits(2),
                rowsByUnit: {
                    u1: [unitRow('id1', 'DEPT_A')],
                    u2: [unitRow('id2', 'DEPT_B')],
                },
                delayMsByUnit: { u1: 30 },
            })
            const load = await loadOrgUnitRows(
                engine as never,
                'NEO_DEPARTMENT',
                ORG_UNIT_ROW_FIELDS
            )
            // u2 finishes first; the join still runs in capture-unit
            // order, as `runBounded` in orgUnits.ts answers its tasks in
            // that order. A guard: the sequential loop before the bound
            // already guaranteed this, so it is green without the
            // change — it defends the documented contract against a
            // future variant that joins by completion order.
            expect(load.rows.map((row) => row.code)).toEqual([
                'DEPT_A',
                'DEPT_B',
            ])
        })

        it('keeps the marked-ids reads within the same bound', async () => {
            const markedByUnit = Object.fromEntries(
                separateUnits(6).map((u) => [u.id, [`mark-${u.id}`]])
            )
            const { engine, stats } = fakeEngine({
                units: separateUnits(6),
                rowsByUnit: oneRowPerUnit(6),
                attributeId: 'attr1',
                markedByUnit,
            })
            await loadOrgUnitRows(
                engine as never,
                'NEO_DEPARTMENT',
                ORG_UNIT_ROW_FIELDS,
                true
            )
            expect(stats.maxConcurrentRowReads).toBe(4)
            expect(stats.maxConcurrentMarkedReads).toBe(4)
        })

        it('starts no further subtree reads once one has failed', async () => {
            const units = separateUnits(8)
            const { engine, organisationUnitCalls } = fakeEngine({
                units,
                rowsByUnit: oneRowPerUnit(8),
                failUnit: 'u1',
            })
            await expect(
                loadOrgUnitRows(
                    engine as never,
                    'NEO_DEPARTMENT',
                    ORG_UNIT_ROW_FIELDS
                )
            ).rejects.toThrow('read of u1 failed')
            // The reads a broken bound still issues after the caller has
            // rejected are detached work; one macrotask lets every worker
            // claim its next task before counting, so this assertion
            // cannot pass by simply winning the race.
            await new Promise((resolve) => setTimeout(resolve, 0))
            // Exactly the four reads already in flight when the failure
            // aborted run on; the other four subtrees were never started.
            // A failing instance must not keep receiving reads whose
            // answers are guaranteed unread, as the sequential loop
            // before the bound never issued any after a failure.
            expect(organisationUnitCalls().length).toBe(4)
        })

        it('reads /api/me once for two loads that start together on one engine', async () => {
            const { engine, meCalls } = fakeEngine({
                units: separateUnits(2),
                rowsByUnit: oneRowPerUnit(2),
            })
            const [picker, names] = await Promise.all([
                loadOrgUnitRows(
                    engine as never,
                    'NEO_DEPARTMENT',
                    ORG_UNIT_ROW_FIELDS
                ),
                loadOrgUnitRows(
                    engine as never,
                    'NEO_DEPARTMENT',
                    ORG_UNIT_NAME_FIELDS
                ),
            ])
            expect(meCalls()).toBe(1)
            expect(picker.rows).toHaveLength(2)
            expect(names.rows).toEqual(picker.rows)
        })

        it('reads /api/me again once a shared read has settled', async () => {
            // Green on base too: base never cached. A guard — the
            // sharing test above stays green under a variant that
            // caches settled reads; only this one goes red, because
            // the entry must be gone once the read settles.
            const { engine, meCalls } = fakeEngine({
                units: separateUnits(2),
                rowsByUnit: oneRowPerUnit(2),
            })
            await loadOrgUnitRows(
                engine as never,
                'NEO_DEPARTMENT',
                ORG_UNIT_ROW_FIELDS
            )
            await loadOrgUnitRows(
                engine as never,
                'NEO_DEPARTMENT',
                ORG_UNIT_ROW_FIELDS
            )
            expect(meCalls()).toBe(2)
        })
    })
})
