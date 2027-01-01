import { OrgUnitRow } from '../forms/fields/orgUnits'

/** One of the account's capture units, as `/api/me` lists them. */
export interface CaptureUnit {
    id: string
    path: string
}

export interface ReadFakes {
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
    // Refuse every marked-ids read, as a failing lookup does.
    failMarks?: boolean
}

// Knobs a test arms after the first load has landed, to hold or fail a
// later row read: whether the toggle starts one at all is part of what the
// tests hold the picker to. They count the row-page reads only; the
// attribute read always answers at once, and the marked-ids reads answer
// at once or, when `failMarks` is armed, fail at once.
export interface ReadControls {
    holdRowReadsAfter: number
    failRowReadsAfter: number
    releaseHeld: () => void
}

/**
 * A fake data engine answering the picker's reads — `/api/me`, the
 * `IsTestunit` attribute id, the marked-department ids, and one page of
 * rows per subtree — for component and form tests that render the real
 * `OrganisationUnitMultiSelect`. It records every filter that leaves, so
 * a test can hold that nothing unfiltered does.
 */
export const subtreeEngine = ({
    units,
    rowsByUnit = {},
    failUnit,
    attributeId = null,
    markedByUnit = {},
    failMarks = false,
}: ReadFakes): {
    query: jest.Mock
    filters: string[]
    controls: ReadControls
} => {
    const filters: string[] = []
    let rowReads = 0
    const heldRowReads: ((value: unknown) => void)[] = []
    const controls: ReadControls = {
        holdRowReadsAfter: Number.POSITIVE_INFINITY,
        failRowReadsAfter: Number.POSITIVE_INFINITY,
        releaseHeld: () => {
            for (const resolve of heldRowReads.splice(0)) {
                resolve({
                    ous: {
                        pager: { page: 1, pageCount: 1 },
                        organisationUnits: [],
                    },
                })
            }
        },
    }
    const query = jest.fn(async (q: Record<string, unknown>) => {
        if ('me' in q) {
            return { me: { organisationUnits: units } }
        }
        if ('attr' in q) {
            const attributes = attributeId === null ? [] : [{ id: attributeId }]
            return { attr: { attributes } }
        }
        if ('marked' in q) {
            if (failMarks) {
                throw new Error('marked-ids read refused')
            }
            const params = (q.marked as { params: Record<string, unknown> })
                .params
            const filter = params.filter as string[]
            const like = filter.find((f) => f.startsWith('path:like:'))
            const unitId = like?.slice('path:like:'.length) ?? ''
            if (unitId === '') {
                throw new Error(
                    `marked-ids read sent without a whole identifier behind path:like: ${JSON.stringify(filter)}`
                )
            }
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
        rowReads += 1
        if (rowReads > controls.failRowReadsAfter) {
            throw new Error(`subtree read ${rowReads} refused`)
        }
        if (rowReads > controls.holdRowReadsAfter) {
            return new Promise((resolve) => {
                heldRowReads.push(resolve)
            })
        }
        if (unitId === failUnit) {
            throw new Error(`read of ${unitId} failed`)
        }
        return {
            ous: {
                pager: { page: 1, pageCount: 1 },
                // Fresh top-level copies: the load under test flags rows
                // in place, and a real answer is freshly parsed per read,
                // so one read's flags must not stand in the fixture or in
                // the next read. The nested metadata is shared — nothing
                // writes into it.
                organisationUnits: (rowsByUnit[unitId] ?? []).map((row) => ({
                    ...row,
                })),
            },
        }
    })
    return { query, filters, controls }
}
