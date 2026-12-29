// Narration from Gemini, for other languages and more voices than the built-in (English) voice has.
// Used when a channel asks for it: a language other than English, or a narrator voice by name.
import { execFileSync } from 'node:child_process'
import { readStory, direct } from '../engine/director.js'

export const VOICES = ['Kore', 'Puck', 'Charon', 'Zephyr', 'Fenrir', 'Leda', 'Orus', 'Aoede', 'Enceladus', 'Algieba', 'Despina', 'Gacrux', 'Achird', 'Sulafat', 'Sadaltager', 'Vindemiatrix']
export const english = c => !c?.language || /^en(glish)?$/i.test(c.language.trim())
export const wanted = c => !!c && (!english(c) || !!c.narrator || process.env.TTS_PROVIDER === 'gemini')

// each speaker keeps one voice through the video, and never the narrator's
export function cast(speakers, narrator = 'Charon') {
  const free = VOICES.filter(v => v !== narrator)
  return Object.fromEntries([...new Set(speakers)].map((s, i) => [s, s === 'narrator' ? narrator : free[i % free.length]]))
}

// One entry for every spoken line: 24 kHz mono samples (f32le) in base64.
export async function speakAll(story, channel, signal) {
  const key = process.env.GEMINI_API_KEY
  if (!key) throw Error('This channel uses Gemini voices: set GEMINI_API_KEY.')
  const { lines, chars } = readStory(story)
  const talk = direct(lines, chars).filter(s => s.text)
  const voices = cast(talk.map(s => s.voice), channel.narrator || undefined)
  const model = process.env.GEMINI_TTS_MODEL || 'gemini-3.8-flash-tts'
  const out = []
  for (const s of talk) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: s.text }] }], generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { voice: voices[s.voice] } } } }),
      signal: AbortSignal.any([AbortSignal.timeout(90000), ...(signal ? [signal] : [])]),
    })
    if (!r.ok) throw Error(`Gemini voice ${r.status}: ${(await r.text()).slice(0, 200)}`)
    const wav = (await r.json()).candidates?.[0]?.content?.parts?.[0]?.inlineData?.data
    if (!wav) throw Error('Gemini sent no sound.')
    const pcm = execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-f', 'f32le', '-ac', '1', '-ar', '24000', 'pipe:1'], { input: Buffer.from(wav, 'base64'), maxBuffer: 5e7 })
    out.push(pcm.toString('base64'))
  }
  return out
}
