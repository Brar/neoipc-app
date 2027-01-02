import { readdirSync } from 'fs'
import { join } from 'path'
import i18n from '@dhis2/d2-i18n'
import '../locales'
import {
    chosenDatabaseLocale,
    keepAppLanguage,
    languageTag,
    releaseAppLanguage,
    resolveAppLanguage,
} from './appLanguage'

const root = document.documentElement

describe('languageTag', () => {
    it.each([
        ['de', 'de'],
        ['uk_UA', 'uk-UA'],
        ['uz_UZ_Cyrl', 'uz-Cyrl-UZ'],
        ['zh_TW_#Hant', 'zh-Hant-TW'],
        ['de-AT', 'de-AT'],
        ['iw', 'he'],
        ['iw_IL', 'he-IL'],
        ['in_ID', 'id-ID'],
        ['ji', 'yi'],
        ['', null],
        [null, null],
        [undefined, null],
        ['not a locale', null],
    ])('reads %p as %p', (locale, tag) => {
        expect(languageTag(locale)).toBe(tag)
    })
})

// NEOIPC-COMPAT(unset-database-language): see appLanguage.ts.
describe('chosenDatabaseLocale', () => {
    it.each([
        [2, 40],
        [2, 41],
    ])('takes "en" on DHIS2 %i.%i as chosen', (major, minor) => {
        expect(chosenDatabaseLocale('en', { major, minor })).toBe('en')
    })

    it.each([
        ['2.42', { major: 2, minor: 42 }],
        ['2.43', { major: 2, minor: 43 }],
        // The app platform leaves out a part of the version that it reads as 0.
        ['43.0', { major: 43, minor: undefined }],
        ['a version of another kind', { major: 41, minor: 2 }],
        ['an unknown version', undefined],
    ])('takes "en" on %s as none', (_, serverVersion) => {
        expect(chosenDatabaseLocale('en', serverVersion)).toBeNull()
    })

    it.each([
        ['de', 'de'],
        ['en_GB', 'en_GB'],
        ['en_US', 'en_US'],
        [null, null],
        [undefined, null],
    ])('takes %p as %p on every version', (answered, chosen) => {
        for (const minor of [40, 41, 42, 43]) {
            expect(chosenDatabaseLocale(answered, { major: 2, minor })).toBe(chosen)
        }
    })
})

describe('resolveAppLanguage', () => {
    it.each([
        // The database language wins over an interface language the app has as well.
        ['de', 'fr', 'de'],
        ['uk_UA', 'en', 'uk-UA'],
        ['en', 'fr', 'en'],
        ['en_GB', 'fr', 'en-GB'],
        // None set.
        [null, 'fr', 'fr'],
        [undefined, 'es-AR', 'es-AR'],
        // The app has no Portuguese and no Arabic, though DHIS2's components have both.
        ['pt_BR', 'fr', 'fr'],
        ['pt', 'ar', 'en'],
        [null, 'ar', 'en'],
        [null, null, 'en'],
        ['not a locale', 'fr', 'fr'],
    ])('with the database language %p and the interface language %p is %p', (database, ui, language) => {
        expect(resolveAppLanguage(database, ui)).toBe(language)
    })

    it('knows every language that has a catalogue', () => {
        const languages = readdirSync(join(__dirname, '../../i18n'))
            .filter((name) => name.endsWith('.po'))
            .map((name) => name.slice(0, -'.po'.length))

        expect(languages).toContain('de')
        expect(languages.filter((language) => resolveAppLanguage(language, null) !== language)).toEqual([])
    })
})

describe('keepAppLanguage', () => {
    /** What the app platform does before it renders the app, in its order. */
    const platformSetsLanguage = (language: string): void => {
        i18n.changeLanguage(language)
        root.setAttribute('dir', 'ltr')
        root.setAttribute('lang', language)
    }

    beforeAll(() => {
        i18n.setDefaultNamespace('default')
    })

    beforeEach(() => {
        platformSetsLanguage('fr')
    })

    afterEach(() => {
        releaseAppLanguage()
    })

    afterAll(() => {
        i18n.changeLanguage('en')
        root.removeAttribute('lang')
        root.removeAttribute('dir')
    })

    it.each([
        ['de', 'de', 'de', 'ltr'],
        ['uk_UA', 'uk', 'uk-UA', 'ltr'],
        ['iw_IL', 'he', 'he-IL', 'rtl'],
        [null, 'fr', 'fr', 'ltr'],
    ])(
        'has the app speak the database language %p, with the document following it',
        (database, catalogue, lang, dir) => {
            keepAppLanguage(database)

            const text = i18n.t('Report language')
            expect(text).not.toBe('Report language')
            expect(text).toBe(i18n.getResource(catalogue, 'default', 'Report language'))
            expect(root.getAttribute('lang')).toBe(lang)
            expect(root.getAttribute('dir')).toBe(dir)
        }
    )

    it('takes the language back whenever the platform sets its own, until released', async () => {
        const setLanguages: string[] = []
        const record = (language: string): void => {
            setLanguages.push(language)
        }
        keepAppLanguage('he')
        i18n.on('languageChanged', record)
        try {
            for (let time = 0; time < 2; time++) {
                platformSetsLanguage('fr')
                await Promise.resolve()
                expect(root.getAttribute('lang')).toBe('he')
                expect(root.getAttribute('dir')).toBe('rtl')
            }

            releaseAppLanguage()
            platformSetsLanguage('fr')
            await Promise.resolve()
            expect(root.getAttribute('lang')).toBe('fr')
        } finally {
            i18n.off('languageChanged', record)
        }
        expect(setLanguages).toEqual(['fr', 'he', 'fr', 'he', 'fr'])
    })

    it('keeps the last language it was given', async () => {
        keepAppLanguage('he')
        keepAppLanguage('de')
        await Promise.resolve()

        expect(i18n.language).toBe('de')
        expect(root.getAttribute('lang')).toBe('de')
        expect(root.getAttribute('dir')).toBe('ltr')
    })
})
