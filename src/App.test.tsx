import { CustomDataProvider } from '@dhis2/app-runtime'
import i18n from '@dhis2/d2-i18n'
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

    beforeEach(() => {
        // The app platform has set the interface language before it renders the app.
        i18n.setDefaultNamespace('default')
        i18n.changeLanguage('fr')
    })

    afterEach(() => {
        i18n.changeLanguage('en')
        document.documentElement.removeAttribute('lang')
        document.documentElement.removeAttribute('dir')
    })

    /**
     * What the app shows an account with these settings. The account arrives
     * last, when nothing but the language is left to wait for.
     */
    const textShown = async (settings: Record<string, string | null>): Promise<string> => {
        const container = document.createElement('div')
        document.body.appendChild(container)
        const root = createRoot(container)
        let answer: () => void = () => undefined
        const answered = new Promise<void>((resolve) => {
            answer = resolve
        })
        const me = async () => {
            await answered
            return { ...account, settings }
        }
        await act(async () => {
            root.render(
                <CustomDataProvider data={{ me }}>
                    <App />
                </CustomDataProvider>
            )
        })
        expect(container.textContent).toBe('')
        await act(async () => {
            answer()
            await new Promise((resolve) => setTimeout(resolve, 0))
        })
        const text = container.textContent ?? ''

        act(() => root.unmount())
        container.remove()
        return text
    }

    // Nothing renders the texts again once the language has changed, so the
    // first ones stay: they are in the database language only if the app
    // settled it before.
    it('is the database language from the first text on', async () => {
        expect(noAccess('de')).not.toBe(noAccess('fr'))
        expect(await textShown({ keyDbLocale: 'de' })).toContain(noAccess('de'))
        expect(document.documentElement.getAttribute('lang')).toBe('de')
    })

    it.each<[string, Record<string, string | null>]>([
        ['none is set', { keyDbLocale: null }],
        ['the answer leaves it out', {}],
        ['the app has no texts in it', { keyDbLocale: 'pt_BR' }],
    ])('is the interface language where %s', async (_, settings) => {
        expect(await textShown(settings)).toContain(noAccess('fr'))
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
