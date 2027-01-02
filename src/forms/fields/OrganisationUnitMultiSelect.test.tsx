import { useDataEngine } from '@dhis2/app-runtime'
import i18n from '@dhis2/d2-i18n'
import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { subtreeEngine } from '../../test-utils/subtreeEngine'
import { OrgUnitRow } from './orgUnits'
import OrganisationUnitMultiSelect from './OrganisationUnitMultiSelect'

// The org-unit query is the component's data boundary; what is under test
// is what the picker does with its outcome — including where the failure
// and the missing-code notice are announced.
jest.mock('@dhis2/app-runtime', () => ({
    useDataEngine: jest.fn(),
}))

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const initialLanguage = i18n.language

const mockedUseDataEngine = useDataEngine as jest.MockedFunction<
    typeof useDataEngine
>

const row = (
    id: string,
    code: string | null,
    displayName: string
): OrgUnitRow => ({ id, code, displayName })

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
        i18n.language = initialLanguage
        jest.clearAllMocks()
    })

    const render = (
        overrides: Partial<{
            selectedCodes: string[]
            excludeGroupCodes: string[]
            onChange: (codes: string[]) => void
            emptyMeansAll: boolean
            groupCode: string
            collapseWhenSingle: boolean
        }> = {}
    ): void => {
        act(() =>
            root.render(
                <OrganisationUnitMultiSelect
                    name="departmentFilter"
                    label="Departments"
                    singleLabel="Department"
                    groupCode={overrides.groupCode ?? 'NEO_DEPARTMENT'}
                    selectedCodes={overrides.selectedCodes ?? []}
                    excludeGroupCodes={overrides.excludeGroupCodes}
                    emptyMeansAll={overrides.emptyMeansAll ?? false}
                    collapseWhenSingle={overrides.collapseWhenSingle ?? false}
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
                    // DHIS2 leaves the key out entirely where a unit carries
                    // no code; the notice must count this row too.
                    { id: 'o4', displayName: 'Keyless ward' },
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
        expect(region.textContent).toContain('3')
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

    // Every load carries the marks, so the exclusion toggle only applies
    // them: including test data keeps a marked department in the selection,
    // excluding them again drops it from the marks already in hand, and
    // neither flip starts a read of its own.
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
        expect(markedReads()).toBe(1)
    })

    // The notice names a department that left because test data are
    // excluded; once test data are included again, that reason is gone and
    // the notice must leave with it — nothing was newly dropped, so only
    // the notice's own condition can end it.
    it('drops the test-unit notice when test data are included again', async () => {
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
        expect(regionOf('status').textContent).toContain(
            'No longer selected, because test data are not included: Test Laboratory Ward'
        )

        render({
            selectedCodes: ['DEPT_A'],
            excludeGroupCodes: undefined,
            onChange,
        })
        await settle()
        expect(regionOf('status').textContent).not.toContain(
            'No longer selected, because test data are not included'
        )
        // Including test data again must not bring the dropped department
        // back into the selection on its own: the user adds it, or it stays
        // out.
        expect(
            onChange.mock.calls.every((call) => !call[0].includes('DEPT_T'))
        ).toBe(true)
    })

    // A notice once shown, test data switched back on and off again with
    // nothing leaving in between: the old sentence must not return as if the
    // second exclusion had dropped anything. What was dropped is cleared
    // when the exclusion changes, before the selection is compared with the
    // list — not merely hidden.
    it('names no departure on a later exclusion that removed nothing', async () => {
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
        expect(regionOf('status').textContent).toContain(
            'No longer selected, because test data are not included: Test Laboratory Ward'
        )

        render({
            selectedCodes: ['DEPT_A'],
            excludeGroupCodes: undefined,
            onChange,
        })
        await settle()

        render({
            selectedCodes: ['DEPT_A'],
            excludeGroupCodes: ['TEST_UNITS'],
            onChange,
        })
        await settle()
        expect(regionOf('status').textContent).not.toContain(
            'No longer selected'
        )
    })

    // A department that left because it is no longer available left for a
    // reason the test-data toggle does not touch: the toggle must not end
    // that notice.
    it('keeps the notice of an unavailable department through a test-data toggle', async () => {
        const { query: subtreeQuery } = subtreeEngine({
            units: [{ id: 'u1', path: '/root/u1' }],
            rowsByUnit: { u1: [row('d1', 'DEPT_A', 'Internal Medicine')] },
        })
        installEngine(subtreeQuery)
        const onChange = jest.fn()

        render({ selectedCodes: ['GONE'], onChange })
        await settle()
        expect(regionOf('status').textContent).toContain(
            'No longer selected, because no longer available: GONE'
        )

        render({
            selectedCodes: [],
            excludeGroupCodes: ['TEST_UNITS'],
            onChange,
        })
        await settle()
        expect(regionOf('status').textContent).toContain(
            'No longer selected, because no longer available: GONE'
        )
    })

    // A department that leaves later joins the notice and takes no name away
    // from it: what is unavailable still is.
    it('adds a test department to the notice of an unavailable one', async () => {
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

        render({ selectedCodes: ['GONE', 'DEPT_T'], onChange })
        await settle()
        expect(onChange).toHaveBeenLastCalledWith(['DEPT_T'])

        render({ selectedCodes: ['DEPT_T'], onChange })
        await settle()
        render({
            selectedCodes: ['DEPT_T'],
            excludeGroupCodes: ['TEST_UNITS'],
            onChange,
        })
        await settle()
        expect(onChange).toHaveBeenLastCalledWith([])
        render({
            selectedCodes: [],
            excludeGroupCodes: ['TEST_UNITS'],
            onChange,
        })
        await settle()

        const status = regionOf('status').textContent
        expect(status).toContain(
            'No longer selected, because test data are not included: Test Laboratory Ward'
        )
        expect(status).toContain(
            'No longer selected, because no longer available: GONE'
        )
    })

    // A lone department that the picker selects by itself leaves the notice
    // alone as well.
    it('keeps the notice of an unavailable department when the lone option is selected', async () => {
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

        render({ selectedCodes: ['GONE'], collapseWhenSingle: true, onChange })
        await settle()
        render({ selectedCodes: [], collapseWhenSingle: true, onChange })
        await settle()
        render({
            selectedCodes: [],
            collapseWhenSingle: true,
            excludeGroupCodes: ['TEST_UNITS'],
            onChange,
        })
        await settle()

        expect(onChange).toHaveBeenLastCalledWith(['DEPT_A'])
        expect(regionOf('status').textContent).toContain(
            'No longer selected, because no longer available: GONE'
        )
    })

    // Each dropped name stands on its own reason: lifting an exclusion
    // other than test data makes the department it held pickable again, so
    // that half of the notice ends, while the test-unit half stands on the
    // test-data exclusion and must not go with it.
    it('ends each dropped name with the reason that named it', async () => {
        const { query: subtreeQuery } = subtreeEngine({
            units: [{ id: 'u1', path: '/root/h1/u1' }],
            rowsByUnit: {
                u1: [
                    row('d1', 'DEPT_A', 'Internal Medicine'),
                    row('t1', 'DEPT_T', 'Test Laboratory Ward'),
                    {
                        id: 'q1',
                        code: 'DEPT_Q',
                        displayName: 'Quarantine Ward',
                        organisationUnitGroups: [{ code: 'QUARANTINE' }],
                    },
                ],
            },
            attributeId: 'attr1',
            markedByUnit: { u1: ['t1'] },
        })
        installEngine(subtreeQuery)
        const onChange = jest.fn()

        render({
            selectedCodes: ['DEPT_A', 'DEPT_T', 'DEPT_Q'],
            excludeGroupCodes: ['TEST_UNITS', 'QUARANTINE'],
            onChange,
        })
        await settle()
        expect(regionOf('status').textContent).toContain(
            'No longer selected, because test data are not included: Test Laboratory Ward'
        )
        expect(regionOf('status').textContent).toContain(
            'No longer selected, because no longer available: Quarantine Ward'
        )

        render({
            selectedCodes: ['DEPT_A'],
            excludeGroupCodes: ['TEST_UNITS'],
            onChange,
        })
        await settle()
        expect(regionOf('status').textContent).toContain(
            'No longer selected, because test data are not included: Test Laboratory Ward'
        )
        expect(regionOf('status').textContent).not.toContain(
            'no longer available'
        )

        render({
            selectedCodes: ['DEPT_A'],
            excludeGroupCodes: undefined,
            onChange,
        })
        await settle()
        expect(regionOf('status').textContent).not.toContain(
            'No longer selected'
        )
    })

    // The user put the test department back while test data were included;
    // excluding them once more drops it anew, and the notice must name it
    // again. This one passes on the committed behaviour as well: it is the
    // pin of what the render-phase reset must keep — the fresh drop of the
    // re-selection still names the department.
    it('names the test department again when test data are excluded once more after a re-selection', async () => {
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
        expect(regionOf('status').textContent).toContain(
            'No longer selected, because test data are not included: Test Laboratory Ward'
        )

        render({
            selectedCodes: ['DEPT_A', 'DEPT_T'],
            excludeGroupCodes: undefined,
            onChange,
        })
        await settle()
        expect(regionOf('status').textContent).not.toContain(
            'No longer selected'
        )

        render({
            selectedCodes: ['DEPT_A', 'DEPT_T'],
            excludeGroupCodes: ['TEST_UNITS'],
            onChange,
        })
        await settle()
        expect(regionOf('status').textContent).toContain(
            'No longer selected, because test data are not included: Test Laboratory Ward'
        )
    })

    // The marked-department lookup belongs to the department picker alone.
    // The country picker excludes no test units and cannot use the marks, so
    // a failed lookup must leave it working — and a picker of another group
    // sends none of those reads at all.
    it('keeps the picker of another group when the marked-department read fails', async () => {
        const { query: subtreeQuery } = subtreeEngine({
            units: [{ id: 'u1', path: '/root/h1/u1' }],
            rowsByUnit: { u1: [row('c1', 'DE_NORTH', 'North Germany')] },
            attributeId: 'attr1',
            failMarks: true,
        })
        installEngine(subtreeQuery)
        render({ groupCode: 'COUNTRY' })

        await settle()

        expect(regionOf('alert').textContent).toBe('')
        expect(
            host.querySelector('[data-test="dhis2-uicore-select-input"]')
        ).not.toBeNull()
    })

    it('reads no marked-department ids for a group that is not the departments', async () => {
        const { query: subtreeQuery } = subtreeEngine({
            units: [{ id: 'u1', path: '/root/h1/u1' }],
            rowsByUnit: { u1: [row('c1', 'DE_NORTH', 'North Germany')] },
            attributeId: 'attr1',
        })
        installEngine(subtreeQuery)
        render({ groupCode: 'COUNTRY' })

        await settle()

        expect(
            query.mock.calls.filter(([q]) => 'marked' in (q as object)).length
        ).toBe(0)
    })

    // An account that holds no organisation unit at all must hear that its
    // account has none assigned; an empty list alone reads like a hospital
    // without departments.
    it('says the account has no organisation unit assigned where /api/me lists none', async () => {
        const { query: subtreeQuery } = subtreeEngine({ units: [] })
        installEngine(subtreeQuery)
        render()

        await settle()

        expect(regionOf('status').textContent).toContain(
            'Your account has no organisation unit assigned'
        )
    })

    // The same announcement must not stand where the account does have
    // capture units and their subtrees are simply empty: there the reads
    // happened, and the account's assignment is not the reason.
    it("does not blame the account's assignment where capture units were read and answered empty", async () => {
        const { query: subtreeQuery } = subtreeEngine({
            units: [{ id: 'u1', path: '/root/u1' }],
        })
        installEngine(subtreeQuery)
        render()

        await settle()

        expect(regionOf('status').textContent).not.toContain(
            'Your account has no organisation unit assigned'
        )
    })

    it('names the test department it left out of the selection and what an empty selection now covers', async () => {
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
            selectedCodes: ['DEPT_T'],
            excludeGroupCodes: ['TEST_UNITS'],
            onChange,
            emptyMeansAll: true,
        })

        await settle()
        expect(onChange).toHaveBeenCalledWith([])

        // The form applied the emptied selection; the notice for what left it
        // stands, and on these pickers an empty selection covers everything.
        render({
            selectedCodes: [],
            excludeGroupCodes: ['TEST_UNITS'],
            onChange,
            emptyMeansAll: true,
        })
        await settle()

        expect(regionOf('status').textContent).toContain(
            'No longer selected, because test data are not included: Test Laboratory Ward'
        )
        expect(regionOf('status').textContent).toContain(
            'No department is selected now, so the report covers all of them.'
        )

        // The Partner picker refuses an empty selection, so its picker never
        // promises that one covers everything.
        render({
            selectedCodes: [],
            excludeGroupCodes: ['TEST_UNITS'],
            onChange,
        })
        await settle()
        expect(regionOf('status').textContent).not.toContain(
            'No department is selected now, so the report covers all of them.'
        )
    })

    // A choice that was empty from the start is what the field's help text
    // already asks for, so the picker says nothing about all departments
    // until a notice names what left the choice.
    it('says nothing about all departments when the choice was empty from the start', async () => {
        const { query: subtreeQuery } = subtreeEngine({
            units: [{ id: 'u1', path: '/root/u1' }],
            rowsByUnit: {
                u1: [
                    row('d1', 'DEPT_A', 'Internal Medicine'),
                    row('d2', 'DEPT_B', 'Neonatology'),
                ],
            },
        })
        installEngine(subtreeQuery)
        render({ emptyMeansAll: true })

        await settle()

        expect(regionOf('status').textContent).not.toContain(
            'No department is selected now, so the report covers all of them.'
        )
        expect(regionOf('status').textContent).not.toContain(
            'No longer selected, because'
        )
    })

    // A department name is metadata text and may hold characters i18next
    // would otherwise escape or re-read; the notice must show it as written.
    it('renders a dropped department name as written', async () => {
        const name = 'R&D Ward $t(nested)/ICU'
        const { query: subtreeQuery } = subtreeEngine({
            units: [{ id: 'u1', path: '/root/u1' }],
            rowsByUnit: {
                u1: [row('t1', 'DEPT_T', name)],
            },
            attributeId: 'attr1',
            markedByUnit: { u1: ['t1'] },
        })
        installEngine(subtreeQuery)
        render({
            selectedCodes: ['DEPT_T'],
            excludeGroupCodes: ['TEST_UNITS'],
        })

        await settle()

        expect(regionOf('status').textContent).toContain(
            `No longer selected, because test data are not included: ${name}`
        )
    })

    // i18next reads a value that it inserts once more, for placeholders too.
    it('renders a placeholder in a dropped name as written, in either notice', async () => {
        const name = 'Calibration {{missing}} Ward'
        const { query: subtreeQuery } = subtreeEngine({
            units: [{ id: 'u1', path: '/root/u1' }],
            rowsByUnit: {
                u1: [row('t1', 'DEPT_T', name)],
            },
            attributeId: 'attr1',
            markedByUnit: { u1: ['t1'] },
        })
        installEngine(subtreeQuery)
        render({
            selectedCodes: ['DEPT_T', 'GONE_{{missing}}'],
            excludeGroupCodes: ['TEST_UNITS'],
        })

        await settle()

        const status = regionOf('status').textContent
        expect(status).toContain(
            `No longer selected, because test data are not included: ${name}`
        )
        expect(status).toContain(
            'No longer selected, because no longer available: GONE_{{missing}}'
        )
    })

    // Switching "Include test data" off must not wait for a new read of the
    // departments: the marks are read on every load and the switch only
    // applies them, so the marked department leaves the selection with the
    // switch itself, and a read that would fail takes neither the picker nor
    // the choice with it.
    it('drops a marked department when test data are excluded, without waiting for a new read', async () => {
        const { query: subtreeQuery, controls } = subtreeEngine({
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

        render({ selectedCodes: ['DEPT_A', 'DEPT_T'] })
        await settle()
        controls.holdRowReadsAfter = 1

        render({
            selectedCodes: ['DEPT_A', 'DEPT_T'],
            excludeGroupCodes: ['TEST_UNITS'],
            onChange,
        })

        expect(onChange).toHaveBeenCalledWith(['DEPT_A'])
        expect(host.querySelector('[data-test="departmentFilter"]')).not.toBeNull()
        controls.releaseHeld()
        await settle()
    })

    it('keeps the picker on screen when test data are excluded, where a new read would fail', async () => {
        const { query: subtreeQuery, controls } = subtreeEngine({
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

        render({ selectedCodes: ['DEPT_A', 'DEPT_T'] })
        await settle()
        controls.failRowReadsAfter = 1

        render({
            selectedCodes: ['DEPT_A', 'DEPT_T'],
            excludeGroupCodes: ['TEST_UNITS'],
            onChange,
        })
        await settle()

        expect(regionOf('alert').textContent).toBe('')
        expect(host.querySelector('[data-test="departmentFilter"]')).not.toBeNull()
        expect(onChange).toHaveBeenCalledWith(['DEPT_A'])
    })

    // A group member and a department the attribute marks leave together;
    // the reconciliation runs once, over rows that already hold the marks,
    // and one notice names both.
    it('names both kinds of department that leave the selection in one notice', async () => {
        const { query: subtreeQuery } = subtreeEngine({
            units: [{ id: 'u1', path: '/root/h1/u1' }],
            rowsByUnit: {
                u1: [
                    {
                        id: 'g1',
                        code: 'DEPT_G',
                        displayName: 'Quarantine Ward',
                        organisationUnitGroups: [{ code: 'TEST_UNITS' }],
                    },
                    { id: 'm1', code: 'DEPT_M', displayName: 'Calibration Ward' },
                    row('d1', 'DEPT_A', 'Internal Medicine'),
                ],
            },
            attributeId: 'attr1',
            markedByUnit: { u1: ['m1'] },
        })
        installEngine(subtreeQuery)
        let selection = ['DEPT_G', 'DEPT_M']
        const onChange = jest.fn((codes: string[]) => {
            selection = codes
        })

        render({ selectedCodes: selection, onChange })
        await settle()

        // The form re-renders with what the picker handed it while a new
        // read of the departments is still in flight — where a second
        // reconciliation would replace the first notice.
        render({
            selectedCodes: selection,
            excludeGroupCodes: ['TEST_UNITS'],
            onChange,
        })
        render({
            selectedCodes: selection,
            excludeGroupCodes: ['TEST_UNITS'],
            onChange,
        })
        await settle()
        render({
            selectedCodes: selection,
            excludeGroupCodes: ['TEST_UNITS'],
            onChange,
        })
        await settle()

        expect(regionOf('status').textContent).toContain(
            'No longer selected, because test data are not included: Quarantine Ward, Calibration Ward'
        )
        expect(onChange).toHaveBeenLastCalledWith([])
    })

    it('names both kinds that left when the picker collapses to the last one', async () => {
        const { query: subtreeQuery } = subtreeEngine({
            units: [{ id: 'u1', path: '/root/h1/u1' }],
            rowsByUnit: {
                u1: [
                    {
                        id: 'g1',
                        code: 'DEPT_G',
                        displayName: 'Quarantine Ward',
                        organisationUnitGroups: [{ code: 'TEST_UNITS' }],
                    },
                    { id: 'm1', code: 'DEPT_M', displayName: 'Calibration Ward' },
                    row('d1', 'DEPT_A', 'Internal Medicine'),
                ],
            },
            attributeId: 'attr1',
            markedByUnit: { u1: ['m1'] },
        })
        installEngine(subtreeQuery)
        let selection = ['DEPT_G', 'DEPT_M']
        const onChange = jest.fn((codes: string[]) => {
            selection = codes
        })

        render({ selectedCodes: selection, onChange })
        await settle()

        render({
            selectedCodes: selection,
            excludeGroupCodes: ['TEST_UNITS'],
            onChange,
            collapseWhenSingle: true,
        })
        render({
            selectedCodes: selection,
            excludeGroupCodes: ['TEST_UNITS'],
            onChange,
            collapseWhenSingle: true,
        })
        await settle()
        render({
            selectedCodes: selection,
            excludeGroupCodes: ['TEST_UNITS'],
            onChange,
            collapseWhenSingle: true,
        })
        await settle()

        expect(regionOf('status').textContent).toContain(
            'No longer selected, because test data are not included: Quarantine Ward, Calibration Ward'
        )
        expect(
            host.querySelector('[data-test="departmentFilter-single"]')?.textContent
        ).toContain('Internal Medicine')
        expect(onChange).toHaveBeenLastCalledWith(['DEPT_A'])
    })

    // "No department is selected now, so the report covers all of them." is
    // only true while a department can be picked at all: where every
    // department of the account is a test unit, the notice beside it says
    // the opposite, and a report over "all" of them validates none.
    it('does not promise the report covers all departments where none can be picked', async () => {
        const { query: subtreeQuery } = subtreeEngine({
            units: [{ id: 'u1', path: '/root/h1/u1' }],
            rowsByUnit: {
                u1: [
                    { id: 't1', code: 'DEPT_T1', displayName: 'Calibration Ward' },
                    { id: 't2', code: 'DEPT_T2', displayName: 'Test Bench' },
                ],
            },
            attributeId: 'attr1',
            markedByUnit: { u1: ['t1', 't2'] },
        })
        installEngine(subtreeQuery)
        let selection = ['DEPT_T1']
        const onChange = jest.fn((codes: string[]) => {
            selection = codes
        })

        render({ selectedCodes: selection, emptyMeansAll: true, onChange })
        await settle()

        render({
            selectedCodes: selection,
            excludeGroupCodes: ['TEST_UNITS'],
            emptyMeansAll: true,
            onChange,
        })
        await settle()
        render({
            selectedCodes: selection,
            excludeGroupCodes: ['TEST_UNITS'],
            emptyMeansAll: true,
            onChange,
        })
        await settle()

        const status = regionOf('status').textContent ?? ''
        expect(status).toContain(
            'No longer selected, because test data are not included: Calibration Ward'
        )
        expect(status).not.toContain(
            'No department is selected now, so the report covers all of them.'
        )
    })

    it('promises the report covers all departments while one of them can still be picked', async () => {
        const { query: subtreeQuery } = subtreeEngine({
            units: [{ id: 'u1', path: '/root/h1/u1' }],
            rowsByUnit: {
                u1: [
                    { id: 't1', code: 'DEPT_T1', displayName: 'Calibration Ward' },
                    row('d1', 'DEPT_A', 'Internal Medicine'),
                ],
            },
            attributeId: 'attr1',
            markedByUnit: { u1: ['t1'] },
        })
        installEngine(subtreeQuery)
        let selection = ['DEPT_T1']
        const onChange = jest.fn((codes: string[]) => {
            selection = codes
        })

        render({ selectedCodes: selection, emptyMeansAll: true, onChange })
        await settle()

        render({
            selectedCodes: selection,
            excludeGroupCodes: ['TEST_UNITS'],
            emptyMeansAll: true,
            onChange,
        })
        await settle()
        render({
            selectedCodes: selection,
            excludeGroupCodes: ['TEST_UNITS'],
            emptyMeansAll: true,
            onChange,
        })
        await settle()

        expect(regionOf('status').textContent).toContain(
            'No department is selected now, so the report covers all of them.'
        )
    })

    // A member of the `TEST_UNITS` group needs no attribute mark to be a
    // test unit: it leaves under the test-data notice, never as "no longer
    // available", whatever else the read found.
    it('names a TEST_UNITS group member as test data it left out, with no department marked', async () => {
        const { query: subtreeQuery } = subtreeEngine({
            units: [{ id: 'u1', path: '/root/h1/u1' }],
            rowsByUnit: {
                u1: [
                    {
                        id: 'g1',
                        code: 'DEPT_G',
                        displayName: 'Quarantine Ward',
                        organisationUnitGroups: [{ code: 'TEST_UNITS' }],
                    },
                    row('d1', 'DEPT_A', 'Internal Medicine'),
                ],
            },
        })
        installEngine(subtreeQuery)
        const onChange = jest.fn()

        render({
            selectedCodes: ['DEPT_G'],
            excludeGroupCodes: ['TEST_UNITS'],
            onChange,
        })
        await settle()

        const status = regionOf('status').textContent ?? ''
        expect(status).toContain(
            'No longer selected, because test data are not included: Quarantine Ward'
        )
        expect(status).not.toContain('no longer available')
    })

    // A standing notice belongs to the read it came from; a new read answers
    // about the departments now, and must not be shown behind the old news.
    it('drops a standing notice when a new read of the departments starts', async () => {
        const { query: subtreeQuery } = subtreeEngine({
            units: [{ id: 'u1', path: '/root/u1' }],
            rowsByUnit: { u1: [row('d1', 'DEPT_A', 'Internal Medicine')] },
        })
        installEngine(subtreeQuery)
        const onChange = jest.fn()

        render({ selectedCodes: ['GONE'], onChange })
        await settle()
        expect(regionOf('status').textContent).toContain(
            'No longer selected, because no longer available: GONE'
        )

        render({ selectedCodes: [], onChange, groupCode: 'NEO_HOSPITAL' })
        await settle()
        expect(regionOf('status').textContent).not.toContain(
            'No longer selected'
        )
    })

    it('names the department that left the selection for no longer being available', async () => {
        const { query: subtreeQuery } = subtreeEngine({
            units: [{ id: 'u1', path: '/root/u1' }],
            rowsByUnit: { u1: [row('d1', 'DEPT_A', 'Internal Medicine')] },
        })
        installEngine(subtreeQuery)
        const onChange = jest.fn()
        render({ selectedCodes: ['GONE'], onChange })

        await settle()
        expect(onChange).toHaveBeenCalledWith([])

        render({ selectedCodes: [], onChange })
        await settle()

        expect(regionOf('status').textContent).toContain(
            'No longer selected, because no longer available: GONE'
        )
    })

    // A superseded load keeps running until it answers; its rows belong to an
    // exclusion the user has already changed and must never land behind the
    // newer ones.
    it('discards the rows of a load that was superseded while it was in flight', async () => {
        const units = [{ id: 'u1', path: '/root/u1' }]
        let holdFirst: (rows: OrgUnitRow[]) => void = () => {
            throw new Error('the first subtree read never left')
        }
        let firstRead = true
        const raceQuery = jest.fn(async (q: Record<string, unknown>) => {
            if ('me' in q) {
                return { me: { organisationUnits: units } }
            }
            if ('attr' in q) {
                return { attr: { attributes: [] } }
            }
            const params = (q.ous as { params: Record<string, unknown> })
                .params
            const filter = params.filter as string[]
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
            const like = filter.find((f) => f.startsWith('path:like:'))
            const unitId = like?.slice('path:like:'.length) ?? ''
            if (unitId === '') {
                throw new Error(
                    `subtree read sent without a whole identifier behind path:like: ${JSON.stringify(filter)}`
                )
            }
            if (firstRead) {
                firstRead = false
                return new Promise((resolve) => {
                    holdFirst = (held) =>
                        resolve({
                            ous: {
                                pager: { page: 1, pageCount: 1 },
                                organisationUnits: held,
                            },
                        })
                })
            }
            return {
                ous: {
                    pager: { page: 1, pageCount: 1 },
                    organisationUnits: [row('d2', 'DEPT_B', 'Neonatology')],
                },
            }
        })
        installEngine(raceQuery)

        render()
        await flush()
        await flush()

        // Restart the load while the first subtree read is still in flight:
        // another group of departments, which is the change that starts a
        // new load.
        render({ groupCode: 'NEO_WARD' })
        await settle()

        // The first read answers, after the second load has landed.
        holdFirst([row('d1', 'DEPT_A', 'Internal Medicine')])
        await settle()

        expect(onRowsLoaded).toHaveBeenCalledTimes(1)
        const loaded = onRowsLoaded.mock.calls[0][0] as OrgUnitRow[]
        expect(loaded.map((r) => r.code)).toEqual(['DEPT_B'])
    })

    // The department order follows the app's language, not the browser's
    // own: German sorts `Ö` with `O`, so "Örebro" comes before "Oslo";
    // Swedish counts `Ö` as a letter of its own after `Z`, so it comes
    // after. The options sit in the Layer portal on document.body, each
    // carrying its value in `data-value`, in the order the picker built
    // them.
    const renderTwoDepartments = async (): Promise<void> => {
        const { query: subtreeQuery } = subtreeEngine({
            units: [{ id: 'u1', path: '/root/h1/u1' }],
            rowsByUnit: {
                u1: [
                    row('o1', 'DEPT_ORE', 'Örebro'),
                    row('o2', 'DEPT_OSL', 'Oslo'),
                ],
            },
            attributeId: 'attr1',
        })
        installEngine(subtreeQuery)
        render()
        await settle()
    }

    const openOptionOrder = (): string[] => {
        const toggle = host.querySelector<HTMLElement>(
            '[data-test="dhis2-uicore-select-input"]'
        )
        if (!toggle) throw new Error('no picker on the page')
        act(() => toggle.click())
        return Array.from(
            document.body.querySelectorAll<HTMLElement>('[data-value]')
        ).map((option) => String(option.dataset.value))
    }

    // The two names order the same in German and in the default collation,
    // so this pair cannot show that a locale reached the comparator — the
    // Swedish test below, where Ö sorts after Z, is what pins the sort.
    // This one fails where the picker hands `localeCompare` a tag the
    // platform cannot read, which throws and takes the picker down.
    it('orders the departments as German sorts them', async () => {
        i18n.language = 'de'
        await renderTwoDepartments()

        expect(openOptionOrder()).toEqual(['DEPT_ORE', 'DEPT_OSL'])
    })

    it('orders the departments as Swedish sorts them', async () => {
        i18n.language = 'sv'
        await renderTwoDepartments()

        expect(openOptionOrder()).toEqual(['DEPT_OSL', 'DEPT_ORE'])
    })
})
