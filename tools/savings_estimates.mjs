// Which estimated savings balances in a snapshot differ from what the app now
// carries into them (each transfer in its direction). Read-only: it reads two
// files and prints counts and month labels, never an amount or a name.
//
//   bun tools/savings_estimates.mjs <folder>
//
// <folder> holds templates.json and instances.json, each a list of documents,
// either { id, data } or flat { id, ...fields } (the shape export_live writes).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { estimateDrift } from '../src/lib/savingsEstimates.js'

export function readCollection(dir, name) {
  const docs = JSON.parse(readFileSync(join(dir, `${name}.json`), 'utf8'))
  if (!Array.isArray(docs)) throw new Error(`${name}.json is not a list of documents`)
  return docs.map((d, k) => {
    if (!d || typeof d !== 'object' || typeof d.id !== 'string') throw new Error(`${name}.json: entry ${k} has no id`)
    const fields = d.data && typeof d.data === 'object' && !Array.isArray(d.data) ? d.data : d
    return { ...fields, id: d.id, key: fields.key ?? d.id }
  })
}

export function report(results) {
  const lines = []
  if (!results.length) lines.push('No savings account in this snapshot: nothing is estimated.')
  for (const r of results) {
    const list = (xs) => (xs.length ? `: ${xs.join(', ')}` : '')
    lines.push(`${r.account}: ${r.estimates} estimated balance${r.estimates === 1 ? '' : 's'} stored`)
    lines.push(`  differ under the new rule, because of the rule change: ${r.ruleChange.length}${list(r.ruleChange)}`)
    lines.push(`  differ under the new rule, and not from the old rule either: ${r.otherwise.length}${list(r.otherwise)}`)
    lines.push(`  already what the new rule gives: ${r.matches.length}${list(r.matches)}`)
    lines.push(`  no month before them, so nothing was carried: ${r.notCarried.length}${list(r.notCarried)}`)
  }
  return lines.join('\n')
}

// What the command does for these arguments: an exit status and what it prints.
// Kept apart from the process so it can be tested where bun is not installed.
export function run(args) {
  if (args.length !== 1 || !args[0]) {
    return { status: 2, stdout: '', stderr: 'Usage: bun tools/savings_estimates.mjs <folder with templates.json and instances.json>' }
  }
  try {
    const templates = readCollection(args[0], 'templates')
    const instances = readCollection(args[0], 'instances')
    return { status: 0, stdout: report(estimateDrift(templates, instances)), stderr: '' }
  } catch (e) {
    return { status: 1, stdout: '', stderr: e.message }
  }
}

if (import.meta.main) {
  const r = run(process.argv.slice(2))
  if (r.stdout) console.log(r.stdout)
  if (r.stderr) console.error(r.stderr)
  process.exit(r.status)
}
