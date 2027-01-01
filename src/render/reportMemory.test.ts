import {
    forgetAll,
    putResult,
    putScroll,
    putValues,
    recall,
} from './reportMemory'

// The store of the last report of each kind, what Back and a menu visit
// hand back. Its numbers tell a history entry whether it still stands on
// the report it was written for; the entry shapes are what
// `InlineHtmlReport.test.tsx` drives through the browser's history.
describe('reportMemory', () => {
    beforeEach(() => {
        forgetAll()
    })

    it('knows nothing of a category nobody has visited', () => {
        expect(recall('reports/validation')).toBeUndefined()
    })

    it('holds the form values a category last showed', () => {
        putValues('reports/validation', { period: '2026-12' })

        expect(recall('reports/validation')).toMatchObject({
            reportNumber: 0,
            values: { period: '2026-12' },
            result: null,
            scroll: 0,
        })
    })

    it('numbers every arriving report above the last, whichever kind it is', () => {
        const first = putResult('reports/validation', {
            fragmentHtml: '<p>first</p>',
        } as never)
        const other = putResult('reports/reference', {
            fragmentHtml: '<p>other</p>',
        } as never)
        const second = putResult('reports/validation', {
            fragmentHtml: '<p>second</p>',
        } as never)

        expect(second).toBeGreaterThan(first)
        expect(second).toBeGreaterThan(other)
        expect(recall('reports/validation')).toMatchObject({
            reportNumber: second,
            result: { fragmentHtml: '<p>second</p>' },
        })
    })

    it('numbers a report that left again, so no entry of the old one remains live', () => {
        const old = putResult('reports/validation', {
            fragmentHtml: '<p>gone</p>',
        } as never)
        const cleared = putResult('reports/validation', null)

        expect(cleared).toBeGreaterThan(old)
        expect(recall('reports/validation')).toMatchObject({
            reportNumber: cleared,
            result: null,
        })
    })

    it('keeps what a merge did not touch', () => {
        putValues('reports/validation', { period: '2026-12' })
        putResult('reports/validation', { fragmentHtml: '<p>x</p>' } as never)
        putScroll('reports/validation', 420)

        expect(recall('reports/validation')).toMatchObject({
            values: { period: '2026-12' },
            result: { fragmentHtml: '<p>x</p>' },
            scroll: 420,
        })
    })

    it('forgets everything, as the loss of the session asks', () => {
        putValues('reports/validation', { period: '2026-12' })
        forgetAll()

        expect(recall('reports/validation')).toBeUndefined()
    })
})
