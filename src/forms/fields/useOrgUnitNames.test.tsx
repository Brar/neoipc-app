import { useDataEngine } from '@dhis2/app-runtime'
import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { OrgUnitRow } from './orgUnits'
import { useOrgUnitNames } from './useOrgUnitNames'

// The name lookup is the report forms' data boundary for resolving codes
// outside the pickers; what is under test is which requests it sends and
// what the caller sees while they are in flight, on failure, and after.
jest.mock('@dhis2/app-runtime', () => ({
    useDataEngine: jest.fn(),
}))

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const mockedUseDataEngine = useDataEngine as jest.MockedFunction<
    typeof useDataEngine
>

interface CaptureUnit {
    id: string
    path: string
}

interface ReadFakes {
    units: CaptureUnit[]
    rowsByUnit?: Record<string, OrgUnitRow[]>
    failUnit?: string
}

const subtreeEngine = ({
    units,
    rowsByUnit = {},
    failUnit,
}: ReadFakes): { query: jest.Mock; filters: string[] } => {
    const filters: string[] = []
    const query = jest.fn(async (q: Record<string, unknown>) => {
        if ('me' in q) {
            return { me: { organisationUnits: units } }
        }
        const params = (q.ous as { params: Record<string, unknown> }).params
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
        filters.push(like as string)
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

const row = (id: string, code: string): OrgUnitRow => ({
    id,
    code,
    displayName: `Unit ${code}`,
})

describe('useOrgUnitNames', () => {
    let host: HTMLDivElement
    let root: Root

    beforeEach(() => {
        host = document.createElement('div')
        document.body.appendChild(host)
        root = createRoot(host)
    })

    afterEach(() => {
        act(() => root.unmount())
        host.remove()
        jest.clearAllMocks()
    })

    const renderNames = (): void => {
        const Probe = (): React.ReactElement => {
            const names = useOrgUnitNames('NEO_DEPARTMENT')
            return <span>{JSON.stringify(names)}</span>
        }
        act(() => root.render(<Probe />))
    }

    const settle = async (): Promise<void> => {
        for (let i = 0; i < 8; i += 1) {
            await act(async () => {
                await Promise.resolve()
            })
        }
    }

    const names = (): Record<string, string> =>
        JSON.parse(host.textContent ?? '{}') as Record<string, string>

    it('resolves the names of both subtrees for an account holding two capture units in separate subtrees', async () => {
        const { query } = subtreeEngine({
            units: [
                { id: 'u1', path: '/root/h1/u1' },
                { id: 'u2', path: '/root/h2/u2' },
            ],
            rowsByUnit: {
                u1: [row('d1', 'DEPT_A')],
                u2: [row('d2', 'DEPT_B')],
            },
        })
        mockedUseDataEngine.mockReturnValue({
            query,
        } as unknown as ReturnType<typeof useDataEngine>)
        renderNames()

        await settle()

        expect(names()).toEqual({ DEPT_A: 'Unit DEPT_A', DEPT_B: 'Unit DEPT_B' })
    })

    it('gives a capture unit beneath another one no read of its own', async () => {
        const { query, filters } = subtreeEngine({
            units: [
                { id: 'u1', path: '/root/u1' },
                { id: 'u2', path: '/root/u1/u2' },
            ],
            rowsByUnit: { u1: [row('d1', 'DEPT_A')] },
        })
        mockedUseDataEngine.mockReturnValue({
            query,
        } as unknown as ReturnType<typeof useDataEngine>)
        renderNames()

        await settle()

        expect(filters).toEqual(['path:like:u1'])
        expect(names()).toEqual({ DEPT_A: 'Unit DEPT_A' })
    })

    it('falls back to empty names — every code renders as its code — when one subtree read fails', async () => {
        const { query } = subtreeEngine({
            units: [
                { id: 'u1', path: '/root/h1/u1' },
                { id: 'u2', path: '/root/h2/u2' },
            ],
            rowsByUnit: { u1: [row('d1', 'DEPT_A')] },
            failUnit: 'u2',
        })
        mockedUseDataEngine.mockReturnValue({
            query,
        } as unknown as ReturnType<typeof useDataEngine>)
        renderNames()

        await settle()

        expect(names()).toEqual({})
    })

    it("sends no organisation-unit request without the account's own path filter", async () => {
        const { query, filters } = subtreeEngine({
            units: [
                { id: 'u1', path: '/root/h1/u1' },
                { id: 'u2', path: '/root/h2/u2' },
            ],
        })
        mockedUseDataEngine.mockReturnValue({
            query,
        } as unknown as ReturnType<typeof useDataEngine>)
        renderNames()

        await settle()

        expect(filters.sort()).toEqual(['path:like:u1', 'path:like:u2'])
    })
})
