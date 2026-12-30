import { useDataEngine } from '@dhis2/app-runtime'
import { useEffect, useState } from 'react'
import { ORG_UNIT_NAME_FIELDS, loadOrgUnitRows } from './orgUnits'

/**
 * `code → displayName` map for org-units in the group `groupCode` that
 * lie **within the current user's hierarchy**, matching the picker and
 * neoipcr. The read is `loadOrgUnitRows`: one `path:like:<UID>`-filtered
 * read per capture unit of the account, joined by UID — never an
 * instance-wide read, and never `withinUserHierarchy` (see that function
 * for why).
 *
 * Deliberately scoped: we do NOT resolve names for org-units the user
 * has no stake in. A reference dataset can reference countries/hospitals
 * outside the user's scope, but surfacing their *names* would expose
 * which org-units participate to unconnected users — an organizational-
 * confidentiality concern. DHIS2 metadata read (sharing) is **not** a
 * sufficient boundary here (org-unit metadata is often broadly
 * readable), so we scope by hierarchy, not by read access. Out-of-scope
 * units fall back to their bare `code` (already present in the public
 * reference-data listing). Returns `{}` while loading or on error,
 * including when one of the several subtree reads fails — a partial map
 * would resolve some codes and silently fall back for others, which no
 * caller can tell apart from an incomplete scope. Codeless units are
 * skipped.
 */
export const useOrgUnitNames = (groupCode: string): Record<string, string> => {
    const engine = useDataEngine()
    const [names, setNames] = useState<Record<string, string>>({})

    useEffect(() => {
        let cancelled = false

        loadOrgUnitRows(engine, groupCode, ORG_UNIT_NAME_FIELDS)
            .then((load) => {
                if (cancelled) return
                const map: Record<string, string> = {}
                for (const row of load.rows) {
                    if (row.code) map[row.code] = row.displayName
                }
                setNames(map)
            })
            .catch(() => {
                if (!cancelled) setNames({})
            })

        return () => {
            cancelled = true
        }
    }, [engine, groupCode])

    return names
}
