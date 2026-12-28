import fs from 'node:fs'
import { Client, Events, GatewayIntentBits, MessageFlags, SlashCommandBuilder } from 'discord.js'
if (fs.existsSync(new URL('.env', import.meta.url))) process.loadEnvFile(new URL('.env', import.meta.url))
// imported after the .env file, because these read it when they load
const { handle, result, screen } = await import('./ui.js')
const Q = await import('./jobs.js')

const { DISCORD_TOKEN, OWNER_IDS } = process.env
if (!DISCORD_TOKEN || !OWNER_IDS) throw Error('Set DISCORD_TOKEN and OWNER_IDS. See .env.example.')
const client = new Client({ intents: [GatewayIntentBits.Guilds] })
const commands = [['panel', 'Open the dashboard'], ['create', 'Make a video'], ['help', 'How to use the bot']].map(([n, d]) => new SlashCommandBuilder().setName(n).setDescription(d))

Q.onNotify(async j => {
  const id = j.replyTo || process.env.DISCORD_CHANNEL_ID
  if (!id) return console.log(`Job ${j.id} is ${j.status}. Set DISCORD_CHANNEL_ID to get automatic videos in Discord.`)
  try {
    const channel = await client.channels.fetch(id)
    await channel.send(await result(j))
  } catch (e) {
    console.error('Could not post to Discord:', e.message)
  }
})

client.once(Events.ClientReady, async () => {
  // replaces every command the application had, so only these three exist
  await client.application.commands.set(commands)
  Q.recover()
  Q.work()
  setInterval(() => Q.tick(), 60000)
  console.log(`Ready as ${client.user.tag}`)
})
client.on(Events.InteractionCreate, i =>
  handle(i).catch(async e => {
    console.error(e)
    const msg = { ...screen(['Something went wrong. Try again.']), flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral }
    await (i.replied || i.deferred ? i.followUp(msg) : i.reply(msg)).catch(() => {})
  }))
client.login(DISCORD_TOKEN)
