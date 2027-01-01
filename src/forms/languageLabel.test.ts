import i18n from '@dhis2/d2-i18n'
import { languageLabel } from './languageLabel'

describe('languageLabel', () => {
    const initialLanguage = i18n.language

    afterEach(() => {
        i18n.language = initialLanguage
    })

    it.each([
        ['en', 'German'],
        ['de', 'Deutsch'],
        ['uk-UA', 'німецька'],
    ])('names a language in the language of the app, here %p', (appLanguage, label) => {
        i18n.language = appLanguage

        expect(languageLabel('de')).toBe(label)
    })

    it('shows a tag that names no language as it is', () => {
        expect(languageLabel('not a tag')).toBe('not a tag')
    })
})
