import i18n from '@dhis2/d2-i18n'

/**
 * A text that every catalogue of the app holds and no library's does. The
 * components of `@dhis2/ui` register their own texts under the same
 * namespace, in far more languages than the app has, so the namespace alone
 * does not tell whether the app speaks a language.
 */
const OWN_TEXT = '__MANIFEST_APP_TITLE_Application title'

/**
 * Codes that Java up to version 16 writes for three languages in place of
 * their current ones, and with it DHIS2 2.40.
 */
const WITHDRAWN_CODES: Readonly<Record<string, string>> = { iw: 'he', in: 'id', ji: 'yi' }

/**
 * The BCP 47 tag of a locale as DHIS2 writes it, `uk-UA` for `uk_UA`, or
 * `null` where none is set or it is no locale. DHIS2 writes a locale as
 * Java's `Locale.toString()` does, language, region, and script; a tag that
 * is one already stays as it is.
 */
export const languageTag = (locale: string | null | undefined): string | null => {
    const [language, region, script] = (locale ?? '').split('_')
    const tag = [WITHDRAWN_CODES[language] ?? language, script?.replace('#', ''), region]
        .filter(Boolean)
        .join('-')
    try {
        return new Intl.Locale(tag).toString()
    } catch {
        return null
    }
}

/** Whether the app has texts in the language of `tag`, with its region or without. */
const hasOwnTexts = (tag: string): boolean =>
    [tag, new Intl.Locale(tag).language].some(
        (language) => i18n.getResource(language, 'default', OWN_TEXT) !== undefined
    )

/**
 * The language the app speaks: the first of the account's DHIS2 database
 * language and its interface language that the app has texts for, and English
 * where it has them for neither. The database language comes first because an
 * administrator can add any language to it, while the interface languages are
 * built into DHIS2, which lacks several of the app's. It is the language of
 * the names of forms and departments, too.
 */
export const resolveAppLanguage = (
    databaseLocale: string | null | undefined,
    interfaceLocale: string | null | undefined
): string =>
    [databaseLocale, interfaceLocale]
        .map(languageTag)
        .find((tag): tag is string => tag !== null && hasOwnTexts(tag)) ?? 'en'

/**
 * Has the app speak the language that {@link resolveAppLanguage} finds, with
 * the document's language and writing direction following it. The app
 * platform has set all three from the interface language by the time it
 * renders the app, so this runs before the app shows its first text.
 */
export const applyAppLanguage = (databaseLocale: string | null | undefined): void => {
    const language = resolveAppLanguage(databaseLocale, i18n.language)
    i18n.changeLanguage(language)
    document.documentElement.setAttribute('lang', language)
    document.documentElement.setAttribute('dir', i18n.dir(language))
}
