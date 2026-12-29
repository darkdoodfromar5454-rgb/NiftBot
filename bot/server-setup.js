// Server onboarding, dedicated #yt-* / #tiktok-* analytics channels,
// Uploaded Videos threads with Edit/Delete controls, and renaming the main channel to "chat".
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  PermissionFlagsBits,
} from 'discord.js'
import { db, save, guildState } from './store.js'
import * as youtube from './youtube.js'
import * as tiktok from './tiktok.js'
import { STYLES } from './styles.js'
import { getActiveSeries } from './series.js'
import { topStyleForChannel } from './optimizer.js'

const platforms = { youtube, tiktok }
const fmt = n => Number(n || 0).toLocaleString('en-US')
const slug = s =>
  String(s || 'channel')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'channel'

export function mainChannelOf(guild) {
  if (guild.systemChannel?.isTextBased() && guild.systemChannel.permissionsFor(guild.members.me)?.has(PermissionFlagsBits.SendMessages)) {
    return guild.systemChannel
  }
  return guild.channels.cache.find(
    ch =>
      ch.type === ChannelType.GuildText &&
      ch.permissionsFor(guild.members.me)?.has(PermissionFlagsBits.SendMessages)
  )
}

// Sent automatically when the bot is added to a server
export async function onGuildJoin(guild, client) {
  const ch = mainChannelOf(guild)
  if (!ch) return console.warn(`Joined ${guild.name} but no writable text channel found.`)
  const gs = guildState(guild.id)
  gs.mainChannelId = ch.id
  gs.step = 'awaiting_channel'
  gs.updatedAt = Date.now()
  save()

  const botName = client.user?.username || 'StudioBot'
  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`Hi, Im **${botName}** let's start working.`)
    .setDescription(
      `First add your channels or link them here and let me authorize and connect to them.\n\n` +
      `Once you link a channel I'll:\n` +
      `• Show your channel preview to confirm\n` +
      `• Let you pick a viral video style with previews\n` +
      `• Ask if I should fully manage the channel automatically\n` +
      `• Create a live analytics channel + Uploaded Videos thread\n` +
      `• Turn this channel into **#chat** where you can @mention me like an AI agent`
    )

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('onb:add:youtube').setLabel('Link YouTube Channel').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('onb:add:tiktok').setLabel('Link TikTok Channel').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('panel').setLabel('Open Dashboard').setStyle(ButtonStyle.Secondary)
  )

  await ch.send({
    content: `Hi, Im **${botName}** let's start working.\nFirst add your channels or link them here and let me authorize and connect to them.`,
    embeds: [embed],
    components: [row],
  })
}

export function buildChannelEmbed(c, info = null) {
  const isYT = c.platform === 'youtube'
  const stats = info || c.stats || {}
  const connected = !!platforms[c.platform]?.token(c)
  const styleNames = (c.styles || []).map(k => STYLES[k]?.name || k).join(', ') || 'None'
  const activeSeries = getActiveSeries(c.id)
  const topStyle = topStyleForChannel(c.id)

  const embed = new EmbedBuilder()
    .setColor(isYT ? 0xff0000 : 0x00f2ea)
    .setTitle(`${isYT ? 'YouTube' : 'TikTok'} • ${stats.name || c.name}`)
    .setDescription(
      stats.handle ? `Handle: **${stats.handle}**` : `Slot **${c.slot}** • ${connected ? '✅ Connected & Authorized' : '⚠️ Manual upload (add OAuth token in `.env`)'}`
    )
    .addFields(
      { name: isYT ? 'Subscribers' : 'Followers', value: fmt(stats.subscribers), inline: true },
      { name: isYT ? 'Total Views' : 'Total Likes', value: fmt(stats.views), inline: true },
      { name: 'Videos', value: fmt(stats.videoCount), inline: true },
      { name: 'Mode', value: c.mode === 'auto' ? '🤖 Automatic' : '✋ Manual', inline: true },
      { name: 'Length / Schedule', value: `${c.seconds || 40}s • ${c.perDay || 1}/day`, inline: true },
      { name: 'Active Series', value: activeSeries ? `${activeSeries.title} (Part ${activeSeries.currentPart}/${activeSeries.totalParts})` : 'None (fresh story)', inline: true },
      { name: 'Top Performing Style', value: topStyle ? `${STYLES[topStyle.style]?.name || topStyle.style}` : 'Gathering data', inline: true },
      { name: 'Styles', value: styleNames.slice(0, 1000), inline: false }
    )
    .setFooter({ text: `Channel ID: ${c.id} • Updated` })
    .setTimestamp()

  if (stats.avatar) embed.setThumbnail(stats.avatar)
  return embed
}

export function channelEmbedButtons(c) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`dash:refresh:${c.id}`).setLabel('Refresh Analytics').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`dash:create:${c.id}`).setLabel('Make Video').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`mode:${c.id}`).setLabel(c.mode === 'auto' ? 'Auto: ON' : 'Auto: OFF').setStyle(c.mode === 'auto' ? ButtonStyle.Success : ButtonStyle.Secondary)
  )
}

export function videoRowEmbed(v, c) {
  const isYT = c.platform === 'youtube'
  return new EmbedBuilder()
    .setColor(isYT ? 0xff4444 : 0x25f4ee)
    .setTitle(v.title || 'Untitled Video')
    .setURL(v.url?.startsWith('http') ? v.url : null)
    .setDescription(v.url?.startsWith('http') ? `[Watch Video](${v.url})` : (v.url || 'Draft / Ready to post'))
    .addFields(
      { name: 'Views', value: fmt(v.views), inline: true },
      { name: 'Likes', value: fmt(v.likes), inline: true },
      { name: 'Comments', value: fmt(v.comments), inline: true },
      { name: 'Privacy', value: String(v.privacy || 'private'), inline: true }
    )
    .setFooter({ text: `Video ID: ${v.videoId || v.id}` })
    .setTimestamp(v.uploadedAt || Date.now())
}

export function videoRowButtons(c, v) {
  const vid = String(v.videoId || v.id)
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`vedit:${c.id}:${vid}`)
      .setLabel('Edit')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(c.platform !== 'youtube' || !v.videoId),
    new ButtonBuilder()
      .setCustomId(`vdel:${c.id}:${vid}`)
      .setLabel('Delete')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(c.platform !== 'youtube' || !v.videoId)
  )
}

// Creates #yt-<name> / #tiktok-<name>, posts live analytics embed, starts "Uploaded Videos" thread, and renames main channel to "chat"
export async function setupChannelWorkspace(guild, c) {
  if (!guild) return { error: 'No guild found' }
  const me = guild.members.me
  if (!me?.permissions.has(PermissionFlagsBits.ManageChannels)) {
    return { error: 'Bot needs the Manage Channels permission to create channel dashboards and rename #chat.' }
  }

  let info = null
  if (platforms[c.platform]?.token(c)) {
    info = await platforms[c.platform].getChannelInfo(c).catch(() => null)
    if (info) {
      c.stats = info
      if (info.name) c.name = info.name.slice(0, 60)
    }
  }

  const prefix = c.platform === 'youtube' ? 'yt' : 'tiktok'
  const chName = `${prefix}-${slug(c.name)}`
  let discordCh = c.discordChannelId ? guild.channels.cache.get(c.discordChannelId) : null
  if (!discordCh) {
    discordCh = await guild.channels.create({
      name: chName,
      type: ChannelType.GuildText,
      topic: `${c.platform === 'youtube' ? 'YouTube' : 'TikTok'} Analytics & Video Hub for ${c.name}`,
    })
    c.discordChannelId = discordCh.id
  }

  const embed = buildChannelEmbed(c, info)
  const msg = await discordCh.send({ embeds: [embed], components: [channelEmbedButtons(c)] })
  c.analyticsMessageId = msg.id

  // Start the "Uploaded Videos" thread
  let thread = c.videosThreadId ? guild.channels.cache.get(c.videosThreadId) : null
  if (!thread) {
    thread = await msg.startThread({
      name: `Uploaded Videos • ${c.name}`.slice(0, 95),
      autoArchiveDuration: 10080,
    })
    c.videosThreadId = thread.id
  }

  await syncVideosThread(thread, c)

  // Rename main server channel to "chat"
  const gs = guildState(guild.id)
  const mainCh = (gs.mainChannelId && guild.channels.cache.get(gs.mainChannelId)) || mainChannelOf(guild)
  if (mainCh && mainCh.id !== discordCh.id && mainCh.name !== 'chat') {
    await mainCh.setName('chat', 'Studio bot AI agent chat channel').catch(e => console.warn('Could not rename main channel:', e.message))
    gs.chatChannelId = mainCh.id
  } else if (mainCh) {
    gs.chatChannelId = mainCh.id
  }
  gs.onboarded = true
  gs.step = 'ready'
  gs.updatedAt = Date.now()
  c.guildId = guild.id
  save()

  return { channel: discordCh, thread }
}

export async function syncVideosThread(thread, c) {
  let videos = []
  if (platforms[c.platform]?.token(c)) {
    videos = await platforms[c.platform].listVideos(c, 10).catch(() => [])
  }
  const local = db.videos.filter(v => v.channelId === c.id)
  const merged = videos.length ? videos : local

  if (!merged.length) {
    await thread.send('No uploaded videos yet. Once videos are published, they will appear here with links, views, and Edit/Delete controls.').catch(() => {})
    return
  }

  const synced = new Set(c.syncedVideoIds || [])
  const fresh = merged.filter(v => !synced.has(String(v.videoId || v.id)))
  if (!fresh.length) return
  for (const v of fresh.slice(0, 10)) {
    const sent = await thread.send({ embeds: [videoRowEmbed(v, c)], components: [videoRowButtons(c, v)] }).catch(() => null)
    if (sent) synced.add(String(v.videoId || v.id))
  }
  c.syncedVideoIds = [...synced].slice(-200)
  save()
}

export async function refreshChannelDashboard(client, c) {
  if (!c?.guildId || !c?.discordChannelId) return null
  const guild = await client.guilds.fetch(c.guildId).catch(() => null)
  if (!guild) return null
  let info = null
  if (platforms[c.platform]?.token(c)) {
    info = await platforms[c.platform].getChannelInfo(c).catch(() => null)
    if (info) {
      c.stats = info
      save()
    }
  }
  const ch = await guild.channels.fetch(c.discordChannelId).catch(() => null)
  if (!ch?.isTextBased()) return null
  if (c.analyticsMessageId) {
    const msg = await ch.messages.fetch(c.analyticsMessageId).catch(() => null)
    if (msg) await msg.edit({ embeds: [buildChannelEmbed(c, info)], components: [channelEmbedButtons(c)] }).catch(() => {})
  }
  if (c.videosThreadId) {
    const thread = await guild.channels.fetch(c.videosThreadId).catch(() => null)
    if (thread?.isThread()) await syncVideosThread(thread, c)
  }
  return info
}
