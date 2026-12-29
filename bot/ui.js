// Every screen is a Discord Components V2 container. Button ids are "screen:argument:argument".
import crypto from 'node:crypto'
import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder, MessageFlags, ModalBuilder, SeparatorBuilder, StringSelectMenuBuilder, TextDisplayBuilder, TextInputBuilder, TextInputStyle } from 'discord.js'
import { db, save } from './store.js'
import * as Q from './jobs.js'
import { STYLES } from './styles.js'
import { preview } from './render.js'
import { VOICES } from './tts.js'
import { TZ } from './schedule.js'

const text = s => new TextDisplayBuilder().setContent(s.slice(0, 3900))
const line = () => new SeparatorBuilder()
const button = (id, label, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style)
const row = (...x) => new ActionRowBuilder().addComponents(...x)
const select = (id, placeholder, options, many = 1, least = 1) => row(new StringSelectMenuBuilder().setCustomId(id).setPlaceholder(placeholder).setMinValues(least).setMaxValues(Math.min(many, options.length)).addOptions(options))
const clean = s => String(s).replace(/[*_`~|<>@#]/g, '')

export function screen(parts) {
  const c = new ContainerBuilder()
  for (const p of parts) {
    if (typeof p === 'string') c.addTextDisplayComponents(text(p))
    else if (p instanceof SeparatorBuilder) c.addSeparatorComponents(p)
    else if (p instanceof MediaGalleryBuilder) c.addMediaGalleryComponents(p)
    else c.addActionRowComponents(p)
  }
  return { components: [c], flags: MessageFlags.IsComponentsV2 }
}

const platform = c => (c.platform === 'youtube' ? 'YouTube' : 'TikTok')
const names = ids => ids.map(id => clean(Q.channel(id)?.name || '?')).join(', ')
const active = () => db.jobs.filter(j => ['queued', 'writing', 'rendering', 'publishing'].includes(j.status))
const stamp = ms => `<t:${Math.floor(ms / 1000)}:R>`
const styleOptions = (group, chosen) => Object.entries(STYLES).filter(([, s]) => s.group === group).map(([value, s]) => ({ label: s.name, value, default: chosen.includes(value) }))
const groupOptions = chosen => [...new Set(Object.values(STYLES).map(s => s.group))].map(g => ({ label: g, value: g, default: g === chosen }))
// which style family a channel's settings screen is showing
const shown = new Map()
export const CYCLES = { captions: ['pop', 'word', 'karaoke', 'box', 'none'], privacy: ['private', 'unlisted', 'public'], quality: ['standard', 'high'] }

export function panel() {
  const connected = db.channels.map(c => `• ${clean(c.name)} (${platform(c)}${Q.connected(c) ? '' : ', post by hand'})`)
  const waiting = db.jobs.filter(j => j.status === 'approval')
  const next = db.channels.filter(c => c.mode === 'auto').map(c => `• ${clean(c.name)} ${c.next > Date.now() ? stamp(c.next) : 'at the next open hour'}`)
  return screen([
    `## Studio\n**Channels**\n${connected.join('\n') || 'None yet'}`,
    line(),
    `**Automation** ${db.paused ? 'Paused' : 'Running'}\n**Active jobs** ${active().length}\n**Waiting for approval** ${waiting.length}\n**Next videos**\n${next.join('\n') || 'No automatic channels'}`,
    row(button('create', 'Create', ButtonStyle.Primary), button('channels', 'Channels'), button('jobs', 'Jobs'), button('pause', db.paused ? 'Resume' : 'Pause'), button('panel', 'Refresh')),
  ])
}

function channels() {
  const parts = ['## Channels']
  if (db.channels.length) parts.push(select('pick', 'Open a channel', db.channels.map(c => ({ label: `${c.name} (${platform(c)})`, value: c.id }))))
  parts.push(row(button('new:youtube', 'Add YouTube'), button('new:tiktok', 'Add TikTok'), button('panel', 'Back')))
  return screen(parts)
}

function settings(c) {
  const g = shown.get(c.id) || STYLES[c.styles[0]]?.group || 'Anything'
  const cycle = k => button(`cycle:${c.id}:${k}`, `${k[0].toUpperCase() + k.slice(1)}: ${c[k] || CYCLES[k][0]}`)
  const publish = Number.isInteger(c.publishHour) ? `scheduled for ${c.publishHour}:00` : 'right away'
  return screen([
    `## ${clean(c.name)}\n${platform(c)}, slot ${c.slot}: ${Q.connected(c) ? 'connected' : 'not connected, videos are posted by hand'}\n${c.seconds} s, ${c.perDay} a day, ${c.window[0]}:00 to ${c.window[1]}:00 (${TZ})\nAudience: ${clean(c.audience) || 'general'}\nLanguage: ${clean(c.language || 'English')}. Narrator: ${clean(c.narrator || 'built-in')}. Publishing: ${publish}\nAutomatic styles: ${c.styles.map(k => STYLES[k]?.name).filter(Boolean).join(', ').slice(0, 600) || 'none'}`,
    select(`sgroup:${c.id}`, 'Style family', groupOptions(g)),
    select(`styles:${c.id}`, `${g}: styles for automatic videos`, styleOptions(g, c.styles), 25, 0),
    row(button(`mode:${c.id}`, `Mode: ${c.mode}`), button(`approval:${c.id}`, `Approval: ${c.approval ? 'on' : 'off'}`), button(`edit:${c.id}`, 'Edit details'), button(`more:${c.id}`, 'Language and time')),
    row(cycle('captions'), cycle('privacy'), cycle('quality')),
    row(button(`remove:${c.id}`, 'Remove', ButtonStyle.Danger), button('channels', 'Back')),
  ])
}

const drafts = new Map()
const draft = user => drafts.get(user) || drafts.set(user, { channels: [], group: 'Anything', style: 'anything3d' }).get(user)
function create(user) {
  const d = draft(user)
  if (!db.channels.length) return screen(['## Create\nAdd a channel first.', row(button('channels', 'Channels'))])
  return screen([
    '## Create',
    select('dch', 'Where should it go?', db.channels.map(c => ({ label: `${c.name} (${platform(c)})`, value: c.id, default: d.channels.includes(c.id) })), 20),
    select('dgroup', 'Style family', groupOptions(d.group)),
    select('dstyle', 'Style', styleOptions(d.group, [d.style])),
    row(button('idea', 'Write idea and start', ButtonStyle.Primary), button('panel', 'Back')),
  ])
}

const help = () => screen(['## Help\n`/create` picks channels and a style, then asks for an idea. Leave it empty and the AI invents one, or paste a finished story that has a `---` line.\n`/panel` shows channels, jobs and schedules.\nVideos wait for your approval unless a channel has approval turned off.'])

function jobsScreen() {
  const list = db.jobs.slice(-8).reverse()
  const parts = ['## Jobs\n' + (list.map(j => `\`${j.id}\` ${clean(j.title || STYLES[j.style]?.name)}: **${j.status}**${j.status === 'rendering' ? ` ${j.progress}%` : ''}${j.error && j.status === 'failed' ? `\n-# ${clean(j.error)}` : ''}`).join('\n') || 'Nothing yet')]
  const open = db.jobs.filter(j => ['queued', 'writing', 'rendering'].includes(j.status)).slice(0, 25)
  if (open.length) parts.push(select('cancel', 'Cancel a job', open.map(j => ({ label: `${j.id} ${j.title || j.style}`.slice(0, 100), value: j.id }))))
  const waiting = db.jobs.filter(j => j.status === 'approval').slice(0, 25)
  if (waiting.length) parts.push(select('show', 'Show a video waiting for approval', waiting.map(j => ({ label: `${j.id} ${j.title}`.slice(0, 100), value: j.id }))))
  parts.push(row(button('jobs', 'Refresh'), button('panel', 'Back')))
  return screen(parts)
}

// The message with the finished video.
export async function result(j) {
  const head = `## ${clean(j.title || 'Video')}\nFor ${names(j.channels)}`
  if (j.status === 'failed' && !j.seconds) return screen([`${head}\nFailed: ${clean(j.error)}`])
  const name = `${j.id}.mp4`
  const parts = [head, new MediaGalleryBuilder().addItems({ media: { url: `attachment://${name}` } })]
  const files = [new AttachmentBuilder(await preview(j.file, j.seconds), { name })]
  if (j.thumb) {
    parts[1].addItems({ media: { url: `attachment://${j.id}.jpg` } })
    files.push(new AttachmentBuilder(j.thumb, { name: `${j.id}.jpg` }))
  }
  if (j.results) parts.push(Object.entries(j.results).map(([id, r]) => `${names([id])}: ${r.ok ? r.text : 'failed, ' + clean(r.text)}`).join('\n'))
  if (j.status === 'approval') parts.push(row(button(`ok:${j.id}`, 'Approve', ButtonStyle.Success), button(`no:${j.id}`, 'Reject', ButtonStyle.Danger), button(`again:${j.id}`, 'Make another')))
  return { ...screen(parts), files }
}

const input = (id, label, value, long = false, required = false) => {
  const t = new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(long ? TextInputStyle.Paragraph : TextInputStyle.Short).setRequired(required)
  if (value) t.setValue(String(value))
  return row(t)
}
const modal = (id, title, ...inputs) => new ModalBuilder().setCustomId(id).setTitle(title).addComponents(...inputs)

const freeSlot = p => Array.from({ length: 10 }, (_, i) => i + 1).find(n => !db.channels.some(c => c.platform === p && c.slot === n))
const range = (s, lo, hi, d) => (Number.isFinite(+s) && String(s).trim() ? Math.min(hi, Math.max(lo, Math.round(+s))) : d)

export async function handle(i) {
  const allowed = (process.env.OWNER_IDS || '').split(',').map(s => s.trim()).filter(Boolean)
  const hidden = v => ({ ...v, flags: v.flags | MessageFlags.Ephemeral })
  const note = s => i.reply(hidden(screen([s])))
  if (!allowed.includes(i.user.id)) return note('You are not allowed to use this bot.')
  if (i.isChatInputCommand()) return i.reply(hidden(i.commandName === 'create' ? create(i.user.id) : i.commandName === 'help' ? help() : panel()))
  const [what, a] = i.customId.split(':')
  const v = i.values?.[0]
  if (i.isModalSubmit()) {
    const f = id => i.fields.getTextInputValue(id).trim()
    if (what === 'idea') {
      const d = drafts.get(i.user.id)
      const to = d?.channels.filter(Q.channel) || []
      if (!to.length) return note('Pick at least one channel first.')
      const j = Q.add({ channels: to, style: d.style, idea: f('text'), roblox: f('roblox'), replyTo: i.channelId })
      return note(`Job \`${j.id}\` started. The video is posted in this channel when it is ready.`)
    }
    let c = Q.channel(a)
    if (what === 'new') {
      const slot = freeSlot(a)
      if (!slot) return note('All 10 channels of this platform are in use.')
      c = { id: crypto.randomUUID().slice(0, 8), platform: a, slot, mode: 'manual', approval: true, styles: ['anything3d'], seconds: 40, perDay: 1, window: [12, 22], audience: '' }
      db.channels.push(c)
    }
    if (!c) return note('That channel is gone.')
    c.name = f('name').slice(0, 60)
    if (what === 'edit') {
      c.audience = f('audience').slice(0, 200)
      c.seconds = range(f('seconds'), 20, 90, c.seconds)
      c.perDay = range(f('perDay'), 1, 6, c.perDay)
      const [s, e] = f('window').split('-')
      const from = range(s, 0, 23, c.window[0])
      c.window = [from, range(e, from + 1, 24, Math.max(from + 1, c.window[1]))]
      c.next = 0
    }
    if (what === 'more') {
      c.language = f('language').slice(0, 40)
      const voice = VOICES.find(x => x.toLowerCase() === f('narrator').toLowerCase())
      if (f('narrator') && !voice) return note(`Unknown narrator. Use one of: ${VOICES.join(', ')}.`)
      c.narrator = voice || ''
      c.publishHour = range(f('hour'), 0, 23, null)
    }
    save()
    return i.reply(hidden(settings(c)))
  }
  const c = Q.channel(a)
  if (what === 'new') return i.showModal(modal(`new:${a}`, 'Add channel', input('name', 'Channel name', '', false, true)))
  if (what === 'edit' && c) return i.showModal(modal(`edit:${a}`, 'Channel details', input('name', 'Name', c.name, false, true), input('audience', 'Audience and topics', c.audience), input('seconds', 'Video length, 20 to 90 seconds', c.seconds), input('perDay', 'Videos a day, 1 to 6', c.perDay), input('window', 'Hours, for example 12-22', c.window.join('-'))))
  if (what === 'more' && c) return i.showModal(modal(`more:${a}`, 'Language and publishing', input('language', 'Language, for example Arabic', c.language), input('narrator', 'Gemini narrator, empty = built-in', c.narrator), input('hour', 'YouTube publish hour 0-23, empty = now', Number.isInteger(c.publishHour) ? String(c.publishHour) : '')))
  if (what === 'idea') return i.showModal(modal('idea:x', 'Your idea', input('text', 'Idea, full story, or empty', '', true), input('roblox', 'Roblox players to star, names or IDs', '')))
  if (what === 'dch' || what === 'dstyle' || what === 'dgroup') {
    const d = draft(i.user.id)
    if (what === 'dch') d.channels = i.values
    else if (what === 'dstyle') d.style = v
    else {
      d.group = v
      d.style = styleOptions(v, [])[0].value
      return i.update(create(i.user.id))
    }
    return i.deferUpdate()
  }
  if (['ok', 'no', 'again'].includes(what)) {
    const j = Q.job(a)
    if (!j) return note('That job is gone.')
    if (what === 'again') {
      Q.add({ channels: j.channels, style: j.style, roblox: j.roblox, idea: /^---\s*$/m.test(j.idea) ? '' : j.idea, replyTo: i.channelId })
      return note('Making another one.')
    }
    if (j.status !== 'approval') return note(`This video is already ${j.status}.`)
    if (what === 'no') {
      Q.cancel(a)
      return note('Rejected. Nothing was posted.')
    }
    // status changes before anything is awaited, so a double click cannot post twice
    const sent = Q.publish(j)
    await note('Approved. Publishing now.')
    return sent
  }
  if (what === 'show') {
    await i.deferReply({ flags: MessageFlags.Ephemeral })
    const view = await result(Q.job(v))
    return i.editReply(view)
  }
  if (what === 'pause') { db.paused = !db.paused; save() }
  if (what === 'cancel') Q.cancel(v)
  if (c && what === 'mode') { c.mode = c.mode === 'auto' ? 'manual' : 'auto'; c.next = 0; save() }
  if (c && what === 'approval') { c.approval = !c.approval; save() }
  if (c && what === 'sgroup') shown.set(c.id, v)
  if (c && what === 'styles') {
    const g = shown.get(c.id) || STYLES[c.styles[0]]?.group || 'Anything'
    c.styles = [...c.styles.filter(k => STYLES[k] && STYLES[k].group !== g), ...i.values]
    shown.set(c.id, g)
    save()
  }
  if (c && what === 'cycle') {
    const k = i.customId.split(':')[2]
    c[k] = CYCLES[k][(CYCLES[k].indexOf(c[k] || CYCLES[k][0]) + 1) % CYCLES[k].length]
    save()
  }
  if (c && what === 'remove') { db.channels = db.channels.filter(x => x !== c); save(); return i.update(channels()) }
  if (what === 'pick') return i.update(settings(Q.channel(v)))
  if (c) return i.update(settings(c))
  if (what === 'channels') return i.update(channels())
  if (what === 'create') return i.update(create(i.user.id))
  if (what === 'jobs' || what === 'cancel') return i.update(jobsScreen())
  return i.update(panel())
}
