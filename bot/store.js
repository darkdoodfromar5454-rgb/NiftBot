// All state in one JSON file. Secrets never go in here: they stay in environment variables.
// shortcut: one process and one file; move to a database only if several machines must share the queue.
import fs from 'node:fs'
import path from 'node:path'
export const DATA = path.resolve(process.env.DATA_DIR || path.join(import.meta.dirname, 'data'))
export const OUT = path.join(DATA, 'out')
fs.mkdirSync(OUT, { recursive: true })
const FILE = path.join(DATA, 'state.json')
export const db = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : { paused: false, channels: [], jobs: [] }
export function save() {
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(db, null, 1))
  fs.renameSync(FILE + '.tmp', FILE)
}
