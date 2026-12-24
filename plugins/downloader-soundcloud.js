import axios from 'axios'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { execFile } from 'child_process'
import { promisify } from 'util'

const execFileAsync = promisify(execFile)
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'
let cachedClientId = null

let handler = async (m, { conn, args }) => {
	if (!args[0]) throw 'Input URL'
	let url = args[0].match(/https?:\/\/(?:on\.|m\.)?soundcloud\.com\/[^\s]+/i)?.[0]
	if (!url) throw 'Link SoundCloud tidak valid!'
	await conn.sendMessage(m.chat, { react: { text: '🕑', key: m.key } })
	let { buffer, title, artist } = await soundcloudDl(url)
	let fileName = `${artist ? artist + ' - ' : ''}${title || 'soundcloud'}.mp3`.replace(/[\\/:*?"<>|]/g, '')
	await conn.sendMessage(m.chat, { audio: buffer, mimetype: 'audio/mpeg', fileName, ptt: false }, { quoted: m })
	await conn.sendMessage(m.chat, { react: { text: '✅', key: m.key } })
}
handler.help = ['soundcloud <url>']
handler.tags = ['downloader']
handler.command = /^(soundcloud|scdl)$/i

export default handler

export async function soundcloudDl(url) {
	let page = await axios.get(url, { headers: { 'User-Agent': UA }, timeout: 30000, maxRedirects: 5 })
	let html = typeof page.data === 'string' ? page.data : ''
	let track = parseHydration(html)
	let clientId = await getClientId(html)
	if (!track?.media?.transcodings?.length) {
		if (!clientId) throw 'Gagal mengambil data SoundCloud'
		let finalUrl = page.request?.res?.responseUrl || url
		let res = await axios.get('https://api-v2.soundcloud.com/resolve', {
			params: { url: finalUrl, client_id: clientId },
			headers: { 'User-Agent': UA },
			timeout: 30000
		}).catch(() => null)
		track = res?.data
	}
	if (!track) throw 'Track tidak ditemukan, pastikan link bisa diakses'
	if (track.kind && track.kind !== 'track') throw 'Link itu bukan track, kirim link lagu SoundCloud'
	let transcodings = track.media?.transcodings || []
	if (!transcodings.length) throw 'Audio tidak tersedia untuk track ini'
	if (!clientId) throw 'Gagal mengambil data SoundCloud'

	let ordered = [
		...transcodings.filter(v => v.format?.protocol === 'progressive'),
		...transcodings.filter(v => v.preset === 'aac_96k'),
		...transcodings.filter(v => v.format?.protocol !== 'progressive' && v.preset !== 'aac_96k')
	]
	let lastErr
	for (let tc of ordered) {
		try {
			let stream = await axios.get(tc.url, {
				params: { client_id: clientId },
				headers: { 'User-Agent': UA },
				timeout: 30000
			})
			let streamUrl = stream.data?.url
			if (!streamUrl) continue
			let buffer = tc.format?.protocol === 'progressive'
				? Buffer.from((await axios.get(streamUrl, { headers: { 'User-Agent': UA }, responseType: 'arraybuffer', timeout: 120000 })).data)
				: await hlsToMp3(streamUrl)
			if (!buffer?.length) continue
			if (buffer.length > 60 * 1024 * 1024) throw 'File terlalu besar untuk dikirim lewat WhatsApp'
			return { buffer, title: track.title, artist: track.user?.username }
		} catch (e) {
			lastErr = e
		}
	}
	throw lastErr?.message && !/status code/.test(lastErr.message) ? lastErr.message : 'Gagal mengambil audio SoundCloud'
}

function parseHydration(html) {
	let match = html.match(/window\.__sc_hydration\s*=\s*(\[.*?\]);<\/script>/s)
	if (!match) return null
	try {
		let data = JSON.parse(match[1])
		return data.find(v => v.hydratable === 'sound')?.data || null
	} catch {
		return null
	}
}

async function getClientId(html) {
	if (cachedClientId) return cachedClientId
	let assets = [...html.matchAll(/https:\/\/a-v2\.sndcdn\.com\/assets\/[^"]+\.js/g)].map(v => v[0])
	for (let asset of assets.slice(-8).reverse()) {
		try {
			let js = await axios.get(asset, { headers: { 'User-Agent': UA }, timeout: 20000 })
			let id = String(js.data).match(/client_id\s*[:=]\s*"([A-Za-z0-9]{20,})"/)?.[1]
			if (id) return cachedClientId = id
		} catch {}
	}
	return null
}

async function hlsToMp3(streamUrl) {
	let tmp = path.join(os.tmpdir(), `sc-${Date.now()}-${Math.random().toString(36).slice(2)}.mp3`)
	try {
		await execFileAsync('/usr/bin/ffmpeg', [
			'-y', '-user_agent', UA, '-i', streamUrl,
			'-vn', '-c:a', 'libmp3lame', '-b:a', '128k', tmp
		], { timeout: 180000 })
		return await fs.promises.readFile(tmp)
	} catch (e) {
		throw new Error('Gagal mengonversi audio SoundCloud')
	} finally {
		fs.promises.unlink(tmp).catch(() => {})
	}
}
