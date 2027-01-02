import { createContext, useLayoutEffect } from 'react'

// What the app last showed of each report kind, so that leaving the page and
// coming back — through the browser's Back, a Forward, or the menu — hands
// the reader the same report, the same form values, and the same reading
// position. `reportNumber` comes from a counter shared by all kinds: every
// arriving result and every clearing takes a fresh number, so a history
// entry written for one report can tell, by that number alone, whether the
// page it lands on still shows that report. The app does not reload when the
// session is lost, so the page cannot rely on a fresh document to empty this
// store: the 401 and 403 paths call `forgetAll()` themselves.
/** What the page hands back on arrival: which report, which values, and
 * where the reader had read to. `aux` holds the form's choices that no
 * value carries — the content preset, the benchmark mode — so a returning
 * reader is handed back the form as they left it, not only its values. */
export interface StoredReport {
    reportNumber: number
    values: unknown
    result: unknown
    scroll: number
    aux: Record<string, unknown>
}

const store = new Map<string, StoredReport>()

/** What the reader left behind when they stepped away from a reference. */
export interface StepEntry {
    linkIndex: number
    fromScroll: number
    toScroll: number
    reportNumber: number
}

// What each pushed step entry leads from and to, by the index the router
// gave the entry. The report page remounts when the reader leaves it and
// Back brings them to a step entry, so the entries belong to the session,
// not to the mount that pushed them.
const stepEntries = new Map<number, StepEntry>()

/** Record what a pushed step entry leads from and to, by its entry index. */
export const putStep = (index: number, entry: StepEntry): void => {
    stepEntries.set(index, entry)
}

/** What the reader left at the entry of this index, if a step led from it. */
export const recallStep = (index: number): StepEntry | undefined =>
    stepEntries.get(index)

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
            aux: {},
        })
    }
}

/**
 * Record a form choice that no value carries, merged into what the page
 * remembered before: the reader's content preset and benchmark mode belong
 * to the remembered form as much as the values do.
 */
export const putAux = (
    categoryId: string,
    choices: Record<string, unknown>
): void => {
    const entry = store.get(categoryId)
    if (entry) {
        entry.aux = { ...entry.aux, ...choices }
    } else {
        store.set(categoryId, {
            reportNumber: lastReportNumber,
            values: undefined,
            result: null,
            scroll: 0,
            aux: { ...choices },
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
            aux: {},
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
            aux: {},
        })
    }
}

// The pages that show a report, so the loss of a session reaches them and
// not only the store: a page whose report is gone from the store must not
// go on showing it.
const sessionLossListeners = new Set<() => void>()

/**
 * Call `listener` whenever the store is emptied for the loss of a session,
 * and return the function that stops it again.
 */
export const onSessionLoss = (listener: () => void): (() => void) => {
    sessionLossListeners.add(listener)
    return () => {
        sessionLossListeners.delete(listener)
    }
}

/**
 * Empty the store, as the loss of the session asks. The step entries go
 * with it: the reports they lead through are gone with the store, and the
 * counter goes on, so no history entry that survives can read as live.
 * Mounted pages hear it too and hand their own report back: the data it
 * rendered belongs to a session that is over.
 */
export const forgetAll = (): void => {
    store.clear()
    stepEntries.clear()
    for (const listener of sessionLossListeners) {
        listener()
    }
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
 *
 * A layout effect, so an arrival of a followed reference — whose own entry
 * describes a place deeper in the report, restored by `InlineHtmlReport`'s
 * effect — runs afterwards and wins over the stored position.
 */
export const useRememberedPane = (categoryId: string): void => {
    useLayoutEffect(() => {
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
