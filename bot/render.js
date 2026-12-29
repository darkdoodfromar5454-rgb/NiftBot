// Story in, checked MP4 out: the website's own engine runs in headless Chromium.
import fs from 'node:fs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { chromium } from 'playwright'
import { serve } from '../test/serve.mjs'
import { wanted, speakAll } from './tts.js'
import { avatar } from './roblox.js'
import { faces } from './faces.js'
import { readStory } from '../engine/director.js'

const run = promisify(execFile)
const BIG = { maxBuffer: 2e7 }

export async function render(story, file, { signal, onProgress = () => {}, channel } = {}) {
  if (channel?.captions && !/^captions:/m.test(story)) story = `captions: ${channel.captions}\n${/^---\s*$/m.test(story) ? '' : '---\n'}${story}`
  const voices = wanted(channel) ? await speakAll(story, channel, signal) : []
  const avatars = {}
  for (const who of new Set(readStory(story).chars.map(c => c.look.roblox).filter(Boolean))) avatars[who] = await avatar(who)
  // warmer, punchier colour for the 3D looks
  const grade = /^look: *flat/m.test(story) ? [] : ['-vf', 'eq=saturation=1.16:contrast=1.07']
  const server = await serve(0)
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
  const stop = () => browser.close()
  signal?.addEventListener('abort', stop)
  const raw = file + '.raw.mp4'
  try {
    signal?.throwIfAborted()
    const page = await browser.newPage()
    const base = `http://127.0.0.1:${server.address().port}/`
    // nothing outside this machine is needed to draw a video
    await page.route(u => !u.href.startsWith(base) && !u.protocol.startsWith('blob') && !u.protocol.startsWith('data'), r => r.abort())
    await page.exposeFunction('progress', onProgress)
    await page.goto(base)
    await page.waitForFunction('window.pageReady')
    const data = await page.evaluate(async ([text, voices, avatars, faces]) => {
      const load = async src => { const i = new Image(); i.src = src; await i.decode(); return i }
      for (const a of Object.values(avatars)) for (const m of Object.values(a.materials)) if (m.map) m.map = await load(m.map)
      window.AVATARS = avatars
      window.FACEART = Object.fromEntries(await Promise.all(Object.entries(faces).map(async ([mood, src]) => [mood, await load(src)])))
      const mine = voices.map(v => new Float32Array(Uint8Array.from(atob(v), c => c.charCodeAt(0)).buffer))
      const maker = await import('/maker.js')
      let last = -1
      const video = await maker.make(text, { mine, on: (step, x) => { const p = Math.floor((x || 0) * 10); if (step === 'picture' && p !== last) progress((last = p) * 10) } })
      return new Promise(ok => { const f = new FileReader(); f.onload = () => ok(f.result.split(',')[1]); f.readAsDataURL(video.blob) })
    }, [story, voices, avatars, faces()])
    fs.writeFileSync(raw, Buffer.from(data, 'base64'))
    // every platform takes H.264 + AAC, whatever this browser was able to encode
    await run('ffmpeg', ['-v', 'error', '-y', '-i', raw, ...grade, '-c:v', 'libx264', '-preset', 'medium', '-crf', channel?.quality === 'high' ? '16' : '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', file], { ...BIG, signal })
    const info = await inspect(file)
    info.thumb = file.replace(/\.mp4$/, '.jpg')
    await run('ffmpeg', ['-v', 'error', '-y', '-ss', String(Math.min(1, info.seconds / 2)), '-i', file, '-frames:v', '1', '-q:v', '3', info.thumb])
    return info
  } finally {
    signal?.removeEventListener('abort', stop)
    fs.rmSync(raw, { force: true })
    await browser.close().catch(() => {})
    server.close()
  }
}

export async function inspect(file) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_name,width,height', '-of', 'json', file])
  const info = JSON.parse(stdout)
  const video = info.streams.find(s => s.width)
  const seconds = +info.format.duration
  if (!video || video.width !== 1080 || video.height !== 1920) throw Error('Quality check: not 1080x1920')
  if (!info.streams.some(s => s.codec_name === 'aac')) throw Error('Quality check: no sound')
  const { stderr } = await run('ffmpeg', ['-i', file, '-vf', 'blackdetect=d=1:pix_th=0.05', '-an', '-f', 'null', '-'], BIG)
  const black = [...stderr.matchAll(/black_duration:([\d.]+)/g)].reduce((a, m) => a + +m[1], 0)
  if (black > seconds / 3) throw Error('Quality check: mostly black picture')
  return { seconds }
}

// Discord has a small upload limit, so it gets a smaller copy when the video is too big.
export async function preview(file, seconds, maxMB = +process.env.DISCORD_MAX_MB || 10) {
  if (fs.statSync(file).size < maxMB * 1e6) return file
  const out = file.replace(/\.mp4$/, '.preview.mp4')
  const rate = Math.floor((maxMB * 8e6 * 0.85) / seconds - 96000)
  await run('ffmpeg', ['-v', 'error', '-y', '-i', file, '-vf', 'scale=540:-2', '-c:v', 'libx264', '-b:v', String(rate), '-maxrate', String(rate), '-bufsize', String(rate), '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', out], BIG)
  return out
}
