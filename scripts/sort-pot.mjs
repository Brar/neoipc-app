#!/usr/bin/env node
/*
 * Deterministic order for the `i18n/en.pot` gettext template.
 *
 * i18next-scanner writes the template in source-scan order, which moves
 * entries around whenever a file is added or renamed, or the scanner's
 * traversal changes; the committed template then shows large moved blocks,
 * Weblate replays them as new strings, and no one can tell an added message
 * from a relocated one. This script rewrites the template with its entries
 * in one canonical order — by `msgid`, ties broken by `msgctxt`, in code-point
 * order — so a later rewrite only moves entries when the strings themselves
 * changed, and the validate job's template check can then say whether the
 * committed file is what the build writes.
 *
 * The file is parsed and written by gettext-parser (never by text surgery),
 * so continuation lines, `msgctxt`, plurals, and reference comments come
 * through intact. Entries stay grouped under their `msgctxt` — the format
 * nests them — and each group stands in the position its first `msgid`
 * takes in the sorted order; the header block is gettext-parser's, stays
 * first, and loses the two date fields the extractor stamps whenever it
 * rewrites the file (see below). The rewrite is idempotent: sorting an
 * already-sorted file changes nothing.
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// gettext-parser is ES-module-only; the require below works only because
// the Node this repository pins resolves a CommonJS require of an ES module.
// It is anchored to this script's own directory so the library resolves from
// the repository's node_modules.
const require = createRequire(import.meta.url)
const gettextParser = require('gettext-parser')

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const potPath = join(repoRoot, 'i18n', 'en.pot')

// Code-point order, not JavaScript's `<` which compares UTF-16 code units:
// two strings differ only under one order when an astral code point — one
// beyond the Basic Multilingual Plane — meets a code unit in the
// U+E000..U+FFFF range. Splitting into code points (`Array.from`) and
// comparing their numeric values gives true code-point order for every
// string; inside the Plane the two orders already agree, so this only
// removes the astral exception.
const codePointOrder = (a, b) => {
    const ca = Array.from(a)
    const cb = Array.from(b)
    for (let i = 0; i < Math.max(ca.length, cb.length); i += 1) {
        const da = ca[i]?.codePointAt(0)
        const db = cb[i]?.codePointAt(0)
        if (da === undefined && db === undefined) return 0
        if (da === undefined) return -1
        if (db === undefined) return 1
        if (da !== db) return da < db ? -1 : 1
    }
    return 0
}

const parsed = gettextParser.po.parse(readFileSync(potPath))

// Whenever the extractor rewrites the template, it stamps the moment of
// the run into the header; a committed template cannot carry a time, so the
// two date fields go and the file becomes a pure function of the
// translatable strings — which is what lets the validate job compare it
// after a build. `msgmerge` copies `POT-Creation-Date` from a template that
// carries it; with the fields gone it adds nothing to a merge, and the
// `PO-Revision-Date` the catalogues carry is theirs, which msgmerge never
// takes from the template.
delete parsed.headers['POT-Creation-Date']
delete parsed.headers['PO-Revision-Date']

// Every message with its context, flattened; the empty-msgid entry is the
// header itself, which gettext-parser keeps apart from the messages.
const messages = []
for (const [context, entries] of Object.entries(parsed.translations)) {
    for (const [msgid, entry] of Object.entries(entries)) {
        if (msgid === '') continue
        messages.push({ context, msgid, entry })
    }
}
messages.sort(
    (a, b) => codePointOrder(a.msgid, b.msgid) || codePointOrder(a.context, b.context)
)

// Re-nest in that order: each context first takes the position of the
// earliest message that carries it, and its messages stand in msgid order —
// with one exception the Objects themselves impose: an integer-like msgid
// ("42") is enumerated before the text keys of its group, whatever order it
// was written in. The result stays total and idempotent either way.
//
// Both maps are prototype-less. A `{}` would read a context named
// `constructor` or `__proto__` as already present through the prototype
// chain, skip its group, and write the group's messages onto `Object`
// instead of into the output — those entries then leave the file.
// gettext-parser parses such a context as a real one and writes it back
// intact, so one such string in the template is enough to lose
// messages; a null-prototype map has no chain to read through, and
// every context is a real key.
const translations = Object.create(null)
for (const { context, msgid, entry } of messages) {
    if (!(context in translations)) translations[context] = Object.create(null)
    translations[context][msgid] = entry
}

// Every message must stand in the re-nested result once. A lost message
// would otherwise leave a silent, passing rewrite that drops strings from
// the template, so a shortfall here stops the build with what went missing.
const written = Object.values(translations).reduce(
    (sum, entries) => sum + Object.keys(entries).length,
    0
)
if (written !== messages.length) {
    const missing = messages
        .filter(
            ({ context, msgid }) =>
                !Object.prototype.hasOwnProperty.call(
                    translations[context],
                    msgid
                )
        )
        .map(({ context, msgid }) => `${JSON.stringify(context)}${msgid}`)
        .join(', ')
    throw new Error(
        `sort dropped ${messages.length - written} of ${messages.length} messages (${missing})`
    )
}

// Replace the messages in place — the header and charset carry over
// untouched — and compare the canonical bytes against the file's current
// ones: a rewrite is skipped only when they already agree, so the file is
// rewritten once at the first sort after every extraction and not again
// afterwards.
const current = readFileSync(potPath)
parsed.translations = translations
const sorted = gettextParser.po.compile(parsed, { sort: false })
if (current.equals(sorted)) {
    process.exit(0)
}
writeFileSync(potPath, sorted)
