import { useDataEngine } from '@dhis2/app-runtime'
import i18n from '@dhis2/d2-i18n'
import { MultiSelectField, MultiSelectOption, NoticeBox } from '@dhis2/ui'
import React, { FC, useEffect, useRef, useState } from 'react'
import {
    DEPARTMENT_GROUP_CODE,
    TEST_UNITS_GROUP_CODE,
} from '../../config/dhis2Constants'
import LiveRegion from '../../components/LiveRegion'
import styles from '../formLayout.module.css'
import {
    ORG_UNIT_ROW_FIELDS,
    OrgUnitRow,
    desiredSelection,
    loadOrgUnitRows,
    pickableCodeSet,
} from './orgUnits'

interface OrganisationUnitMultiSelectProps {
    name: string
    label: string
    helpText?: string
    /**
     * Org-unit group code identifying the role to filter to
     * (`COUNTRY_GROUP_CODE`, `HOSPITAL_GROUP_CODE`, or
     * `DEPARTMENT_GROUP_CODE` from `dhis2Constants`).
     */
    groupCode: string
    /**
     * Optional org-unit group codes to *exclude* from the pickable
     * options — the complement of {@link groupCode}'s include filter. A
     * row belonging to any of these groups is dropped from the list and
     * reconciled out of the current selection; holding `TEST_UNITS` also
     * drops the test departments (the ids the `IsTestunit` attribute
     * marks, read with the load of the departments group — the group
     * this picker is meant for — so the switch applies marks it already
     * holds, see {@link pickableCodeSet}), which neoipcr treats as test
     * units exactly like group members. The report forms pass
     * `TEST_UNITS` on their department picker unless "Include test data"
     * is on, so test departments are offered (and stay selected) only
     * while it is.
     */
    excludeGroupCodes?: string[]
    /**
     * Selected orgUnit codes. The picker emits and consumes `code`
     * strings (the wire format the report endpoints accept), not
     * orgUnit UIDs.
     */
    selectedCodes: string[]
    onChange: (codes: string[]) => void
    /** Show the parent's `displayName` as a prefix in option labels. */
    showParentInLabel?: boolean
    /**
     * Called once the full org-unit list has loaded, with the enriched
     * rows (group membership + ancestors). Lets a parent form derive
     * facts about the selected units — e.g. eligibility-group membership
     * or ancestor country — without issuing a second query.
     */
    onRowsLoaded?: (rows: OrgUnitRow[]) => void
    disabled?: boolean
    required?: boolean
    /** Mark the select invalid (red) with an inline validation message. */
    error?: boolean
    validationText?: string
    /**
     * Collapse the picker to a read-only value when exactly one option is
     * selectable, and select that option implicitly — a control offering one
     * choice is a question with one answer.
     *
     * Opt-in, because it is only correct where the selection is the report's
     * *subject*. On an optional filter an empty selection means "all", so
     * auto-selecting a lone option would silently narrow the report instead of
     * saving a click.
     *
     * The predicate is evaluated against the **currently** pickable set, so it
     * tracks `excludeGroupCodes`: a picker that is collapsed while test units
     * are excluded reappears, already holding its value, as soon as they are
     * included and a second option exists.
     */
    collapseWhenSingle?: boolean
    /**
     * Label for the collapsed single-value state. Supplied separately from
     * {@link label} because the two differ in grammatical number ("Departments"
     * vs "Department") and neither is derivable from the other in every
     * language.
     */
    singleLabel?: string
    /**
     * The form takes an empty selection for **every** unit of the group.
     * The picker then says an emptied selection out loud, but only while a
     * "No longer selected" notice stands beside it — a choice that was
     * empty from the start is what the field's help text asks for, and
     * "now" would speak of a change nobody made. A form sets this only
     * while the empty selection really covers everything: the Validation
     * Report's form does, the Reference Report's only while neither a
     * saved dataset nor a chosen country narrows the report; the Partner
     * Report's form refuses an empty selection and never does.
     */
    emptyMeansAll?: boolean
}

/**
 * Departments a reconciliation just removed from the selection, by the
 * reason they left, named for the status region: `testUnit` where the
 * exclusion of test units is why, `unavailable` for any other reason.
 */
interface DroppedNotice {
    testUnit: string[]
    unavailable: string[]
}

/** The names that stand in a notice, and behind them those that are new in it. */
const joinNames = (standing: string[] = [], added: string[]): string[] => [
    ...standing,
    ...added.filter((name) => !standing.includes(name)),
]

/** Stands for the names while a notice is translated; no translation holds it. */
const NAMES_MARK = '\uE000'

/**
 * Puts the names of departments into a translated notice that holds
 * {@link NAMES_MARK}. They go in behind the translation, since they are
 * metadata text: i18next would escape `&` and `/` in them to HTML entities,
 * and it reads a value that it inserts once more, for placeholders and for
 * nested keys.
 */
const withNames = (notice: string, names: string[]): string =>
    notice.split(NAMES_MARK).join(names.join(', '))

/**
 * Multi-select picker for orgUnits of a specific NeoIPC role
 * (Country / Hospital / Department). The list is filtered to
 *   - orgUnits in the role's org-unit group (the `groupCode` prop)
 *   - orgUnits within one of the current account's own capture units'
 *     subtrees, read through `path:like:<UID>` per capture unit — see
 *     {@link loadOrgUnitRows} for why `withinUserHierarchy` is not used.
 *
 * Role is identified by group membership, not hierarchy level — see
 * `dhis2Constants` for why level is not a stable contract.
 *
 * Values are orgUnit `code` strings — the wire format the reports'
 * `UnitCodes` / `CountryFilter` / `DepartmentFilter` parameters expect
 * (Partner, Reference, and Validation Report). OrgUnits without a `code` are
 * filtered out (un-pickable) and a `NoticeBox` warning is rendered
 * alongside the select so operators know to ask the NeoIPC metadata
 * maintainers to add the missing codes upstream.
 */
const OrganisationUnitMultiSelect: FC<OrganisationUnitMultiSelectProps> = ({
    name,
    label,
    helpText,
    groupCode,
    excludeGroupCodes,
    selectedCodes,
    onChange,
    showParentInLabel = false,
    onRowsLoaded,
    disabled,
    required,
    error: validationError,
    validationText,
    collapseWhenSingle = false,
    singleLabel,
    emptyMeansAll = false,
}) => {
    const engine = useDataEngine()
    const [rows, setRows] = useState<OrgUnitRow[] | null>(null)
    const [error, setError] = useState<Error | null>(null)
    const [captureUnitsRead, setCaptureUnitsRead] = useState(0)
    const [dropped, setDropped] = useState<DroppedNotice | null>(null)

    // Held in a ref so a changing `onRowsLoaded` identity doesn't re-trigger
    // the fetch effect (which keys on engine and groupCode alone).
    const onRowsLoadedRef = useRef(onRowsLoaded)
    onRowsLoadedRef.current = onRowsLoaded

    // Held in a ref so the reconcile effect can call the latest onChange
    // without depending on it — its identity changes every render in the
    // usual `setField('unitCodes')` caller.
    const onChangeRef = useRef(onChange)
    onChangeRef.current = onChange

    useEffect(() => {
        let cancelled = false
        setRows(null)
        setError(null)
        setCaptureUnitsRead(0)
        setDropped(null)

        loadOrgUnitRows(
            engine,
            groupCode,
            ORG_UNIT_ROW_FIELDS,
            groupCode === DEPARTMENT_GROUP_CODE
        )
            .then((load) => {
                if (!cancelled) {
                    setRows(load.rows)
                    setCaptureUnitsRead(load.captureUnitsRead)
                    onRowsLoadedRef.current?.(load.rows)
                }
            })
            .catch((err: unknown) => {
                if (!cancelled) {
                    setError(
                        err instanceof Error ? err : new Error(String(err))
                    )
                }
            })

        return () => {
            cancelled = true
        }
        // Only the departments group's load reads the test-unit marks, and
        // reads them at once rather than on the exclusion's demand: the
        // toggle must apply marks it already holds, so excluding test units
        // starts no read of its own, and a read held or failed on the toggle
        // would leave the form holding a test department the choice beside
        // it excludes. A picker of another group cannot apply the marks, so
        // it asks for none: a failing marks read then costs that picker
        // nothing.
    }, [engine, groupCode])

    // Keep the parent's selection ⊆ the pickable options once the list has
    // loaded. It must not run while loading (`rows === null`): the option
    // set is empty then, and clearing a valid-but-not-yet-loaded selection
    // would drop it. After load it drops codes that are genuinely
    // unavailable — a decommissioned unit, or a `TEST_UNITS` department
    // once "Include test data" is switched off (it leaves the option set
    // via `excludeGroupCodes`).
    const excludeKey = (excludeGroupCodes ?? []).join(',')
    const excludesTestUnits = (excludeGroupCodes ?? []).includes(
        TEST_UNITS_GROUP_CODE
    )
    // What the exclusion set decides beyond the test-data switch; the
    // unavailable half of the notice stands on exactly this, because the
    // switch alone cannot make a department it named pickable again.
    const nonTestExclusionKey = (excludeGroupCodes ?? [])
        .filter((code) => code !== TEST_UNITS_GROUP_CODE)
        .join(',')
    // Each half of the notice of dropped codes stands on its own reason and
    // ends with it: switching the test-data exclusion ends the half naming
    // test departments, changing what else is excluded ends the half naming
    // unavailable departments, and a new read ends the whole notice — what
    // counts as unavailable only shows once the new rows have landed, and
    // the comparison effect below restates the notice from them. The reset
    // runs during render, keeping the previous values in state so an
    // interrupted render cannot strand a half-reset: the exclusion gate
    // already hides an ended half at the commit, while the all-departments
    // sentence beside the notice is gated on this state, and react-dom
    // flushes passive effects synchronously only after discrete input — a
    // commit from a router transition or the promise-scheduled read would
    // otherwise paint a frame with the sentence alone.
    const [noticeStep, setNoticeStep] = useState({
        nonTestExclusionKey,
        excludesTestUnits,
        loading: rows === null,
    })
    if (noticeStep.loading !== (rows === null)) {
        setNoticeStep({
            nonTestExclusionKey,
            excludesTestUnits,
            loading: rows === null,
        })
        setDropped(null)
    } else if (
        noticeStep.nonTestExclusionKey !== nonTestExclusionKey ||
        noticeStep.excludesTestUnits !== excludesTestUnits
    ) {
        setNoticeStep({
            nonTestExclusionKey,
            excludesTestUnits,
            loading: rows === null,
        })
        const keepTestUnit =
            noticeStep.excludesTestUnits === excludesTestUnits
        const keepUnavailable =
            noticeStep.nonTestExclusionKey === nonTestExclusionKey
        setDropped((previous) => {
            if (previous === null) {
                return null
            }
            const testUnit = keepTestUnit ? previous.testUnit : []
            const unavailable = keepUnavailable ? previous.unavailable : []
            return testUnit.length === 0 && unavailable.length === 0
                ? null
                : { testUnit, unavailable }
        })
    }
    useEffect(() => {
        if (rows === null) return
        const desired = desiredSelection(
            rows,
            excludeGroupCodes ?? [],
            selectedCodes,
            collapseWhenSingle
        )
        // Compare contents, not just length: replacing a now-unavailable code
        // with the single available one keeps the length at 1.
        const changed =
            desired.length !== selectedCodes.length ||
            desired.some((code, i) => code !== selectedCodes[i])
        if (changed) {
            // A code the reconciliation removed left the selection under
            // the user's eyes; name it in the status region, and name the
            // reason — the test-unit exclusion or plain unavailability.
            const droppedCodes = selectedCodes.filter(
                (code) => !desired.includes(code)
            )
            if (droppedCodes.length > 0) {
                const excludeTestUnits = (excludeGroupCodes ?? []).includes(
                    TEST_UNITS_GROUP_CODE
                )
                const testUnit: string[] = []
                const unavailable: string[] = []
                for (const code of droppedCodes) {
                    const row = (rows ?? []).find((r) => r.code === code)
                    const isTestUnit =
                        excludeTestUnits &&
                        (row?.testUnitMarked === true ||
                            (row?.organisationUnitGroups ?? []).some(
                                (group) =>
                                    group.code === TEST_UNITS_GROUP_CODE
                            ))
                    ;(isTestUnit ? testUnit : unavailable).push(
                        row?.displayName ?? code
                    )
                }
                // They join the names that stand there already. What ends a
                // name is the end of its reason, which the reset above sees.
                setDropped((previous) => ({
                    testUnit: joinNames(previous?.testUnit, testUnit),
                    unavailable: joinNames(previous?.unavailable, unavailable),
                }))
            }
            onChangeRef.current(desired)
        }
        // excludeGroupCodes is captured via excludeKey to avoid array-identity churn.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [rows, excludeKey, selectedCodes, collapseWhenSingle])

    const loading = rows === null
    const loadedRows = rows ?? []
    const rowsWithoutCode = loadedRows.filter((row) => !row.code)
    const pickableCodes = pickableCodeSet(loadedRows, excludeGroupCodes ?? [])
    const options = loadedRows
        .filter(
            (row): row is OrgUnitRow & { code: string } =>
                !!row.code && pickableCodes.has(row.code)
        )
        .map((row) => ({
            value: row.code,
            label:
                showParentInLabel && row.parent?.displayName
                    ? `${row.parent.displayName} — ${row.displayName}`
                    : row.displayName,
        }))
        // The app's language decides the collation: without it, the
        // browser's own language orders the departments.
        .sort((a, b) => a.label.localeCompare(b.label, i18n.language))

    // Decided only once the rows are in: while loading, `pickableCodes` is empty
    // and the picker would flash before collapsing.
    const onlyOption =
        collapseWhenSingle && !loading && options.length === 1 ? options[0] : null

    // One structure through every state: the two live regions stand first,
    // and loading, failure, the single collapse, and the picker are the
    // content that changes beside or inside them. A conditional return per
    // state would replace the regions with each state and lose the
    // announcement (WCAG 2.1 Success Criterion 4.1.3).
    return (
        <>
            <LiveRegion role="status">
                {rowsWithoutCode.length > 0 && (
                    <NoticeBox
                        warning
                        title={i18n.t(
                            '{{number}} organisation unit(s) missing a code and not selectable',
                            // Not `count`: the build's scanner treats an
                            // option named `count` as plural handling and
                            // drops the call, so the string never reaches
                            // the template.
                            { number: rowsWithoutCode.length }
                        )}
                    >
                        {i18n.t(
                            'These org units cannot be picked because they have no `code` set in DHIS2 metadata. Ask the NeoIPC metadata maintainers to add a code so they can be included in reports.'
                        )}
                    </NoticeBox>
                )}
                {loading || error !== null ? null : (
                    <>
                        {rows.length === 0 && captureUnitsRead === 0 && (
                            <NoticeBox>
                                {i18n.t(
                                    'Your account has no organisation unit assigned, so there is nothing to choose from. Please ask the NeoIPC Surveillance support team to assign one.'
                                )}
                            </NoticeBox>
                        )}
                        {dropped !== null &&
                            dropped.testUnit.length > 0 &&
                            // The notice states a reason that only holds
                            // while the exclusion is on; switching test
                            // data back in ends it without a new drop.
                            excludesTestUnits && (
                            <NoticeBox>
                                {withNames(
                                    i18n.t(
                                        'No longer selected, because test data are not included: {{departments}}',
                                        // `nsSeparator: false` serves the
                                        // build's string extractor, which else
                                        // reads the text up to the colon as a
                                        // namespace and drops the string; the
                                        // runtime instance has separators off.
                                        {
                                            departments: NAMES_MARK,
                                            // @ts-expect-error the option's
                                            // type declares a string; the
                                            // extractor needs the literal
                                            // false.
                                            nsSeparator: false,
                                        }
                                    ),
                                    dropped.testUnit
                                )}
                            </NoticeBox>
                        )}
                        {dropped !== null &&
                            dropped.unavailable.length > 0 && (
                                <NoticeBox>
                                    {withNames(
                                        i18n.t(
                                            'No longer selected, because no longer available: {{departments}}',
                                            {
                                                departments: NAMES_MARK,
                                                // @ts-expect-error the option's
                                                // type declares a string; the
                                                // extractor needs false as it
                                                // is written.
                                                nsSeparator: false,
                                            }
                                        ),
                                        dropped.unavailable
                                    )}
                                </NoticeBox>
                            )}
                        {/* Only while at least one department can be
                            picked: where none can, the empty selection is
                            not the user's free choice, and the sentence
                            beside it already says why nothing can be
                            picked. */}
                        {dropped !== null &&
                            emptyMeansAll &&
                            selectedCodes.length === 0 &&
                            pickableCodes.size > 0 && (
                                <NoticeBox>
                                    {i18n.t(
                                        'No department is selected now, so the report covers all of them.'
                                    )}
                                </NoticeBox>
                            )}
                    </>
                )}
            </LiveRegion>
            <LiveRegion role="alert">
                {error !== null && (
                    // The message follows the translated lead-in rather than
                    // filling a placeholder, which i18next would read again
                    // for placeholders and nesting.
                    <NoticeBox error title={label}>
                        {`${i18n.t('Failed to load organisation units —')} ${error.message}`}
                    </NoticeBox>
                )}
            </LiveRegion>
            {error === null &&
                (onlyOption ? (
                    <>
                        {/* A description list, not a labelled paragraph: this
                            is a term and its value, and the pairing is then
                            native rather than asserted. `aria-labelledby` is a
                            prohibited attribute on a paragraph, so the earlier
                            markup left the label and the value as two
                            unrelated text nodes to a screen reader — and axe
                            reports that as `incomplete` rather than a violation
                            whenever the element has text, so the gate could not
                            have caught it either. */}
                        <dl className={styles.staticField}>
                            <dt className={styles.staticFieldLabel}>
                                {singleLabel ?? label}
                            </dt>
                            <dd
                                className={styles.staticFieldValue}
                                data-test={`${name}-single`}
                            >
                                {onlyOption.label}
                            </dd>
                        </dl>
                    </>
                ) : (
                    <MultiSelectField
                        dataTest={name}
                        label={label}
                        helpText={helpText}
                        loading={loading}
                        disabled={disabled}
                        required={required}
                        error={validationError}
                        validationText={
                            validationError ? validationText : undefined
                        }
                        filterable
                        clearable
                        clearText={i18n.t('Clear')}
                        filterPlaceholder={i18n.t('Search')}
                        noMatchText={i18n.t('No match')}
                        selected={selectedCodes.filter((code) =>
                            pickableCodes.has(code)
                        )}
                        onChange={({ selected }) => {
                            onChange(selected)
                        }}
                    >
                        {options.map((option) => (
                            <MultiSelectOption
                                key={option.value}
                                value={option.value}
                                label={option.label}
                            />
                        ))}
                    </MultiSelectField>
                ))}
        </>
    )
}

export default OrganisationUnitMultiSelect
