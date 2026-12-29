import {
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
    ancestors: { code: string | null; groups: string[] }[] = [],
    attributes: { code: string | null; value: string | boolean | null }[] = []
): OrgUnitRow => ({
    id: code ?? 'no-code',
    code,
    displayName: code ?? 'Unnamed',
    organisationUnitGroups: groups.map((c) => ({ code: c })),
    attributeValues: attributes.map((a) => ({
        value: a.value,
        attribute: { code: a.code },
    })),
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

// neoipcr counts a department as a test unit when it is a member of the
// `TEST_UNITS` group **or** carries the `IsTestunit` attribute itself, and
// drops both kinds unless "Include test data" is on. The pickers must agree
// with the data layer, or a department flagged only by the attribute is
// offered, picked — and either aborts the render alone or vanishes from it
// beside others.
describe('test-unit exclusion by the IsTestunit attribute', () => {
    const TEST = 'TEST_UNITS'
    const flagged = (
        code: string,
        value: string | boolean | null,
        attributeCode = 'IsTestunit'
    ): OrgUnitRow =>
        row(code, ['NEO_DEPARTMENT'], [], [{ code: attributeCode, value }])

    it('drops a department carrying the attribute as true when test units are excluded', () => {
        const rows = [row('D1', ['NEO_DEPARTMENT']), flagged('T1', 'true')]
        const set = pickableCodeSet(rows, [TEST])
        expect(set.has('D1')).toBe(true)
        expect(set.has('T1')).toBe(false)
    })

    it('reads the attribute as a DHIS2 boolean value too', () => {
        const rows = [row('D1', ['NEO_DEPARTMENT']), flagged('T1', true)]
        expect(pickableCodeSet(rows, [TEST]).has('T1')).toBe(false)
    })

    it('keeps every coded row when test units are not excluded', () => {
        const rows = [flagged('T1', 'true'), row('D2', ['NEO_DEPARTMENT'])]
        expect([...pickableCodeSet(rows, [])].sort()).toEqual(['D2', 'T1'])
    })

    it('counts only true: false, blank, other text, and a false-ish one stay pickable', () => {
        const rows = [
            flagged('K1', 'false'),
            flagged('K2', ''),
            flagged('K3', '1'),
            flagged('K4', null),
        ]
        expect([...pickableCodeSet(rows, [TEST])].sort()).toEqual([
            'K1',
            'K2',
            'K3',
            'K4',
        ])
    })

    it('reads true regardless of case and surrounding blanks', () => {
        const rows = [flagged('T1', ' TRUE '), flagged('T2', 'True')]
        expect(pickableCodeSet(rows, [TEST]).size).toBe(0)
    })

    it('resolves the attribute by its exact code, so no other attribute flags a unit', () => {
        const rows = [
            flagged('K1', 'true', 'IsTestunitX'),
            flagged('K2', 'true', 'istestunit'),
        ]
        expect([...pickableCodeSet(rows, [TEST])].sort()).toEqual(['K1', 'K2'])
    })

    it('holds the all-excluded notice when every coded unit is flagged only by the attribute', () => {
        const rows = [flagged('T1', 'true'), flagged('T2', true)]
        expect(allCodedUnitsExcluded(rows, [TEST])).toBe(true)
    })

    it('reconciles an attribute-flagged department out of the selection once test units are excluded', () => {
        const rows = [row('D1', ['NEO_DEPARTMENT']), flagged('T1', 'true')]
        expect(desiredSelection(rows, [TEST], ['D1', 'T1'], false)).toEqual([
            'D1',
        ])
    })

    it('fetches the attribute values with the rows the pickers load', () => {
        const params = (
            orgUnitsPageQuery('NEO_DEPARTMENT', 'u1', ORG_UNIT_ROW_FIELDS, 1) as {
                ous: { params: Record<string, unknown> }
            }
        ).ous.params
        expect(params.fields).toContain('attributeValues[value,attribute[code]]')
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
    // The rows each subtree read answers with, by capture unit id.
    rowsByUnit?: Record<string, OrgUnitRow[]>
    // Pages per subtree read, for a read that spans more than one page.
    pagesByUnit?: Record<string, OrgUnitRow[][]>
    // A capture unit whose subtree read fails.
    failUnit?: string
}

interface FakeEngine {
    engine: { query: jest.Mock }
    query: jest.Mock
    organisationUnitCalls: () => { params: Record<string, unknown> }[]
    pathFilters: (unitId: string) => number
}

const fakeEngine = ({ units, rowsByUnit = {}, pagesByUnit = {}, failUnit }: FakeReads): FakeEngine => {
    const queries: { ous?: { params: Record<string, unknown> } }[] = []
    const query = jest.fn(async (q: { ous?: { params: Record<string, unknown> } }) => {
        if ('me' in q) {
            return { me: { organisationUnits: units } }
        }
        queries.push(q)
        const params = q.ous?.params as Record<string, unknown>
        const filter = params.filter as string[]
        const like = filter.find((f) => f.startsWith('path:like:'))
        if (like === undefined) {
            throw new Error(`subtree read sent without a path:like filter: ${JSON.stringify(filter)}`)
        }
        const unitId = like.slice('path:like:'.length)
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
    })
    return {
        engine: { query },
        query,
        organisationUnitCalls: () =>
            queries.map((q) => ({ params: q.ous?.params as Record<string, unknown> })),
        pathFilters: (unitId: string) =>
            queries.filter((q) =>
                (q.ous?.params as { filter: string[] }).filter.includes(`path:like:${unitId}`)
            ).length,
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
        const rows = await loadOrgUnitRows(engine as never, 'NEO_DEPARTMENT', FIELDS)
        expect(rows.map((r) => r.code).sort()).toEqual(['DEPT_A', 'DEPT_B'])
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
            expect(filter.some((f) => f.startsWith('path:like:'))).toBe(true)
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
        const rows = await loadOrgUnitRows(engine as never, 'NEO_DEPARTMENT', FIELDS)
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
})
