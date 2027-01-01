import { readdirSync } from 'fs'
import { join } from 'path'
import i18n from '@dhis2/d2-i18n'
import '../locales'
import { applyAppLanguage, languageTag, resolveAppLanguage } from './appLanguage'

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
        ['', null],
        [null, null],
        [undefined, null],
        ['not a locale', null],
    ])('reads %p as %p', (locale, tag) => {
        expect(languageTag(locale)).toBe(tag)
    })
})

describe('resolveAppLanguage', () => {
    it.each([
        // The database language wins over an interface language the app has as well.
        ['de', 'fr', 'de'],
        ['uk_UA', 'en', 'uk-UA'],
        // None set, as DHIS2 2.40 and 2.41 answer it.
        [null, 'fr', 'fr'],
        [undefined, 'es-AR', 'es-AR'],
        // From DHIS2 2.42 on, none set reads as English, like the names of its forms.
        ['en', 'fr', 'en'],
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

describe('applyAppLanguage', () => {
    beforeAll(() => {
        // As the app platform sets it before it renders the app.
        i18n.setDefaultNamespace('default')
    })

    beforeEach(() => {
        i18n.changeLanguage('fr')
        root.setAttribute('lang', 'fr')
        root.setAttribute('dir', 'ltr')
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
            applyAppLanguage(database)

            const text = i18n.t('Report language')
            expect(text).not.toBe('Report language')
            expect(text).toBe(i18n.getResource(catalogue, 'default', 'Report language'))
            expect(root.getAttribute('lang')).toBe(lang)
            expect(root.getAttribute('dir')).toBe(dir)
        }
    )
})
