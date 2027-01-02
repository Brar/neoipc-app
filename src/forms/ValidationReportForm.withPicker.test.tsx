import i18n from '@dhis2/d2-i18n'
import { useDataEngine } from '@dhis2/app-runtime'
import React, { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { useAuthorities } from '../authority/useAuthorities'
import { subtreeEngine } from '../test-utils/subtreeEngine'
import { Dhis2PublicBaseUrlState, useDhis2PublicBaseUrl } from './useDhis2PublicBaseUrl'
import { useReportConfig } from './useReportConfig'
import { useValidationRules } from './useValidationRules'
import ValidationReportForm, { ValidationReportFormValues } from './ValidationReportForm'

// The form's whole path is under test here: the real picker inside the real
// form, driven the way a user drives it — the "Include test data" checkbox
// and the department option. The hooks behind the form are mocked, and the
// data runtime is the shared fake subtree engine; no request leaves.
jest.mock('./useReportConfig', () => ({ useReportConfig: jest.fn() }))
jest.mock('./useValidationRules', () => ({ useValidationRules: jest.fn() }))
jest.mock('./useDhis2PublicBaseUrl', () => ({ useDhis2PublicBaseUrl: jest.fn() }))
jest.mock('../authority/useAuthorities', () => ({ useAuthorities: jest.fn() }))
jest.mock('@dhis2/app-runtime', () => ({
    useDataEngine: jest.fn(),
}))

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const mockedUseReportConfig = useReportConfig as jest.MockedFunction<typeof useReportConfig>
const mockedUseValidationRules = useValidationRules as jest.MockedFunction<
    typeof useValidationRules
>
const mockedUseAuthorities = useAuthorities as jest.MockedFunction<typeof useAuthorities>
const mockedUseDhis2PublicBaseUrl = useDhis2PublicBaseUrl as jest.MockedFunction<
    typeof useDhis2PublicBaseUrl
>
const mockedUseDataEngine = useDataEngine as jest.MockedFunction<typeof useDataEngine>

const CATALOGUE = [
    { id: 1, summary: 'The patient record has a registration.' },
    { id: 2, summary: 'The admission date is not in the future.' },
]

describe('ValidationReportForm with the real department picker', () => {
    const initialLanguage = i18n.language
    let host: HTMLDivElement
    let root: Root
    let onSubmit: jest.Mock<void, [ValidationReportFormValues]>

    beforeEach(() => {
        onSubmit = jest.fn()
        host = document.createElement('div')
        document.body.appendChild(host)
        root = createRoot(host)
    })

    afterEach(() => {
        act(() => root.unmount())
        host.remove()
        i18n.language = initialLanguage
        jest.clearAllMocks()
    })

    const find = <E extends Element>(selector: string): E => {
        const found = host.querySelector<E>(selector)
        if (!found) throw new Error(`nothing matches ${selector} on the page`)
        return found
    }

    // The dropdown opens into a Layer portal on document.body, outside the
    // mounted host.
    const findInBody = <E extends Element>(selector: string): E => {
        const found = document.body.querySelector<E>(selector)
        if (!found) throw new Error(`nothing matches ${selector} on the page`)
        return found
    }

    const click = (element: HTMLElement): void => {
        act(() => element.click())
    }

    const settle = async (): Promise<void> => {
        await act(async () => {})
    }

    const renderForm = (): void => {
        mockedUseAuthorities.mockReturnValue({ has: () => true, isAdmin: true })
        mockedUseDhis2PublicBaseUrl.mockReturnValue({
            address: null,
            error: null,
        })
        mockedUseReportConfig.mockReturnValue({
            presets: null,
            locales: ['en'],
            presetsError: null,
            localesError: null,
        })
        mockedUseValidationRules.mockReturnValue({
            rules: CATALOGUE,
            error: null,
        })
        act(() => root.render(<ValidationReportForm onSubmit={onSubmit} />))
    }

    // One capture unit over two departments; the attribute marks the test
    // one, which the picker may offer only while test data are included.
    const installEngine = (): ReturnType<typeof subtreeEngine> => {
        const fake = subtreeEngine({
            units: [{ id: 'u1', path: '/root/h1/u1' }],
            rowsByUnit: {
                u1: [
                    {
                        id: 'd1',
                        code: 'DEPT_A',
                        displayName: 'Internal Medicine',
                    },
                    {
                        id: 't1',
                        code: 'DEPT_T',
                        displayName: 'Test Laboratory Ward',
                    },
                ],
            },
            attributeId: 'attr1',
            markedByUnit: { u1: ['t1'] },
        })
        mockedUseDataEngine.mockReturnValue({
            query: fake.query,
        } as unknown as ReturnType<typeof useDataEngine>)
        return fake
    }

    const openMoreOptions = (): void => {
        const toggle = find<HTMLButtonElement>('button[aria-expanded]')
        click(toggle)
    }

    const testDataSource = (): HTMLInputElement =>
        find('input[name="includeTestData"]')

    // The select keeps its own default data-tests; the picker's name reaches
    // only the Field wrapper around it. The option carries its value in
    // `data-value`, in the Layer portal on document.body.
    const selectMarkedDepartment = async (): Promise<void> => {
        click(find('[data-test="dhis2-uicore-select-input"]'))
        const option = findInBody('[data-value="DEPT_T"]')
        const box = option.querySelector('input')
        if (!box) throw new Error('the department option holds no checkbox')
        click(box)
        await settle()
    }

    const assertPicked = (): void => {
        expect(
            find('[data-test="dhis2-uicore-multiselect"]').textContent
        ).toContain('Test Laboratory Ward')
    }

    const submit = (): void => {
        act(() => host.querySelector('form')?.requestSubmit())
    }

    // The user picks the marked department while test data are included,
    // then switches them out again; no state of the departments read lets
    // the marked department into the filter the form submits. The switch
    // itself starts no read — should a regression start one again, the held
    // and failed arms here catch it — and what must never arrive at
    // onSubmit is the marked department's code.
    const pickThenExcludeAndSubmit = async ({
        arm,
        settleAfterExcluding,
    }: {
        arm: (controls: ReturnType<typeof subtreeEngine>['controls']) => void
        settleAfterExcluding: boolean
    }): Promise<void> => {
        const fake = installEngine()
        renderForm()
        await settle()

        openMoreOptions()
        click(testDataSource())
        await settle()

        await selectMarkedDepartment()
        assertPicked()

        arm(fake.controls)
        click(testDataSource())
        if (settleAfterExcluding) {
            await settle()
        }

        submit()
        expect(onSubmit).toHaveBeenCalledTimes(1)
        const filter = onSubmit.mock.calls[0][0].departmentFilter
        expect(filter).not.toContain('DEPT_T')
    }

    it('submits no marked department with any further department read held', async () => {
        await pickThenExcludeAndSubmit({
            arm: (controls) => {
                controls.holdRowReadsAfter = 1
            },
            settleAfterExcluding: false,
        })
    })

    it('submits no marked department with further department read refused', async () => {
        await pickThenExcludeAndSubmit({
            arm: (controls) => {
                controls.failRowReadsAfter = 1
            },
            settleAfterExcluding: true,
        })
    })

    it('submits no marked department after the switch alone', async () => {
        await pickThenExcludeAndSubmit({
            arm: () => {},
            settleAfterExcluding: true,
        })
    })

    // The sentence about covering all departments stands, by the changelog
    // and the comment on its condition, only beside a notice that explains
    // why the selection went empty. Picking the marked department, excluding
    // it and including test data again: with the notice gone there must be no
    // sentence left standing alone.
    it('leaves no lone all-departments sentence once its notice is gone', async () => {
        installEngine()
        renderForm()
        await settle()

        openMoreOptions()
        click(testDataSource())
        await settle()

        await selectMarkedDepartment()
        click(testDataSource())
        await settle()
        expect(host.textContent).toContain(
            'No department is selected now, so the report covers all of them.'
        )
        expect(host.textContent).toContain(
            'No longer selected, because test data are not included'
        )

        click(testDataSource())
        await settle()
        expect(host.textContent).not.toContain(
            'No department is selected now, so the report covers all of them.'
        )
    })
})
