import { createContext, useEffect } from 'react'

// What the app last showed of each report kind, so that leaving the page and
// coming back — through the browser's Back, a Forward, or the menu — hands
// the reader the same report, the same form values, and the same reading
// position. `reportNumber` comes from a counter shared by all kinds: every
// arriving result and every clearing takes a fresh number, so a history
// entry written for one report can tell, by that number alone, whether the
// page it lands on still shows that report. The app does not reload when the
// session is lost, so the page cannot rely on a fresh document to empty this
// store: the 401 and 403 paths call `forgetAll()` themselves.
export interface StoredReport {
    reportNumber: number
    values: unknown
    result: unknown
    scroll: number
}

const store = new Map<string, StoredReport>()

// Never reset with the store: history entries written before a `forgetAll()`
// stay in the browser's history, and a number reused after one would make
// such an entry read as live.
let lastReportNumber = 0

/** The last report of this category, or nothing if none was shown. */
export const recall = (categoryId: string): StoredReport | undefined =>
    store.get(categoryId)

/** Record the values the form of this category last held. */
export const putValues = (categoryId: string, values: unknown): void => {
    const entry = store.get(categoryId)
    if (entry) {
        entry.values = values
    } else {
        store.set(categoryId, {
            reportNumber: lastReportNumber,
            values,
            result: null,
            scroll: 0,
        })
    }
}

/**
 * Record a result — `null` for a page that stands with no report again —
 * and return the number it was given. A history entry keeps that number to
 * tell whether it still stands on the report it was written for.
 */
export const putResult = (categoryId: string, result: unknown): number => {
    lastReportNumber += 1
    const entry = store.get(categoryId)
    if (entry) {
        entry.result = result
        entry.reportNumber = lastReportNumber
    } else {
        store.set(categoryId, {
            reportNumber: lastReportNumber,
            values: undefined,
            result,
            scroll: 0,
        })
    }
    return lastReportNumber
}

/** Record how far the reader had scrolled in the report's pane. */
export const putScroll = (categoryId: string, scroll: number): void => {
    const entry = store.get(categoryId)
    if (entry) {
        entry.scroll = scroll
    } else {
        store.set(categoryId, {
            reportNumber: lastReportNumber,
            values: undefined,
            result: null,
            scroll,
        })
    }
}

/** Empty the store, as the loss of the session asks. */
export const forgetAll = (): void => {
    store.clear()
}

/**
 * Which report the page shows, for the history entries the report's own
 * references push: an entry names the number of the report it was written
 * for, and stands inert on a page showing any other.
 */
export const ReportStepContext = createContext<{
    categoryId: string
    reportNumber: number | null
} | null>(null)

/**
 * The pane the app scrolls — `main`, the scroll container of the app shell —
 * or nothing where no page is mounted.
 */
export const paneElement = (): HTMLElement | null =>
    document.querySelector('main')

/**
 * Hand the page back the reading position its category last had, and leave
 * the current one behind when the page is left.
 */
export const useRememberedPane = (categoryId: string): void => {
    useEffect(() => {
        const pane = paneElement()
        const remembered = recall(categoryId)?.scroll ?? 0
        if (pane) {
            pane.scrollTop = remembered
        }
        return () => {
            const left = paneElement()
            if (left) {
                putScroll(categoryId, left.scrollTop)
            }
        }
    }, [categoryId])
}
