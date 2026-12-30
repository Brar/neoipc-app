import { useDataEngine } from '@dhis2/app-runtime'
import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { OrgUnitRow } from './orgUnits'
import OrganisationUnitMultiSelect from './OrganisationUnitMultiSelect'

// The org-unit query is the component's data boundary; what is under test
// is what the picker does with its outcome — including where the failure
// and the missing-code notice are announced.
jest.mock('@dhis2/app-runtime', () => ({
    useDataEngine: jest.fn(),
}))

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const mockedUseDataEngine = useDataEngine as jest.MockedFunction<
    typeof useDataEngine
>

const row = (
    id: string,
    code: string | null,
    displayName: string
): OrgUnitRow => ({ id, code, displayName })

interface CaptureUnit {
    id: string
    path: string
}

interface ReadFakes {
    // The account's capture units, as /api/me lists them.
    units: CaptureUnit[]
    // The rows each subtree read answers with, by capture unit id.
    rowsByUnit?: Record<string, OrgUnitRow[]>
    // A capture unit whose subtree read fails.
    failUnit?: string
    // The id the attributes read answers for IsTestunit; null answers an
    // empty list, which the picker reads as "no department is marked".
    attributeId?: string | null
    // The org-unit ids each subtree's marked-ids read answers with.
    markedByUnit?: Record<string, string[]>
}

// The account reads each of its own subtrees through `path:like:<UID>`; the
// fake answers those reads and records every request that leaves, so a test
// can hold that nothing unfiltered does.
const subtreeEngine = ({
    units,
    rowsByUnit = {},
    failUnit,
    attributeId = null,
    markedByUnit = {},
}: ReadFakes): { query: jest.Mock; filters: string[] } => {
    const filters: string[] = []
    const query = jest.fn(async (q: Record<string, unknown>) => {
        if ('me' in q) {
            return { me: { organisationUnits: units } }
        }
        if ('attr' in q) {
            const attributes = attributeId === null ? [] : [{ id: attributeId }]
            return { attr: { attributes } }
        }
        if ('marked' in q) {
            const params = (q.marked as { params: Record<string, unknown> })
                .params
            const filter = params.filter as string[]
            const like = filter.find((f) => f.startsWith('path:like:'))
            if (like === undefined) {
                throw new Error(
                    `marked-ids read sent without a path:like filter: ${JSON.stringify(filter)}`
                )
            }
            const unitId = like.slice('path:like:'.length)
            const ids = markedByUnit[unitId] ?? []
            return {
                marked: {
                    pager: { page: 1, pageCount: 1 },
                    organisationUnits: ids.map((id) => ({ id })),
                },
            }
        }
        const params = (q.ous as { params: Record<string, unknown> }).params
        const filter = params.filter as string[]
        const like = filter.find((f) => f.startsWith('path:like:'))
        if (like === undefined) {
            throw new Error(
                `subtree read sent without a path:like filter: ${JSON.stringify(filter)}`
            )
        }
        filters.push(like)
        const unitId = like.slice('path:like:'.length)
        if (unitId === failUnit) {
            throw new Error(`read of ${unitId} failed`)
        }
        return {
            ous: {
                pager: { page: 1, pageCount: 1 },
                organisationUnits: rowsByUnit[unitId] ?? [],
            },
        }
    })
    return { query, filters }
}

describe('OrganisationUnitMultiSelect', () => {
    let host: HTMLDivElement
    let root: Root
    let query: jest.Mock
    let onRowsLoaded: jest.Mock

    const installEngine = (q: jest.Mock): void => {
        query = q
        mockedUseDataEngine.mockReturnValue({
            query,
        } as unknown as ReturnType<typeof useDataEngine>)
    }

    beforeEach(() => {
        query = jest.fn()
        onRowsLoaded = jest.fn()
        installEngine(query)
        host = document.createElement('div')
        document.body.appendChild(host)
        root = createRoot(host)
    })

    afterEach(() => {
        act(() => root.unmount())
        host.remove()
        jest.clearAllMocks()
    })

    const render = (
        overrides: Partial<{
            selectedCodes: string[]
            excludeGroupCodes: string[]
            onChange: (codes: string[]) => void
        }> = {}
    ): void => {
        act(() =>
            root.render(
                <OrganisationUnitMultiSelect
                    name="departmentFilter"
                    label="Departments"
                    groupCode="NEO_DEPARTMENT"
                    selectedCodes={overrides.selectedCodes ?? []}
                    excludeGroupCodes={overrides.excludeGroupCodes}
                    onChange={overrides.onChange ?? jest.fn()}
                    onRowsLoaded={onRowsLoaded}
                />
            )
        )
    }

    const flush = async (): Promise<void> => {
        await act(async () => {
            await Promise.resolve()
        })
    }

    // Await the picker's full read sequence: /api/me, then every subtree
    // page it issues in turn, until the rows land.
    const settle = async (): Promise<void> => {
        for (let i = 0; i < 8; i += 1) {
            await flush()
        }
    }

    const regionOf = (role: 'status' | 'alert'): HTMLElement => {
        const found = host.querySelector<HTMLElement>(`[role="${role}"]`)
        if (!found) throw new Error(`no ${role} region on the page`)
        return found
    }

    // The data engine's message reaches the user as written: neither as the
    // HTML entities i18next's escaping makes of slashes and quotation marks,
    // nor read again by i18next for placeholders and nesting.
    it('shows why the organisation units could not be loaded, as the engine words it', async () => {
        const message =
            'Request to /api/organisationUnits failed: "{{count}}" $t(Clear)'
        query.mockRejectedValue(new Error(message))
        render()

        await flush()

        expect(host.textContent).toContain(
            `Failed to load organisation units — ${message}`
        )
    })

    it('holds a load failure in the alert region that stood empty before', async () => {
        query.mockRejectedValue(new Error('502 Bad Gateway'))
        render()

        const region = regionOf('alert')
        expect(region.textContent).toBe('')

        await flush()

        expect(regionOf('alert')).toBe(region)
        expect(region.textContent).toContain('Failed to load organisation units —')
        expect(region.textContent).toContain('502 Bad Gateway')
        // The failure notice replaces the field beside the regions, so a
        // failed load offers no picker.
        expect(
            host.querySelector('[data-test="departmentFilter"]')
        ).toBeNull()
    })

    it('announces units missing a code in the status region that stood empty before', async () => {
        const { query: subtreeQuery } = subtreeEngine({
            units: [{ id: 'u1', path: '/root/u1' }],
            rowsByUnit: {
                u1: [
                    row('o1', 'DEPT_A', 'Internal Medicine'),
                    row('o2', null, 'Un-coded ward'),
                    row('o3', '', 'Codeless ward'),
                ],
            },
        })
        installEngine(subtreeQuery)
        render()

        const region = regionOf('status')
        expect(region.textContent).toBe('')

        await settle()

        expect(regionOf('status')).toBe(region)
        expect(region.textContent).toContain(
            'organisation unit(s) missing a code'
        )
        expect(region.textContent).toContain('2')
        // The coded unit stays pickable beside the notice.
        expect(
            host.querySelector('[data-test="departmentFilter"]')
        ).not.toBeNull()
    })

    it('offers the departments of both subtrees to an account holding two capture units in separate subtrees', async () => {
        const { query: subtreeQuery, filters } = subtreeEngine({
            units: [
                { id: 'u1', path: '/root/h1/u1' },
                { id: 'u2', path: '/root/h2/u2' },
            ],
            rowsByUnit: {
                u1: [row('d1', 'DEPT_A', 'Internal Medicine')],
                u2: [row('d2', 'DEPT_B', 'Neonatology')],
            },
        })
        installEngine(subtreeQuery)
        render()

        await settle()

        expect(onRowsLoaded).toHaveBeenCalledTimes(1)
        const loaded = onRowsLoaded.mock.calls[0][0] as OrgUnitRow[]
        expect(loaded.map((r) => r.code).sort()).toEqual(['DEPT_A', 'DEPT_B'])
        expect(filters.sort()).toEqual(['path:like:u1', 'path:like:u2'])
    })

    it('shows the failed read of one of several subtrees as the load failure, not as an empty list', async () => {
        const { query: subtreeQuery } = subtreeEngine({
            units: [
                { id: 'u1', path: '/root/h1/u1' },
                { id: 'u2', path: '/root/h2/u2' },
            ],
            rowsByUnit: { u1: [row('d1', 'DEPT_A', 'Internal Medicine')] },
            failUnit: 'u2',
        })
        installEngine(subtreeQuery)
        render()

        await settle()

        expect(regionOf('alert').textContent).toContain(
            'Failed to load organisation units —'
        )
        expect(host.querySelector('[data-test="departmentFilter"]')).toBeNull()
        expect(onRowsLoaded).not.toHaveBeenCalled()
    })

    // neoipcr treats a department the `IsTestunit` attribute marks as a test
    // unit even without `TEST_UNITS` group membership; the picker learns this
    // from the ids that attribute marks and a selection holding one must
    // reconcile out exactly as a grouped test department does, or the render
    // it enables aborts or silently narrows.
    it('reconciles a department the lookup marked as a test unit out of the selection while test units are excluded', async () => {
        const { query: subtreeQuery } = subtreeEngine({
            units: [{ id: 'u1', path: '/root/h1/u1' }],
            rowsByUnit: {
                u1: [
                    row('d1', 'DEPT_A', 'Internal Medicine'),
                    row('t1', 'DEPT_T', 'Test Laboratory Ward'),
                ],
            },
            attributeId: 'attr1',
            markedByUnit: { u1: ['t1'] },
        })
        installEngine(subtreeQuery)
        const onChange = jest.fn()
        render({
            selectedCodes: ['DEPT_A', 'DEPT_T'],
            excludeGroupCodes: ['TEST_UNITS'],
            onChange,
        })

        await settle()

        expect(onChange).toHaveBeenCalledWith(['DEPT_A'])
    })

    // The load asks for the marks exactly while the exclusions hold
    // `TEST_UNITS`: including test data again keeps a marked department in
    // the selection and reads no marks, and excluding them again reads the
    // marks afresh and drops the department from the selection.
    it('drops a marked department again when test data are excluded once more', async () => {
        const { query: subtreeQuery } = subtreeEngine({
            units: [{ id: 'u1', path: '/root/h1/u1' }],
            rowsByUnit: {
                u1: [
                    row('d1', 'DEPT_A', 'Internal Medicine'),
                    row('t1', 'DEPT_T', 'Test Laboratory Ward'),
                ],
            },
            attributeId: 'attr1',
            markedByUnit: { u1: ['t1'] },
        })
        installEngine(subtreeQuery)
        const onChange = jest.fn()
        const markedReads = (): number =>
            query.mock.calls.filter(([q]) => 'marked' in (q as object)).length

        render({
            selectedCodes: ['DEPT_A'],
            excludeGroupCodes: ['TEST_UNITS'],
            onChange,
        })
        await settle()
        expect(markedReads()).toBe(1)

        render({
            selectedCodes: ['DEPT_A', 'DEPT_T'],
            excludeGroupCodes: undefined,
            onChange,
        })
        await settle()
        expect(onChange).not.toHaveBeenCalled()
        expect(markedReads()).toBe(1)

        render({
            selectedCodes: ['DEPT_A', 'DEPT_T'],
            excludeGroupCodes: ['TEST_UNITS'],
            onChange,
        })
        await settle()
        expect(onChange).toHaveBeenCalledWith(['DEPT_A'])
        expect(markedReads()).toBe(2)
    })
})
