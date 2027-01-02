import i18n from '@dhis2/d2-i18n'
import React, { act, ReactElement } from 'react'
import { createRoot, Root } from 'react-dom/client'
import type { PublicReferenceDataMetadata } from '../AppContext'
import '../locales'
import CollapsibleSection from './CollapsibleSection'
import DateField from './fields/DateField'
import ReferenceDataSelect from './ReferenceDataSelect'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

/** What in the forms follows the app's language besides their texts. */
describe('the language of the app in the forms', () => {
    let host: HTMLDivElement
    let root: Root

    beforeEach(() => {
        i18n.setDefaultNamespace('default')
        host = document.createElement('div')
        document.body.appendChild(host)
        root = createRoot(host)
    })

    afterEach(() => {
        act(() => root.unmount())
        host.remove()
        i18n.changeLanguage('en')
    })

    const renderIn = (language: string, element: ReactElement): void => {
        i18n.changeLanguage(language)
        act(() => root.render(element))
    }

    const elementOf = (selector: string): HTMLElement => {
        const found = document.querySelector<HTMLElement>(selector)
        if (!found) throw new Error(`no ${selector} on the page`)
        return found
    }

    /** Run `action`, and let what it opens find its place on the page. */
    const perform = (action: () => void): Promise<void> =>
        act(async () => {
            action()
            await new Promise((resolve) => setTimeout(resolve, 0))
        })

    it.each([
        ['de', '▸'],
        ['he', '◂'],
    ])('points the arrow of a closed section where a line goes on, in %p', async (language, arrow) => {
        renderIn(language, <CollapsibleSection title="Title">Body</CollapsibleSection>)
        expect(host.textContent).toContain(arrow)

        await perform(() => elementOf('button').click())
        expect(host.textContent).toContain('▾')
        expect(host.textContent).not.toContain(arrow)
    })

    it.each([
        ['de', 'Januar', 'ltr'],
        ['fr', 'janvier', 'ltr'],
        ['uk-UA', 'січень', 'ltr'],
        ['he', 'ינואר', 'rtl'],
    ])('names the months of the calendar in %p', async (language, january, direction) => {
        renderIn(
            language,
            <DateField name="from" label="From" value="2026-01-15" onChange={jest.fn()} />
        )
        await perform(() => elementOf('input[type="text"]').focus())

        const calendar = elementOf('[data-test="calendar"]')
        expect(calendar.textContent).toContain(january)
        expect(calendar.getAttribute('dir')).toBe(direction)
    })

    // Swedish sorts Ö behind Z, German beside O.
    it.each([
        ['de', ['Österreich', 'Zypern']],
        ['sv', ['Zypern', 'Österreich']],
    ])('sorts the countries as %p does', async (language, sorted) => {
        const dataset = (id: string, countries: string[]): PublicReferenceDataMetadata =>
            ({
                id,
                displayName: id,
                reportingPeriodFrom: '2026-01-01',
                reportingPeriodTo: '2026-12-31',
                countries,
            }) as PublicReferenceDataMetadata
        renderIn(
            language,
            <ReferenceDataSelect
                datasets={[dataset('one', ['CY', 'AT']), dataset('two', ['AT'])]}
                value=""
                onChange={jest.fn()}
                countryNames={{ AT: 'Österreich', CY: 'Zypern' }}
            />
        )
        await perform(() => elementOf('[data-test="dhis2-uicore-select-input"]').click())

        const options = Array.from(
            document.querySelectorAll('[data-test="dhis2-uicore-singleselectoption"]'),
            (option) => option.textContent ?? ''
        )
        expect(options.filter((option) => sorted.includes(option))).toEqual(sorted)
    })
})
