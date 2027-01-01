/**
 * The base language subtag of a language tag, lower-cased: `de` for
 * `de-DE`, `pt` for `pt_BR`. A missing or empty tag gives `en`. The app's
 * language is a BCP 47 tag, while DHIS2 writes its own locales with an
 * underscore, so both separators count.
 */
export const languageSubtag = (tag: string | null | undefined): string =>
    (tag ?? '').split(/[-_]/)[0].toLowerCase() || 'en'

/**
 * The `locale` a report request carries, where `''` sends none. A language
 * the user picked is sent as it is. With the field blank, it is the base
 * subtag of `appLanguage` (the app's `i18n.language`, which
 * `applyAppLanguage()` sets from the account's DHIS2 settings) when the
 * report's locale list `available` contains it, and English when it does
 * not. With the list unknown (`null`), a blank field stays blank, so the
 * request carries no language and the service chooses one from the browser's
 * `Accept-Language`. The forms do not submit while the list is loading, so
 * an unknown list there is one that failed to load.
 */
export const resolveReportLocale = (
    chosen: string,
    appLanguage: string | null | undefined,
    available: readonly string[] | null
): string => {
    if (chosen !== '' || available === null) return chosen
    const subtag = languageSubtag(appLanguage)
    return available.some((tag) => tag.toLowerCase() === subtag) ? subtag : 'en'
}

/**
 * The form values a report form submits, with the report language
 * resolved by {@link resolveReportLocale}. The Partner Report's JSON
 * dataset is sent without a language, whatever the field holds: it carries
 * codes rather than text, and the service checks a language sent with it
 * against that producer's own list rather than the report's, so a language
 * sent for it adds nothing and can turn a download into a refusal.
 */
export const withReportLocale = <T extends { locale: string; outputFormat: string }>(
    values: T,
    appLanguage: string | null | undefined,
    available: readonly string[] | null
): T =>
    values.outputFormat === 'json'
        ? { ...values, locale: '' }
        : { ...values, locale: resolveReportLocale(values.locale, appLanguage, available) }
