// YouTube upload with a stored refresh token. Channel slot N reads YT_REFRESH_TOKEN_N.
import fs from 'node:fs'
import { nextAt } from './schedule.js'

export const token = c => (c.platform === 'youtube' ? process.env[`YT_REFRESH_TOKEN_${c.slot}`] : null)

export async function upload(c, file, { title, caption }) {
  const t = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({ client_id: process.env.YT_CLIENT_ID, client_secret: process.env.YT_CLIENT_SECRET, refresh_token: token(c), grant_type: 'refresh_token' }),
  }).then(r => r.json())
  if (!t.access_token) throw Error(`YouTube sign-in failed: ${t.error_description || t.error}`)
  const size = fs.statSync(file).size
  const start = await fetch('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
    method: 'POST',
    headers: { authorization: `Bearer ${t.access_token}`, 'content-type': 'application/json', 'x-upload-content-type': 'video/mp4', 'x-upload-content-length': String(size) },
    body: JSON.stringify({
      snippet: { title: title.replace(/[<>]/g, '').slice(0, 100), description: (caption || '').replace(/[<>]/g, ''), categoryId: '24' },
      status: { ...(Number.isInteger(c.publishHour) ? { privacyStatus: 'private', publishAt: nextAt(c.publishHour) } : { privacyStatus: c.privacy || process.env.YT_PRIVACY || 'private' }), selfDeclaredMadeForKids: false, containsSyntheticMedia: true },
    }),
  })
  if (!start.ok) throw Error(`YouTube ${start.status}: ${(await start.text()).slice(0, 200)}`)
  // shortcut: one request with no resume, fine for Shorts; resume by range if uploads start failing.
  const done = await fetch(start.headers.get('location'), { method: 'PUT', headers: { 'content-type': 'video/mp4' }, body: fs.readFileSync(file) })
  if (!done.ok) throw Error(`YouTube upload ${done.status}: ${(await done.text()).slice(0, 200)}`)
  return `https://youtube.com/shorts/${(await done.json()).id}`
}
