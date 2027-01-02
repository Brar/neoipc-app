import i18n from '@dhis2/d2-i18n'
import React, { FC, useEffect, useMemo } from 'react'
import { useAppContext } from '../../AppContext'
import { renderPartnerReport } from '../../api/reports'
import PartnerReportForm, {
    PartnerReportFormValues,
} from '../../forms/PartnerReportForm'
import {
    putValues,
    recall,
    ReportStepContext,
    useRememberedPane,
} from '../../render/reportMemory'
import ReportResultPanel from '../../render/ReportResultPanel'
import { useReportRender } from '../../render/useReportRender'

const CATEGORY = 'reports/partner'

const PartnerReportPage: FC = () => {
    const render = useReportRender<PartnerReportFormValues>(
        renderPartnerReport,
        CATEGORY
    )
    useRememberedPane(CATEGORY)
    const { reloadReferenceDataSets } = useAppContext()
    // Refresh the benchmark listing on entry so datasets uploaded out of band
    // (the play seed, another admin's session) appear without a full reload —
    // AppContext otherwise fetches the list once at startup.
    useEffect(() => {
        void reloadReferenceDataSets().catch(() => {})
    }, [reloadReferenceDataSets])
    const stepContext = useMemo(
        () => ({ categoryId: CATEGORY, reportNumber: render.reportNumber }),
        [render.reportNumber]
    )
    return (
        <ReportStepContext.Provider value={stepContext}>
            <h1>{i18n.t('Partner Report')}</h1>
            <PartnerReportForm
                onSubmit={render.submit}
                submitting={render.loading}
                initialValues={
                    recall(CATEGORY)?.values as
                        | PartnerReportFormValues
                        | undefined
                }
                onValuesChange={(values) => putValues(CATEGORY, values)}
            />
            <ReportResultPanel
                loading={render.loading}
                elapsedSeconds={render.elapsedSeconds}
                fragmentHtml={render.result?.fragmentHtml ?? null}
                error={render.error}
                downloaded={render.downloaded}
            />
        </ReportStepContext.Provider>
    )
}

export default PartnerReportPage
