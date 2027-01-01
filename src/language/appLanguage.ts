import i18n from '@dhis2/d2-i18n'

/**
 * A text that every catalogue of the app holds and no library's does. The
 * components of `@dhis2/ui` register their own texts under the same
 * namespace, in far more languages than the app has, so the namespace alone
 * does not tell whether the app speaks a language.
 */
const OWN_TEXT = '__MANIFEST_APP_TITLE_Application title'

/**
 * The BCP 47 tag of a locale as DHIS2 writes it, `uk-UA` for `uk_UA`, or
 * `null` where none is set or it is no locale. DHIS2 writes a locale as
 * Java's `Locale.toString()` does, language, region, and script; a tag that
 * is one already stays as it is. `Intl.Locale` puts the current codes in place
 * of the withdrawn `iw`, `in`, and `ji`, which Java up to version 16, and with
 * it DHIS2 2.40, writes for Hebrew, Indonesian, and Yiddish.
 */
export const languageTag = (locale: string | null | undefined): string | null => {
    const [language, region, script] = (locale ?? '').split('_')
    const tag = [language, script?.replace('#', ''), region].filter(Boolean).join('-')
    try {
        return new Intl.Locale(tag).toString()
    } catch {
        return null
    }
}

/**
 * The database language that `/api/me` answers with, or `null` where it does
 * not tell that one has been chosen.
 *
 * NEOIPC-COMPAT(unset-database-language): where neither the account nor the
 * instance has a database language, DHIS2 2.40 and 2.41 leave it out, and from
 * 2.42 on it answers `en`, as for an account that has chosen English
 * (DHIS2-22424).
 * So `en` counts as chosen on 2.40 and 2.41 alone. On any other version, and
 * where the version is not known, it counts as none, so that an account
 * without a database language keeps its interface language. `en_GB` and
 * `en_US` are always somebody's choice.
 * Goes once every DHIS2 that serves the app answers
 * `/api/userSettings?key=keyDbLocale&useFallback=false` with `null` for an
 * account without one, and the app asks there whether `en` was chosen:
 * `/api/me` does not tell.
 */
export const chosenDatabaseLocale = (
    answered: string | null | undefined,
    serverVersion: { major?: number; minor?: number } | undefined
): string | null => {
    const tellsNoneFromEnglish =
        serverVersion?.major === 2 && (serverVersion.minor === 40 || serverVersion.minor === 41)
    return answered === 'en' && !tellsNoneFromEnglish ? null : answered ?? null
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
 * The language the app keeps, or `null` while it keeps none. There is one for
 * the whole app: two keepers of different languages would take the language
 * from each other without end.
 */
let keptLanguage: string | null = null

const speakKeptLanguage = (): void => {
    if (keptLanguage === null) return
    i18n.changeLanguage(keptLanguage)
    document.documentElement.setAttribute('lang', keptLanguage)
    document.documentElement.setAttribute('dir', i18n.dir(keptLanguage))
}

// The microtask lets the app platform finish: it sets the document's language
// and direction right after i18next has told of the change.
i18n.on('languageChanged', (language: string) => {
    if (keptLanguage !== null && language !== keptLanguage) queueMicrotask(speakKeptLanguage)
})

/**
 * Has the app speak the language that {@link resolveAppLanguage} finds, with
 * the document's language and writing direction following it, until
 * {@link releaseAppLanguage} is called.
 *
 * The app platform has set all three from the interface language by the time
 * it renders the app. From DHIS2 2.43 on it sets them once more when its query
 * for custom translations answers, which can be after this call, and the app
 * then takes its language back.
 */
export const keepAppLanguage = (databaseLocale: string | null | undefined): void => {
    keptLanguage = resolveAppLanguage(databaseLocale, i18n.language)
    speakKeptLanguage()
}

/** Leaves the language to the app platform from now on. */
export const releaseAppLanguage = (): void => {
    keptLanguage = null
}
