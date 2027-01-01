import i18n from '@dhis2/d2-i18n'

/**
 * Human-readable name of the language of a BCP 47 tag in the app's own
 * language (e.g. `en` → "English", `de` → "German" in an English UI /
 * "Deutsch" in a German UI), falling back to the raw tag when
 * {@link Intl.DisplayNames} can't resolve it or isn't available.
 */
export const languageLabel = (tag: string): string => {
    try {
        return new Intl.DisplayNames(i18n.language, { type: 'language' }).of(tag) ?? tag
    } catch {
        return tag
    }
}
