// Asks Gemini for a story in the engine's own format and only accepts what the engine can read.
import { readStory, direct, PLACES, TIMES, ACTIONS, CAMERAS, CAST, FX, MUSIC } from '../engine/director.js'
import { STYLES } from './styles.js'
import { DRAW_2D, BUILD_3D } from './artguide.js'

export function check(text) {
  const { lines, chars, meta } = readStory(text)
  const art = chars.art, who = [...CAST, 'spirit', ...chars.map(c => c.name)]
  const lists = { place: [...PLACES, ...Object.keys(art.places), ...Object.keys(art.sets)], time: TIMES, do: [...ACTIONS, ...Object.keys(art.moves)], cam: CAMERAS, who, says: who, fx: [...FX, 'none'] }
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

const INVENT = `Invent whatever the story needs: new characters, new places and new moves. Give each a new one-word lowercase name (a to z, at most 20 letters, never a word from the lists below) and use it in who=, says=, place= or do= like any other. They are designed after you write, so describe nothing extra. At most 6 new characters, 4 new places and 6 new moves.
The words that already exist:`

// every name in the directions that the engine does not know yet, so it has to be designed
export function invented(story) {
  const known = { who: [...CAST, 'spirit'], says: [...CAST, 'spirit'], place: PLACES, do: ACTIONS }, found = { cast: new Set(), places: new Set(), moves: new Set() }
  for (const [, directions] of story.matchAll(/^\[([^\]]*)\]/gm))
    for (const part of directions.split(/\s+/)) {
      const [k, v] = part.split('=')
      if (v && known[k]) for (const x of v.split(',')) if (!known[k].includes(x)) found[k === 'place' ? 'places' : k === 'do' ? 'moves' : 'cast'].add(x)
    }
  return Object.fromEntries(Object.entries(found).map(([k, v]) => [k, [...v]]))
}

// The second question: draw (2D) or build (3D) everything the story invented.
async function design(key, style, story) {
  const need = invented(story), flat = STYLES[style].look === 'flat'
  if (!Object.values(need).some(x => x.length)) return ''
  const ask = `${flat ? DRAW_2D : BUILD_3D}

The story:
${story}

Design exactly these, with these names as keys. Characters: ${need.cast.join(', ') || 'none'}. Places: ${need.places.join(', ') || 'none'}. Moves: ${need.moves.join(', ') || 'none'}.`
  let problem = ''
  for (let tries = 0; tries < 3; tries++) {
    const json = await gemini(key, ask + (problem && `\n\nYour last answer was rejected: ${problem}. Fix it.`), { generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 60000 } }, 240000)
    try {
      const art = JSON.parse(json)
      const missing = [...need.cast.filter(n => !art.cast?.[n]?.[flat ? 'draw' : 'model']), ...need.places.filter(n => !art[flat ? 'places' : 'sets']?.[n]), ...need.moves.filter(n => !art.moves?.[n])]
      if (missing.length) throw Error(`no design for ${missing.join(', ')}`)
      const block = `\n=== art\n${JSON.stringify(art)}`
      check(story + block)
      return block
    } catch (e) {
      problem = e.message
    }
  }
  throw Error(`Gemini did not return usable art: ${problem}`)
}

export const prompt = (style, idea, channel) => {
  const s = STYLES[style]
  return `Write an original ${channel?.seconds || 40} second story for a vertical video with block characters.
Style: ${s.name}. ${s.brief}
Audience: ${channel?.audience || 'general, safe for teenagers'}. Language: ${channel?.language || 'English'}. Titles, captions and everything in quotes are in that language; directions, names and keys stay in English.
Topic or idea: ${idea || 'invent a new one; do not reuse common plots'}

Rules: the first line is a hook under 12 words. Short simple sentences. 12 to 20 lines. A new shot or camera on most lines. Original characters only, nothing from games, anime or films. End on a payoff or a question.

Every line starts with directions in square brackets. Speech goes in "quotes" and needs says=NAME. A line without words needs hold=1.5.
${s.invent ? INVENT : 'Only these words:'}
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

async function gemini(key, text, extra = {}, timeout = 90000) {
  const model = process.env.GEMINI_MODEL || 'gemini-flash-latest'
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({ contents: [{ parts: [{ text }] }], ...extra }),
    signal: AbortSignal.timeout(timeout),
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
      if (STYLES[style].invent) story += await design(key, style, story)
      return { story, ...check(story) }
    } catch (e) {
      problem = e.message
    }
  }
  throw Error(`Gemini did not return a usable story: ${problem}`)
}
