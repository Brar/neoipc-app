import { CustomDataProvider, Provider } from '@dhis2/app-runtime'
import i18n from '@dhis2/d2-i18n'
import type { CustomResourceFactory } from '@dhis2/data-engine'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { loadReferenceDataSets } from './api/referenceData'

jest.mock('./api/referenceData', () => ({
    loadReferenceDataSets: jest.fn(),
}))

const mockedLoadReferenceDataSets =
    loadReferenceDataSets as unknown as jest.Mock
mockedLoadReferenceDataSets.mockResolvedValue([])

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const mockData = {
    me: {
        id: 'test-user',
        authorities: [],
    },
}

beforeAll(() => {
    Object.defineProperty(globalThis, 'fetch', {
        configurable: true,
        value: () =>
            Promise.resolve(
                new Response(JSON.stringify([]), {
                    status: 200,
                    headers: { 'Content-Type': 'application/json' },
                })
            ),
    })
})

it('renders without crashing', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)

    const root = createRoot(container)
    await act(async () => {
        root.render(
            <CustomDataProvider data={mockData}>
                <App />
            </CustomDataProvider>
        )
    })

    act(() => root.unmount())
    container.remove()
})

describe('the language of the app', () => {
    // An account without a NeoIPC authority, which the app tells so.
    const account = { id: 'test-user', authorities: [] }
    const noAccess = (language: string): string =>
        i18n.getResource(language, 'default', 'No NeoIPC access')

    /**
     * The app platform's own setting of the interface language, French here,
     * in its order: the document follows i18next within the same task.
     */
    const platformSetsLanguage = (): void => {
        i18n.changeLanguage('fr')
        document.documentElement.setAttribute('dir', 'ltr')
        document.documentElement.setAttribute('lang', 'fr')
    }

    beforeEach(() => {
        i18n.setDefaultNamespace('default')
        platformSetsLanguage()
    })

    afterEach(() => {
        i18n.changeLanguage('en')
        document.documentElement.removeAttribute('lang')
        document.documentElement.removeAttribute('dir')
    })

    /**
     * Render the app for an account with these settings on this minor version
     * of DHIS2 2, run `meanwhile` once it shows a text, and give every text it
     * has shown by then. Like DHIS2, the account's resource answers with the
     * fields the app asks for. It answers last, when nothing but the language
     * is left to wait for.
     */
    const textsShown = async (
        settings: Record<string, string | null>,
        minor: number,
        meanwhile: () => void = () => undefined
    ): Promise<string[]> => {
        const container = document.createElement('div')
        document.body.appendChild(container)
        const shown: string[] = []
        const observer = new MutationObserver((mutations) => {
            for (const { oldValue, addedNodes } of mutations) {
                shown.push(oldValue ?? '', ...Array.from(addedNodes, (node) => node.textContent ?? ''))
            }
        })
        observer.observe(container, {
            childList: true,
            subtree: true,
            characterData: true,
            characterDataOldValue: true,
        })
        const root = createRoot(container)
        let answer: () => void = () => undefined
        const answered = new Promise<void>((resolve) => {
            answer = resolve
        })
        const me: CustomResourceFactory = async (_, query) => {
            await answered
            const fields = String(query.params?.fields).split(',')
            return Object.fromEntries(
                Object.entries({ ...account, settings }).filter(([field]) => fields.includes(field))
            )
        }
        const aTurn = () =>
            act(async () => {
                await new Promise((resolve) => setTimeout(resolve, 0))
            })
        await act(async () => {
            root.render(
                <Provider
                    config={{
                        baseUrl: '..',
                        apiVersion: minor,
                        serverVersion: { full: `2.${minor}.0`, major: 2, minor },
                    }}
                    userInfo={undefined}
                    plugin={false}
                    parentAlertsAdd={undefined}
                    showAlertsInPlugin={false}
                >
                    <CustomDataProvider data={{ me }}>
                        <App />
                    </CustomDataProvider>
                </Provider>
            )
        })
        expect(container.textContent).toBe('')
        answer()
        while (container.textContent === '') await aTurn()
        meanwhile()
        await aTurn()
        shown.push(container.textContent ?? '')

        observer.disconnect()
        act(() => root.unmount())
        container.remove()
        return shown.filter(Boolean)
    }

    /** Asserts that the app spoke `language` from its first text on, and never another one. */
    const expectOnly = (language: string, shown: string[]): void => {
        const others = ['de', 'en', 'fr', 'he'].filter((other) => other !== language)
        expect(shown[shown.length - 1]).toContain(noAccess(language))
        expect(others.filter((other) => shown.join().includes(noAccess(other)))).toEqual([])
    }

    it('is the database language from the first text on, with the document following it', async () => {
        expectOnly('he', await textsShown({ keyDbLocale: 'iw' }, 40))

        expect(document.documentElement.getAttribute('lang')).toBe('he')
        expect(document.documentElement.getAttribute('dir')).toBe('rtl')
    })

    it.each<[string, Record<string, string | null>]>([
        ['none is set', { keyDbLocale: null }],
        ['the answer leaves it out', {}],
        ['the app has no texts in it', { keyDbLocale: 'pt_BR' }],
    ])('is the interface language where %s', async (_, settings) => {
        expectOnly('fr', await textsShown(settings, 41))
    })

    // NEOIPC-COMPAT(unset-database-language): see src/language/appLanguage.ts.
    it.each([
        [41, 'en'],
        [43, 'fr'],
    ])('where DHIS2 2.%i answers "en" is %p', async (minor, language) => {
        expectOnly(language, await textsShown({ keyDbLocale: 'en' }, minor))
    })

    // From DHIS2 2.43 on, the platform sets the interface language again when
    // its query for custom translations answers, however late that is.
    it('stays the database language when the platform sets the interface language again', async () => {
        expectOnly('he', await textsShown({ keyDbLocale: 'he' }, 43, platformSetsLanguage))

        expect(i18n.language).toBe('he')
        expect(document.documentElement.getAttribute('lang')).toBe('he')
        expect(document.documentElement.getAttribute('dir')).toBe('rtl')
    })
})

it('announces failed app-data loading through a region that stood while loading', async () => {
    mockedLoadReferenceDataSets.mockRejectedValueOnce(
        new Error('service offline')
    )
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)

    // The commit happens as the synchronous act returns: querying inside
    // the act body would see a container nothing was rendered into yet.
    act(() => {
        root.render(
            <CustomDataProvider data={mockData}>
                <App />
            </CustomDataProvider>
        )
    })
    const regionWhileLoading = container.querySelector('[role="alert"]')
    expect(regionWhileLoading).not.toBeNull()
    expect(regionWhileLoading?.textContent).toBe('')

    await act(async () => {})

    const region = container.querySelector('[role="alert"]')
    expect(region).toBe(regionWhileLoading)
    expect(region?.textContent).toContain('Failed to load NeoIPC app data')
    expect(region?.textContent).toContain('service offline')

    act(() => root.unmount())
    container.remove()
})
