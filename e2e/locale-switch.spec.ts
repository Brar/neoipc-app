import { test, expect } from '@playwright/test'
import { userByKey } from './users'
import { clearLocale, setLocale } from './api'
import { gotoApp } from './report-actions'

/**
 * The app speaks the account's DHIS2 database language (`keyDbLocale`), and
 * its interface language (`keyUiLocale`) where no database language is set.
 * Both are read at app load, hence the reloads, and a nav label shows which
 * one the app took.
 */
test.describe('language switch', () => {
    test.use({ storageState: userByKey('atReport').storageState })

    // Restore the instance defaults so reruns start from English.
    test.afterEach(async ({ request }) => {
        await clearLocale(request, 'keyDbLocale')
        await clearLocale(request, 'keyUiLocale')
    })

    test('the database language translates the Partner Report nav label', async ({
        page,
        request,
    }) => {
        await gotoApp(page, '/reports/partner')
        await expect(
            page.getByRole('menuitem', { name: 'Partner Report' })
        ).toBeVisible()

        await setLocale(request, 'keyDbLocale', 'de')
        await page.reload()

        await expect(
            page.getByRole('menuitem', { name: 'Partner-Auswertung' })
        ).toBeVisible()
        await expect(
            page.getByRole('menuitem', { name: 'Partner Report' })
        ).toHaveCount(0)
        await expect(page.locator('html')).toHaveAttribute('lang', 'de')
    })

    test('the database language goes before an interface language of another kind', async ({
        page,
        request,
    }) => {
        await setLocale(request, 'keyUiLocale', 'fr')
        await setLocale(request, 'keyDbLocale', 'de')
        await gotoApp(page, '/reports/partner')

        await expect(
            page.getByRole('menuitem', { name: 'Partner-Auswertung' })
        ).toBeVisible()
    })

    // NEOIPC-COMPAT(unset-database-language): see src/language/appLanguage.ts.
    // DHIS2 2.42 and later answer "en" here, where 2.40 and 2.41 answer none.
    test('the interface language counts where no database language is set', async ({
        page,
        request,
    }) => {
        await clearLocale(request, 'keyDbLocale')
        await setLocale(request, 'keyUiLocale', 'fr')
        await gotoApp(page, '/reports/partner')

        await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
        await expect(
            page.getByRole('menuitem', { name: 'Partner Report' })
        ).toHaveCount(0)
    })
})
