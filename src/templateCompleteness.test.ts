import { execFileSync } from 'child_process'
import { readdirSync, readFileSync, lstatSync } from 'fs'
import { join, relative } from 'path'
import ts from 'typescript'

// The App Platform build writes `i18n/en.pot` from the translation calls of
// `src/` with `i18next-scanner`, whose extraction is a plain regular
// expression over the file text: it neither skips a comment nor checks what
// the call passes as options, so a call carrying an option named `count` is
// taken for plural handling and never reaches the template. A test comment
// therefore never writes the function name, an open parenthesis and a
// quotation mark next to each other — that sequence would be extracted, and
// every following build would rewrite the template.
//
// This test re-reads the sources with the TypeScript parser and asks the
// template for every text it finds, so a dropped string fails the suite
// instead of reaching translators as an absent message. Two kinds of text
// pass it over. A call reached under any other name than `i18n` or
// `i18next` goes on missing, for those are the two names its parser
// watches. So does a text the call does not pass as a single string — one
// joined from pieces or chosen by a condition —: this test asks the
// template only for what it can match to one literal.
const REPO_ROOT = join(__dirname, '..')
const POT_PATH = join(REPO_ROOT, 'i18n', 'en.pot')
const SOURCE_EXTENSIONS = ['.js', '.jsx', '.ts', '.tsx']

const sourceFiles = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
        const path = join(dir, name)
        if (lstatSync(path).isDirectory()) return sourceFiles(path)
        return SOURCE_EXTENSIONS.some((ext) => name.endsWith(ext))
            ? [path]
            : []
    })

// The texts a source calls the translation function with — under the two
// names the scanner's parser watches — each with the file and line it
// stands on. A template that holds a different text where the source stands
// here means the scanner dropped the call or rewrote it.
const translateCalls = (file: string): { line: number; text: string }[] => {
    const source = ts.createSourceFile(
        file,
        readFileSync(file, 'utf8'),
        ts.ScriptTarget.Latest,
        true
    )
    const calls: { line: number; text: string }[] = []
    const lineOf = (position: number): number =>
        source.getLineAndCharacterOfPosition(position).line + 1
    const visit = (node: ts.Node): void => {
        if (
            ts.isCallExpression(node) &&
            ts.isPropertyAccessExpression(node.expression) &&
            ['i18n', 'i18next'].includes(
                node.expression.expression.getText()
            ) &&
            node.expression.name.text === 't' &&
            node.arguments.length > 0 &&
            (ts.isStringLiteral(node.arguments[0]) ||
                ts.isNoSubstitutionTemplateLiteral(node.arguments[0]))
        ) {
            calls.push({
                line: lineOf(node.getStart()),
                text: node.arguments[0].text,
            })
        }
        ts.forEachChild(node, visit)
    }
    visit(source)
    return calls
}

// The template's msgids, read with gettext-parser — the same library the
// build's own template sort (`scripts/sort-pot.mjs`) parses the file with,
// and the authority on what the template holds. gettext-parser v10 is
// ES-module-only and Jest here runs CommonJS, where requiring it fails;
// the parse therefore runs in a plain `node` child process, which resolves
// the library from this repository's own `node_modules`. Every context's
// messages count; the header entry under the empty msgid does not.
const templateTexts = (): Set<string> => {
    const entry = join(REPO_ROOT, 'node_modules', 'gettext-parser', 'index.js')
    const script = `
        import { readFileSync } from 'node:fs'
        import { pathToFileURL } from 'node:url'
        const gettextParser = await import(pathToFileURL(process.env.NEOIPC_GETTEXT_PARSER).href)
        const parsed = gettextParser.default.po.parse(readFileSync(process.argv[1]))
        const msgids = []
        for (const entries of Object.values(parsed.translations)) {
            for (const msgid of Object.keys(entries)) {
                if (msgid !== '') msgids.push(msgid)
            }
        }
        process.stdout.write(JSON.stringify(msgids))
    `
    const out = execFileSync(
        process.execPath,
        ['--input-type=module', '-e', script, POT_PATH],
        {
            env: { ...process.env, NEOIPC_GETTEXT_PARSER: entry },
            encoding: 'utf8',
            maxBuffer: 16 * 1024 * 1024,
        }
    )
    return new Set(JSON.parse(out) as string[])
}

// Lines that begin with `//` or `/*` between JSX elements are not comments:
// the parser reads them as JSX text, React renders them, and a screen reader
// reads them out. A real comment between elements sits in braces
// (`{/* … */}`), which the parser reports as an expression, never as text.
// This test asks every `.tsx` source for text between elements that opens a
// line like a comment — a mistake no build step and no type check notices.
const commentLikeJsxText = (file: string): { line: number }[] => {
    const text = readFileSync(file, 'utf8')
    const source = ts.createSourceFile(
        file,
        text,
        ts.ScriptTarget.Latest,
        true
    )
    const lines = text.split('\n')
    const found: { line: number }[] = []
    const lineOf = (position: number): number =>
        source.getLineAndCharacterOfPosition(position).line
    const visit = (node: ts.Node): void => {
        if (ts.isJsxText(node) && node.getText(source).trim() !== '') {
            for (
                let line = lineOf(node.getStart(source));
                line <= lineOf(node.end - 1);
                line++
            ) {
                const trimmed = lines[line].trim()
                if (trimmed.startsWith('//') || trimmed.startsWith('/*')) {
                    found.push({ line: line + 1 })
                }
            }
        }
        ts.forEachChild(node, visit)
    }
    visit(source)
    return found
}

describe('the translation template', () => {
    it('holds every text the sources ask i18n.t to translate', () => {
        const inTemplate = templateTexts()
        const missing = sourceFiles(__dirname)
            .flatMap((file) =>
                translateCalls(file).map((call) => ({
                    file: relative(REPO_ROOT, file),
                    ...call,
                }))
            )
            .filter((call) => !inTemplate.has(call.text))
        if (missing.length > 0) {
            throw new Error(
                `${missing.length} text(s) asked for with i18n.t are missing from i18n/en.pot:\n` +
                    missing
                        .map(({ file, line, text }) => `${file}:${line}: ${text}`)
                        .join('\n')
            )
        }
    })
})

describe('the JSX sources', () => {
    it('hold no comment-looking text between elements', () => {
        const offenders = sourceFiles(__dirname)
            .filter((file) => file.endsWith('.tsx'))
            .flatMap((file) =>
                commentLikeJsxText(file).map(({ line }) => ({
                    file: relative(REPO_ROOT, file),
                    line,
                }))
            )
        if (offenders.length > 0) {
            throw new Error(
                `${offenders.length} line(s) between JSX elements open with // or /* and are rendered as text:\n` +
                    offenders
                        .map(({ file, line }) => `${file}:${line}`)
                        .join('\n')
            )
        }
    })
})
