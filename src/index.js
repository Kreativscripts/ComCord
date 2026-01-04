import "dotenv/config"
import fs from "fs"
import express from "express"
import { createServer } from "http"
import { Server as IOServer } from "socket.io"
import multer from "multer"
import cors from "cors"
import { Client, GatewayIntentBits, Partials, EmbedBuilder, ChannelType } from "discord.js"

const SERVER_IP = process.env.SERVER_IP || "localhost"
const PORT = parseInt(process.env.PORT || "223")
const BOT_TOKEN = process.env.BOT_TOKENconst app = express()
app.use(cors())
app.use(express.json({ limit: "50mb" }))
app.use(express.urlencoded({ extended: true, limit: "50mb" }))
app.use(express.static("public"))

const httpServer = createServer(app)
const io = new IOServer(httpServer, {
cors: {
origin: "*",
methods: ["GET", "POST"]
}
})

const upload = multer({
storage: multer.memoryStorage(),
limits: { fileSize: 50 * 1024 * 1024 }
})

const client = new Client({
intents: [
GatewayIntentBits.Guilds,
GatewayIntentBits.GuildMessages,
GatewayIntentBits.MessageContent,
GatewayIntentBits.GuildMessageReactions,
GatewayIntentBits.GuildMembers,
GatewayIntentBits.GuildPresences,
GatewayIntentBits.GuildVoiceStates
],
partials: [Partials.Message, Partials.Channel, Partials.Reaction, Partials.GuildMember]
})

let guildsCache = new Map()
let messagesCache = new Map()
let membersCache = new Map()
let typingCache = new Map()

function normalizeMessage(m) {
return {
id: m.id,
author: {
id: m.author?.id ?? "unknown",
username: m.author?.username ?? "Unknown",
displayName: m.member?.displayName || m.author?.username || "Unknown",
tag: m.author?.tag ?? "",
avatar: (m.author && m.author.displayAvatarURL) ? m.author.displayAvatarURL({ size: 128 }) : null,
bot: m.author?.bot ?? false,
color: m.member?.displayHexColor || "#ffffff"
},
content: m.content ?? "",
timestamp: m.editedAt ? m.editedAt.toISOString() : (m.createdAt ? m.createdAt.toISOString() : new Date().toISOString()),
embeds: (m.embeds || []).map(e => ({
title: e.title ?? null,
description: e.description ?? null,
url: e.url ?? null,
fields: e.fields?.map(f => ({ name: f.name, value: f.value })) ?? [],
footer: e.footer?.text ?? null,
image: e.image?.url ?? null,
thumbnail: e.thumbnail?.url ?? null,
color: e.color ?? null
})),
attachments: (m.attachments ? Array.from(m.attachments.values()) : []).map(a => ({
url: a.url,
name: a.name,
contentType: a.contentType ?? null,
width: a.width,
height: a.height
})),
reference: m.reference?.messageId ?? null
}
}

async function refreshGuilds() {
try {
const gcol = await client.guilds.fetch()
guildsCache.clear()

for (const [id, gdata] of gcol) {
try {
const G = await gdata.fetch()
const chs = await G.channels.fetch()
const arr = []

if (chs) {

const categories = new Map()
const uncategorized = []

for (const [cid, ch] of chs) {
if (ch.type === ChannelType.GuildCategory) {
categories.set(ch.id, {
id: ch.id,
name: ch.name,
type: ch.type,
channels: []
})
} else if (ch.isTextBased() || ch.isVoiceBased()) {
if (ch.parentId && categories.has(ch.parentId)) {
categories.get(ch.parentId).channels.push({
id: ch.id,
name: ch.name,
type: ch.type,
parentId: ch.parentId
})
} else {
uncategorized.push({
id: ch.id,
name: ch.name,
type: ch.type,
parentId: ch.parentId
})
}
}
}

categories.forEach(category => {
arr.push(category)
category.channels.forEach(channel => arr.push(channel))
})

uncategorized.forEach(channel => arr.push(channel))
}

guildsCache.set(id, {
id: G.id,
name: G.name,
icon: G.iconURL({ size: 64 }) || null,
channels: arr
})
} catch (e) {
console.error(`Error fetching guild ${id}:`, e.message)
}
}

io.emit("guild_list", Array.from(guildsCache.values()))
} catch (error) {
console.error("Error refreshing guilds:", error.message)
}
}

client.on("clientReady", async () => {
console.log(`Bot logged in as ${client.user.tag}`)
await refreshGuilds()
setInterval(refreshGuilds, 60000)

httpServer.listen(PORT, SERVER_IP, () => {
console.log(`Server running on http://${SERVER_IP}:${PORT}`)
})
})

client.on("messageCreate", m => {
const n = normalizeMessage(m)
const channelMessages = messagesCache.get(m.channelId) || []
messagesCache.set(m.channelId, channelMessages.concat([n]).slice(-200))
io.emit("new_message", { channelId: m.channelId, message: n })
})

client.on("messageUpdate", (oldM, newM) => {
if (!newM) return
const n = normalizeMessage(newM)
const arr = messagesCache.get(newM.channelId) || []
messagesCache.set(newM.channelId, arr.map(x => x.id === n.id ? n : x))
io.emit("update_message", { channelId: newM.channelId, message: n })
})

client.on("messageDelete", m => {
const chId = m.channelId || (m.message?.channelId) || null
if (!chId) return
const channelMessages = messagesCache.get(chId) || []
messagesCache.set(chId, channelMessages.filter(x => x.id !== m.id))
io.emit("delete_message", { channelId: chId, id: m.id })
})

client.on("presenceUpdate", (oldP, newP) => {
const mem = newP?.member
if (!mem) return

const roles = mem.roles?.cache ? Array.from(mem.roles.cache.values()).map(r => ({
id: r.id,
name: r.name,
color: r.hexColor,
position: r.position
})).sort((a, b) => b.position - a.position) : []

const highestRole = roles.find(r => r.color !== "#000000") || roles[0] || {}

const obj = {
id: mem.id,
username: mem.user.username,
displayName: mem.displayName || mem.user.username,
tag: mem.user.tag,
avatar: mem.user.displayAvatarURL({ size: 128 }),
bot: mem.user.bot,
presence: newP?.status || "offline",
roles: roles,
color: highestRole.color || "#ffffff"
}

const guildMembers = membersCache.get(mem.guild.id) || []
membersCache.set(mem.guild.id, guildMembers.map(x => x.id === obj.id ? obj : x))
io.emit("presence_update", { guildId: mem.guild.id, member: obj })
})

client.on("voiceStateUpdate", (oldS, newS) => {
const guildId = newS.guild.id
io.emit("voice_state_update", {
guildId,
userId: newS.id,
channelId: newS.channelId || null,
selfMute: newS.selfMute,
selfDeaf: newS.selfDeaf
})
})

async function emitMembers(guildId) {
try {
const guild = await client.guilds.fetch(guildId)
const mems = await guild.members.fetch()

const arr = mems.map(m => {
const roles = m.roles.cache ? Array.from(m.roles.cache.values()).map(r => ({
id: r.id,
name: r.name,
color: r.hexColor,
position: r.position
})).sort((a, b) => b.position - a.position) : []

const highestRole = roles.find(r => r.color !== "#000000") || roles[0] || {}

return {
id: m.id,
username: m.user.username,
displayName: m.displayName || m.user.username,
tag: m.user.tag,
avatar: m.user.displayAvatarURL({ size: 128 }),
bot: m.user.bot,
presence: m.presence?.status || "offline",
roles: roles,
color: highestRole.color || "#ffffff"
}
})

membersCache.set(guildId, arr)
io.emit("members_list", { guildId, members: arr })
} catch (error) {
console.error(`Error fetching members for guild ${guildId}:`, error.message)
}
}

io.on("connection", socket => {
console.log("Client connected:", socket.id)

socket.on("get_guilds", () => {
socket.emit("guild_list", Array.from(guildsCache.values()))
})

socket.on("get_messages", async ({ channelId }) => {
try {
const ch = await client.channels.fetch(channelId)
if (!ch || !ch.isTextBased()) {
return socket.emit("error", "channel_not_found")
}
const msgs = await ch.messages.fetch({ limit: 100 })
const arr = msgs ? Array.from(msgs.values()).map(normalizeMessage).reverse() : (messagesCache.get(channelId) || [])
messagesCache.set(channelId, arr)
socket.emit("channel_messages", { channelId, messages: arr })
} catch (error) {
socket.emit("error", "failed_to_fetch_messages")
}
})

socket.on("send_message", async ({ channelId, content, replyTo }) => {
try {
const ch = await client.channels.fetch(channelId)
if (!ch || !ch.isTextBased()) {
return socket.emit("send_error", "channel_not_found")
}
const opts = {}
if (content) opts.content = content
if (replyTo) opts.messageReference = replyTo

const sent = await ch.send(opts)
if (sent) {
const n = normalizeMessage(sent)
const channelMessages = messagesCache.get(channelId) || []
messagesCache.set(channelId, channelMessages.concat([n]).slice(-200))
io.emit("new_message", { channelId, message: n })
}
} catch (error) {
socket.emit("send_error", "failed_to_send_message")
}
})

socket.on("send_message_with_files", async ({ channelId, content, files }) => {
try {
const ch = await client.channels.fetch(channelId)
if (!ch || !ch.isTextBased()) {
return socket.emit("send_error", "channel_not_found")
}

const options = {}
if (content) options.content = content

if (files && files.length > 0) {
options.files = files.map(fileData => {
const buffer = Buffer.from(fileData.data, 'base64')
return {
attachment: buffer,
name: fileData.name
}
})
}

const sent = await ch.send(options)
if (sent) {
const n = normalizeMessage(sent)
const channelMessages = messagesCache.get(channelId) || []
messagesCache.set(channelId, channelMessages.concat([n]).slice(-200))
io.emit("new_message", { channelId, message: n })
}
} catch (error) {
console.error("Error sending message with files:", error)
socket.emit("send_error", "failed_to_send_message")
}
})

socket.on("get_members", ({ guildId }) => emitMembers(guildId))

socket.on("typing", ({ channelId, userName }) => {
typingCache.set(channelId, { userName, at: Date.now() })
io.emit("typing", { channelId, userName })
setTimeout(() => {
const t = typingCache.get(channelId)
if (t && Date.now() - t.at > 5000) {
typingCache.delete(channelId)
io.emit("typing_stopped", { channelId })
}
}, 6000)
})

socket.emit("connected", { ok: true })

socket.on("disconnect", () => {
console.log("Client disconnected:", socket.id)
})
})

app.post("/upload", upload.array("files", 10), async (req, res) => {
try {
const text = req.body.text || ""
const replyTo = req.body.replyTo || null
const embedObj = req.body.embed ? JSON.parse(req.body.embed) : null
const channelId = req.body.channelId || null

if (!channelId) return res.status(400).json({ ok: false, error: "no_channel" })

const ch = await client.channels.fetch(channelId)
if (!ch || !ch.isTextBased()) return res.status(500).json({ ok: false, error: "channel_not_found" })

const files = (req.files || []).map(f => ({ attachment: f.buffer, name: f.originalname }))
const options = {}

if (text && text.trim()) options.content = text
if (replyTo) options.messageReference = replyTo

if (embedObj) {
const e = new EmbedBuilder()
if (embedObj.title) e.setTitle(embedObj.title)
if (embedObj.description) e.setDescription(embedObj.description)
if (embedObj.color) {
const color = parseInt((embedObj.color || "").replace("#", ""), 16)
if (!isNaN(color)) e.setColor(color)
}
if (embedObj.fields && Array.isArray(embedObj.fields)) {
embedObj.fields.slice(0, 25).forEach(f => {
if (f.name && f.value) e.addFields({
name: String(f.name).slice(0, 256),
value: String(f.value).slice(0, 1024),
inline: !!f.inline
})
})
}
if (embedObj.footer) e.setFooter({ text: embedObj.footer })
if (embedObj.imageUrl) e.setImage(embedObj.imageUrl)
options.embeds = [e]
}

if (files.length) options.files = files

const sent = await ch.send(options)
const n = normalizeMessage(sent)
const channelMessages = messagesCache.get(channelId) || []
messagesCache.set(channelId, channelMessages.concat([n]).slice(-200))
io.emit("new_message", { channelId, message: n })

return res.json({ ok: true })
} catch (e) {
console.error("Upload error:", e)
return res.status(500).json({ ok: false, error: "send_failed" })
}
})

app.post("/paste-upload", express.json({ limit: "50mb" }), async (req, res) => {
try {
const { channelId, content, files } = req.body

if (!channelId) return res.status(400).json({ ok: false, error: "no_channel" })

const ch = await client.channels.fetch(channelId)
if (!ch || !ch.isTextBased()) return res.status(500).json({ ok: false, error: "channel_not_found" })

const options = {}
if (content && content.trim()) options.content = content

if (files && files.length > 0) {
options.files = files.map(fileData => {

const base64Data = fileData.data.includes('base64,')
? fileData.data.split('base64,')[1]
: fileData.data

const buffer = Buffer.from(base64Data, 'base64')
return {
attachment: buffer,
name: fileData.name || `pasted-file-${Date.now()}.${fileData.type || 'bin'}`
}
})
}

const sent = await ch.send(options)
const n = normalizeMessage(sent)
const channelMessages = messagesCache.get(channelId) || []
messagesCache.set(channelId, channelMessages.concat([n]).slice(-200))
io.emit("new_message", { channelId, message: n })

return res.json({ ok: true })
} catch (e) {
console.error("Paste upload error:", e)
return res.status(500).json({ ok: false, error: "send_failed" })
}
})

app.get("/", (req, res) => {
res.sendFile(process.cwd() + "/public/app.html")
})

client.login(BOT_TOKEN).catch(error => {
console.error("Failed to login:", error.message)
process.exit(1)
})
