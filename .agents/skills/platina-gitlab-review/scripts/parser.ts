import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

// ---- Types ----

interface Hunk {
  oldStart: number
  oldCount: number
  newStart: number
  newCount: number
  header: string
  lines: {
    prefix: '+' | '-' | ' '
    content: string
    oldLine: number | null
    newLine: number | null
  }[]
}

interface ChangedLine {
  file: string
  prefix: '+' | '-'
  content: string
  oldLine: number | null
  newLine: number | null
}

interface FileDiff {
  oldPath: string
  newPath: string
  hunks: Hunk[]
  changedLines: ChangedLine[]
}

interface DiffResult {
  files: FileDiff[]
}

// ---- Core parser ----

function normalizePath(p: string): string {
  return p.replace(/^(a|b)\//, '')
}

function parseDiff(raw: string): DiffResult {
  const lines = raw.split('\n')
  const files: FileDiff[] = []
  let currentFile: FileDiff | null = null
  let currentHunk: Hunk | null = null

  let oldCursor: number // current old-file line number
  let newCursor: number // current new-file line number

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]

    // --- file paths (always come in pairs)
    if (line.startsWith('--- ')) {
      const oldPath =
        line.slice(4) === '/dev/null'
          ? '/dev/null'
          : normalizePath(line.slice(4))
      // peek next line for +++
      const next = lines[i + 1]
      if (next?.startsWith('+++ ')) {
        const newPath =
          next.slice(4) === '/dev/null'
            ? '/dev/null'
            : normalizePath(next.slice(4))
        currentFile = { oldPath, newPath, hunks: [], changedLines: [] }
        files.push(currentFile)
      }
      // skip both --- and +++
      continue
    }
    if (line.startsWith('+++ ')) continue

    // skip git/index/binary noise
    if (
      line.startsWith('diff ') ||
      line.startsWith('index ') ||
      line.startsWith('Binary ')
    )
      continue

    // @@ hunk header
    const hunkRe = /^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@/
    const hm = line.match(hunkRe)
    if (hm && currentFile) {
      currentHunk = {
        oldStart: Number(hm[1]),
        oldCount: hm[2] ? Number(hm[2]) : 1,
        newStart: Number(hm[3]),
        newCount: hm[4] ? Number(hm[4]) : 1,
        header: line,
        lines: [],
      }
      currentFile.hunks.push(currentHunk)
      oldCursor = currentHunk.oldStart
      newCursor = currentHunk.newStart
      continue
    }

    // diff body line
    if (!currentHunk || !currentFile) continue

    // skip lines that don't start with +, -, or space
    if (line === '' || (line[0] !== '+' && line[0] !== '-' && line[0] !== ' '))
      continue

    // skip \\ No newline at end of file
    if (line.startsWith('\\')) continue

    const prefix = line[0] as '+' | '-' | ' '
    let oldLine: number | null = null
    let newLine: number | null = null

    if (prefix === '+') {
      newLine = newCursor
      newCursor += 1
    } else if (prefix === '-') {
      oldLine = oldCursor
      oldCursor += 1
    } else {
      // context
      oldLine = oldCursor
      newLine = newCursor
      oldCursor += 1
      newCursor += 1
    }

    const entry = { prefix, content: line.slice(1), oldLine, newLine }
    currentHunk.lines.push(entry)

    if (prefix !== ' ') {
      currentFile.changedLines.push({
        file:
          currentFile.newPath !== '/dev/null'
            ? currentFile.newPath
            : currentFile.oldPath,
        prefix,
        content: line.slice(1),
        oldLine,
        newLine,
      })
    }
  }

  return { files }
}

// ---- Report ----

function report(result: DiffResult): string {
  const parts: string[] = []
  let totalChanged = 0

  for (const file of result.files) {
    parts.push(
      `📄 ${file.newPath}${file.oldPath !== file.newPath ? ` (was: ${file.oldPath})` : ''}`
    )

    for (const cl of file.changedLines) {
      totalChanged++
      const label = cl.prefix === '+' ? 'added' : 'removed'
      const lineInfo =
        cl.prefix === '+' ? `new_line=${cl.newLine}` : `old_line=${cl.oldLine}`
      const snippet = cl.content.trim().slice(0, 120)
      parts.push(`  ${label.padEnd(8)} ${lineInfo.padEnd(16)} │ ${snippet}`)
    }
    parts.push(`  (${file.changedLines.length} changed line(s))`)
    parts.push('')
  }

  parts.unshift(
    `Total: ${result.files.length} file(s), ${totalChanged} changed line(s)`
  )
  parts.push('')
  return parts.join('\n')
}

// ---- Comment payloads ----

interface DiffRefs {
  base_sha: string
  head_sha: string
  start_sha: string
}

function toPayloads(
  result: DiffResult,
  refs: DiffRefs,
  bodyFn: (cl: ChangedLine) => string
): { body: string; position: Record<string, unknown> }[] {
  const payloads: { body: string; position: Record<string, unknown> }[] = []

  for (const file of result.files) {
    for (const cl of file.changedLines) {
      const position: Record<string, unknown> = {
        base_sha: refs.base_sha,
        head_sha: refs.head_sha,
        start_sha: refs.start_sha,
        old_path: file.oldPath,
        new_path: file.newPath,
        position_type: 'text',
      }

      if (cl.prefix === '+') {
        ;(position as any).new_line = cl.newLine
      } else {
        ;(position as any).old_line = cl.oldLine
      }

      payloads.push({ body: bodyFn(cl), position })
    }
  }

  return payloads
}

// ---- CLI ----

function main() {
  const args = process.argv.slice(2)
  const diffPath = args.find((a) => !a.startsWith('--'))

  if (!diffPath) {
    console.error(
      'Usage: tsx parser.ts <diff-file> [--json] [--refs=base,head,start]'
    )
    process.exit(1)
  }

  const raw = readFileSync(resolve(diffPath), 'utf-8')
  const result = parseDiff(raw)

  // stdout report
  console.log(report(result))

  // --json
  if (args.includes('--json')) {
    const refsArg = args.find((a) => a.startsWith('--refs='))
    const refs: DiffRefs = refsArg
      ? (() => {
          const parts = refsArg.split('=')[1].split(',')
          return { base_sha: parts[0], head_sha: parts[1], start_sha: parts[2] }
        })()
      : {
          base_sha: 'PLACEHOLDER',
          head_sha: 'PLACEHOLDER',
          start_sha: 'PLACEHOLDER',
        }

    const payloads = toPayloads(result, refs, () => '**[PLACEHOLDER]** comment')

    const out = resolve('tmp', 'mr-review-payloads.json')
    mkdirSync(dirname(out), { recursive: true })
    writeFileSync(out, JSON.stringify({ result, payloads, refs }, null, 2))

    console.log(`\n💾 Saved payloads → ${out}`)
  }
}

main()
