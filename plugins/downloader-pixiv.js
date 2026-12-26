import { execFile } from 'child_process'
import { promisify } from 'util'
import fs from 'fs'
import os from 'os'
import path from 'path'
import zlib from 'zlib'

const execFileAsync = promisify(execFile)
const HEADERS = {
	'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
	Referer: 'https://www.pixiv.net/'
}

async function fetchJson(url) {
	let res = await fetch(url, { headers: HEADERS })
	if (!res.ok) throw new Error(`HTTP ${res.status}`)
	let json = await res.json()
	if (json.error) throw new Error(json.message || 'Pixiv API error')
	return json.body
}

// Minimal ZIP reader (stored + deflate entries), enough for ugoira frame archives.
export function unzipEntries(buffer) {
	let entries = new Map()
	let eocd = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
	if (eocd < 0) throw new Error('Invalid zip')
	let count = buffer.readUInt16LE(eocd + 10)
	let offset = buffer.readUInt32LE(eocd + 16)
	for (let i = 0; i < count; i++) {
		if (buffer.readUInt32LE(offset) !== 0x02014b50) break
		let method = buffer.readUInt16LE(offset + 10)
		let compressedSize = buffer.readUInt32LE(offset + 20)
		let nameLength = buffer.readUInt16LE(offset + 28)
		let extraLength = buffer.readUInt16LE(offset + 30)
		let commentLength = buffer.readUInt16LE(offset + 32)
		let localOffset = buffer.readUInt32LE(offset + 42)
		let name = buffer.toString('utf8', offset + 46, offset + 46 + nameLength)
		let localNameLength = buffer.readUInt16LE(localOffset + 26)
		let localExtraLength = buffer.readUInt16LE(localOffset + 28)
		let dataStart = localOffset + 30 + localNameLength + localExtraLength
		let data = buffer.subarray(dataStart, dataStart + compressedSize)
		entries.set(name, method === 8 ? zlib.inflateRawSync(data) : Buffer.from(data))
		offset += 46 + nameLength + extraLength + commentLength
	}
	return entries
}

// Turn ugoira frames into an MP4 WhatsApp can play back as a GIF.
export async function ugoiraToMp4(zipBuffer, frames) {
	let entries = unzipEntries(zipBuffer)
	let dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ugoira-'))
	try {
		let list = []
		for (let frame of frames) {
			let data = entries.get(frame.file)
			if (!data) continue
			let file = path.join(dir, path.basename(frame.file))
			fs.writeFileSync(file, data)
			list.push(`file '${file}'`)
			list.push(`duration ${(frame.delay || 100) / 1000}`)
		}
		if (!list.length) throw new Error('No frames in ugoira archive')
		list.push(list[list.length - 2]) // concat demuxer needs the last file repeated
		let listFile = path.join(dir, 'frames.txt')
		fs.writeFileSync(listFile, list.join('\n'))
		let out = path.join(dir, 'out.mp4')
		await execFileAsync('ffmpeg', [
			'-y', '-f', 'concat', '-safe', '0', '-i', listFile,
			'-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
			'-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out
		])
		return fs.readFileSync(out)
	} finally {
		fs.rmSync(dir, { recursive: true, force: true })
	}
}

async function downloadUgoira(id) {
	let meta = await fetchJson(`https://www.pixiv.net/ajax/illust/${id}/ugoira_meta`)
	let zipUrl = meta.originalSrc || meta.src
	let res = await fetch(zipUrl, { headers: HEADERS })
	if (!res.ok) throw new Error(`HTTP ${res.status}`)
	let zip = Buffer.from(await res.arrayBuffer())
	return ugoiraToMp4(zip, meta.frames || [])
}

let handler = async (m, { conn, text }) => {
	if (!text) throw 'Input Pixiv Url'
	let id = text.match(/pixiv\.net\/(?:en\/)?artworks\/(\d+)/i)?.[1]
	if (!id) throw 'Invalid Pixiv Url'
	await conn.sendMessage(m.chat, { react: { text: `🕑`, key: m.key } })
	try {
		let illust = await fetchJson(`https://www.pixiv.net/ajax/illust/${id}`).catch(() => null)
		if (illust?.illustType === 2) {
			// Ugoira (animated): send as GIF playback video.
			let video = await downloadUgoira(id)
			await conn.sendMessage(m.chat, { video, gifPlayback: true, caption: text }, { quoted: m })
			return
		}
		let url = `https://pixiv.cat/${id}.jpg`
		await conn.sendMessage(m.chat, { image: { url }, caption: text }, { quoted: m })
	} catch (e) {
		console.error(e)
		throw `Error`
	}
}
handler.help = handler.alias = ['pixiv'].map(v => v + ' <url>')
handler.tags = ['downloader']
handler.command = /^(pixiv)$/i
export default handler
