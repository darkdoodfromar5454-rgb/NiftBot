// The queue: one video at a time. write -> render -> (approval) -> publish.
import path from 'node:path'
import crypto from 'node:crypto'
import { db, save, OUT } from './store.js'
import { write } from './story.js'
import { render } from './render.js'
import * as youtube from './youtube.js'
import * as tiktok from './tiktok.js'
import { due, nextRun } from './schedule.js'
import { STYLES } from './styles.js'

export const platforms = { youtube, tiktok }
export const connected = c => !!platforms[c.platform].token(c)
export const tools = { write, render, upload: (c, ...x) => platforms[c.platform].upload(c, ...x) }
export let notify = async () => {}
export const onNotify = f => (notify = f)
export const job = id => db.jobs.find(j => j.id === id)
export const channel = id => db.channels.find(c => c.id === id)
const running = new Map()
let busy = false

export function add({ channels, style, idea = '', roblox = '', auto = false, replyTo }) {
  const j = { id: crypto.randomUUID().slice(0, 8), channels, style, idea, roblox, auto, replyTo, status: 'queued', progress: 0, created: Date.now() }
  db.jobs.push(j)
  // old finished jobs are dropped from the list; their video files stay in data/out
  if (db.jobs.length > 200) db.jobs = db.jobs.filter((x, i) => i >= db.jobs.length - 200 || ['queued', 'approval'].includes(x.status))
  save()
  setImmediate(work)
  return j
}

export function cancel(id) {
  const j = job(id)
  if (!j || !['queued', 'writing', 'rendering', 'approval'].includes(j.status)) return false
  j.status = 'cancelled'
  save()
  running.get(id)?.abort()
  return true
}

export async function work() {
  if (busy) return
  busy = true
  try {
    let j
    while ((j = db.jobs.find(x => x.status === 'queued'))) await one(j)
  } finally {
    busy = false
  }
}

async function one(j) {
  const stop = new AbortController()
  running.set(j.id, stop)
  const alive = () => stop.signal.throwIfAborted()
  try {
    j.status = 'writing'
    save()
    const c = channel(j.channels[0])
    // a retry keeps the story it already has
    if (!j.story) Object.assign(j, await tools.write(j.style, j.idea, c, { research: j.auto, roblox: j.roblox }))
    alive()
    j.status = 'rendering'
    save()
    j.file = path.join(OUT, `${j.id}.mp4`)
    const r = await tools.render(j.story, j.file, { signal: stop.signal, onProgress: p => (j.progress = p), channel: c })
    alive()
    j.seconds = r.seconds
    j.thumb = r.thumb
    const ask = j.channels.some(id => channel(id)?.approval !== false)
    j.status = ask ? 'approval' : 'publishing'
    save()
    await notify(j)
    if (!ask) await publish(j)
  } catch (e) {
    if (j.status !== 'cancelled') {
      j.tries = (j.tries || 0) + 1
      j.status = j.tries < 2 ? 'queued' : 'failed'
      j.error = String(e.message).slice(0, 300)
      save()
      if (j.status === 'failed') await notify(j).catch(console.error)
      console.error(j.id, e.message)
    }
  } finally {
    running.delete(j.id)
  }
}

export async function publish(j) {
  j.status = 'publishing'
  j.results ||= {}
  save()
  for (const id of j.channels) {
    const c = channel(id)
    if (!c || j.results[id]?.ok) continue
    try {
      const url = connected(c) ? await tools.upload(c, j.file, { title: j.title, caption: j.meta?.caption?.replaceAll('\\n', '\n') }) : null
      j.results[id] = { ok: true, text: url || 'ready to post by hand' }
    } catch (e) {
      // no automatic second try: an upload that half worked could be posted twice
      j.results[id] = { ok: false, text: e.message.slice(0, 200) }
    }
    save()
  }
  j.status = Object.values(j.results).every(r => r.ok) ? 'done' : 'failed'
  save()
  await notify(j)
}

export function tick(now = Date.now()) {
  if (db.paused) return
  for (const c of db.channels) {
    if (!due(c, db.jobs, now)) continue
    c.next = nextRun(c, now)
    add({ channels: [c.id], style: c.styles[Math.floor(Math.random() * c.styles.length)] || Object.keys(STYLES)[0], auto: true })
  }
  save()
}

// After a restart, unfinished work starts again. A half-done upload is left for a person to check.
export function recover() {
  for (const j of db.jobs) {
    if (['writing', 'rendering'].includes(j.status)) j.status = 'queued'
    if (j.status === 'publishing') Object.assign(j, { status: 'failed', error: 'Stopped during upload. Check the channel before making it again.' })
  }
  save()
}
