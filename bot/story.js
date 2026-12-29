// Asks Gemini for a story in the engine's own format and only accepts what the engine can read.
import { readStory, direct, PLACES, TIMES, ACTIONS, CAMERAS, CAST, FX, MUSIC } from '../engine/director.js'
import { STYLES } from './styles.js'

export function check(text) {
  const { lines, chars, meta } = readStory(text)
  const who = [...CAST, 'spirit', ...chars.map(c => c.name)]
  const lists = { place: PLACES, time: TIMES, do: ACTIONS, cam: CAMERAS, who, says: who, fx: [...FX, 'none'] }
  for (const l of lines) {
    for (const part of (l.match(/^\[([^\]]*)\]/)?.[1] || '').split(/\s+/)) {
      const [k, v] = part.split('=')
      if (!v || !lists[k]) continue
      for (const x of v.split(',')) if (!lists[k].includes(x.split(/[:@]/)[0])) throw Error(`Unknown ${k} "${x}"`)
    }
  }
  if (lines.length > 30) throw Error('More than 30 lines')
  direct(lines, chars)
  return { meta, title: meta.title || lines[0].replace(/^\[[^\]]*\]\s*/, '').slice(0, 95) }
}

export const prompt = (style, idea, channel) => {
  const s = STYLES[style]
  return `Write an original ${channel?.seconds || 40} second story for a vertical video with block characters.
Style: ${s.name}. ${s.brief}
Audience: ${channel?.audience || 'general, safe for teenagers'}. Language: English.
Topic or idea: ${idea || 'invent a new one; do not reuse common plots'}

Rules: the first line is a hook under 12 words. Short simple sentences. 12 to 20 lines. A new shot or camera on most lines. Original characters only, nothing from games, anime or films. End on a payoff or a question.

Every line starts with directions in square brackets. Speech goes in "quotes" and needs says=NAME. A line without words needs hold=1.5.
Only these words:
place: ${PLACES.join(', ')}
time: ${TIMES.join(', ')}
who: ${CAST.join(', ')} (1 to 3, comma separated)
do: ${ACTIONS.join(', ')}
mood: neutral, happy, laughing, sad, angry, shock, surprised, scared, smug
fx: none, calm, drop, rain, flash, door, eye, blink, slash, impact, versus, crowd, monster, duck, dog
cam: ${CAMERAS.join(', ')}
music: ${MUSIC.join(', ')}

Reply with the story only, in this format:
title: ...
voice: ${s.voice}
music: ${s.music}${s.look ? `\nlook: ${s.look}` : ''}
caption: one sentence and 3 hashtags
---
[place=street time=night who=leo do=walk fx=calm cam=wide] Every night, a red door appears.`
}

async function gemini(key, text, extra = {}) {
  const model = process.env.GEMINI_MODEL || 'gemini-flash-latest'
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({ contents: [{ parts: [{ text }] }], ...extra }),
    signal: AbortSignal.timeout(90000),
  })
  if (!r.ok) throw Error(`Gemini ${r.status}: ${(await r.text()).slice(0, 200)}`)
  return (await r.json()).candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || ''
}

// What people are watching now, turned into one new idea. Web search may not be on every key, so it is optional.
export const trend = (key, style, channel) =>
  gemini(key, `Search for what is popular right now in short videos like "${STYLES[style].name}" for this audience: ${channel?.audience || 'teenagers'}. Think about why it works. Then reply with ONE original story idea in two sentences. Do not copy any existing video, script or character.`, { tools: [{ google_search: {} }] })

export async function write(style, idea, channel, { research = false } = {}) {
  // An idea that already is a story is used as it is, so no AI key is needed.
  if (/^---\s*$/m.test(idea || '')) return { story: idea, ...check(idea) }
  const key = process.env.GEMINI_API_KEY
  if (!key) throw Error('Set GEMINI_API_KEY, or paste a finished story with a --- line.')
  if (research && !idea) idea = await trend(key, style, channel).catch(e => (console.warn('No trend research:', e.message), ''))
  let problem = ''
  for (let tries = 0; tries < 3; tries++) {
    const text = await gemini(key, prompt(style, idea, channel) + (problem && `\n\nYour last answer was rejected: ${problem}. Fix it.`))
    let story = text.replace(/^\s*```\w*\s*$/gm, '').replace(/^look:.*\n/m, '').trim()
    // the style decides the look, whatever the model wrote back
    if (STYLES[style].look) story = `look: ${STYLES[style].look}\n${story}`
    try {
      return { story, ...check(story) }
    } catch (e) {
      problem = e.message
    }
  }
  throw Error(`Gemini did not return a usable story: ${problem}`)
}
