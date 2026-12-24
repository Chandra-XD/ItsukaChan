import axios from 'axios'
import crypto from 'node:crypto'
import yts from 'yt-search'

// YouTube downloader lib.
// Download: savetube.vip scraper (pastebin api.ikyyxd.my.id/view/1794392884119),
// dites work dari Altare 24 Des 2026: MP3 + MP4 file asli terunduh.
// Metadata: tubepilot.ai scraper (pastebin api.ikyyxd.my.id/view/1788159082754),
// cuma metadata, dipakai buat melengkapi info, gagal pun tidak masalah.
// ytmp3s/y2jar dan cnvmp3 dari pastebin lain DNS-nya mati dari Altare, tidak dipakai.

const API = 'https://media.savetube.vip/api'
const RANDOM_CDN = `${API}/random-cdn`
const AES_KEY = Buffer.from('C5D58EF67A7584E4A29F6C35BBC4EB12', 'hex')
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const VIDEO_ID = /^[\w-]{11}$/
const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be', 'www.youtu.be'])
const axiosConfig = { timeout: 90000, headers: { 'user-agent': UA, accept: 'application/json' } }

export function parseId(input) {
	const text = String(input || '').trim()
	if (VIDEO_ID.test(text)) return text
	let parsed
	try { parsed = new URL(text) } catch { return null }
	if (!['http:', 'https:'].includes(parsed.protocol) || !YOUTUBE_HOSTS.has(parsed.hostname.toLowerCase())) return null
	const id = parsed.hostname.toLowerCase().endsWith('youtu.be')
		? parsed.pathname.split('/').filter(Boolean)[0]
		: parsed.searchParams.get('v') || parsed.pathname.match(/^\/(?:shorts|embed|live|v)\/([^/]+)/i)?.[1]
	return VIDEO_ID.test(id || '') ? id : null
}

export function isYoutube(input) {
	try { return YOUTUBE_HOSTS.has(new URL(String(input || '')).hostname.toLowerCase()) }
	catch { return false }
}

function decryptPayload(payload) {
	const buf = Buffer.from(String(payload || '').replace(/\s/g, ''), 'base64')
	if (buf.length < 32 || (buf.length - 16) % 16 !== 0) throw new Error('Invalid SaveTube encrypted payload')
	const decipher = crypto.createDecipheriv('aes-128-cbc', AES_KEY, buf.subarray(0, 16))
	return JSON.parse(Buffer.concat([decipher.update(buf.subarray(16)), decipher.final()]).toString('utf8'))
}

async function getCdn() {
	const { data } = await axios.get(RANDOM_CDN, axiosConfig)
	if (!data?.cdn || !/^[a-z0-9.-]+$/i.test(data.cdn)) throw new Error('SaveTube CDN unavailable')
	return data.cdn
}

async function fetchInfo(url) {
	let lastError
	for (let attempt = 0; attempt < 3; attempt++) {
		try {
			const cdn = await getCdn()
			const { data } = await axios.post(`https://${cdn}/v2/info`, { url }, {
				timeout: 90000,
				headers: { 'content-type': 'application/json' }
			})
			if (!data?.status || !data.data) throw new Error(data?.message || 'SaveTube could not analyze this video')
			const info = decryptPayload(data.data)
			if (!info?.key || !info?.id) throw new Error('SaveTube returned incomplete video data')
			return { cdn, ...info }
		} catch (e) {
			lastError = e
			// SaveTube may return HTTP 200 with a CDN-side false status; retry a fresh CDN.
			if (e.response?.status && e.response.status < 500 && e.response.status !== 422) break
			if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 700 * (attempt + 1)))
		}
	}
	throw new Error(`SaveTube info failed: ${lastError?.response?.data?.message || lastError?.message || lastError}`)
}

async function getDownloadUrl(info, downloadType, quality) {
	const { data } = await axios.post(`https://${info.cdn}/download`, {
		downloadType, quality: String(quality), key: info.key
	}, { ...axiosConfig, headers: { ...axiosConfig.headers, 'content-type': 'application/json' } })
	if (!data?.status || !data.data?.downloadUrl) throw new Error(data?.message || `SaveTube ${downloadType} download link unavailable`)
	return data.data.downloadUrl
}

function videoQualities(info) {
	return [...new Set((info.video_formats || []).map(f => Number(f.quality)).filter(q => q > 0))]
		.sort((a, b) => b - a)
}

function directVideoFormats(info) {
	const seen = new Set()
	return (info.video_formats || [])
		.filter(f => f?.url && Number(f.quality) > 0 && !seen.has(Number(f.quality)) && seen.add(Number(f.quality)))
		.map(f => ({
			url: f.url, quality: Number(f.quality), label: `${Number(f.quality)}p`,
			ext: 'mp4', type: 'video', size: Number(f.size) || 0, title: info.title || info.id
		}))
		.sort((a, b) => b.quality - a.quality)
}

async function remoteSize(url) {
	try {
		const { headers } = await axios.head(url, { timeout: 15000, headers: { 'user-agent': UA } })
		return Number(headers['content-length']) || 0
	} catch { return 0 }
}

// Metadata tambahan dari tubepilot.ai, sifatnya pelengkap saja.
export async function metadata(id) {
	try {
		const cheerio = await import('cheerio')
		const load = cheerio.load || cheerio.default?.load
		if (!load) return null
		const payload = new URLSearchParams({
			action: 'yt_data_viewer',
			yt_url: `https://www.youtube.com/watch?v=${id}`
		})
		const { data } = await axios.post('https://tubepilot.ai/wp-admin/admin-ajax.php', payload.toString(), {
			timeout: 15000,
			responseType: 'text',
			headers: {
				'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
				origin: 'https://tubepilot.ai',
				referer: 'https://tubepilot.ai/tools/youtube-data-viewer/',
				'user-agent': UA
			}
		})
		const $ = load(data)
		const field = label => {
			let value = null
			$('b').each((i, el) => {
				if ($(el).text().trim().toLowerCase() === label.toLowerCase() + ':') {
					value = $(el)[0].nextSibling?.data?.trim() || $(el).next().text().trim() || null
				}
			})
			return value
		}
		const durationText = field('Duration')
		const duration = durationText
			? durationText.split(':').reduce((acc, part) => acc * 60 + (Number(part) || 0), 0)
			: 0
		return {
			title: field('Video Title'),
			author: field('Channel Name') || '',
			duration,
			views: parseInt(field('Views Count')?.replace(/,/g, '')) || 0,
			description: $('.ytdesc .ytdesc-txt').text().trim() || ''
		}
	} catch { return null }
}

async function fetchAll(id) {
	const [info, meta] = await Promise.all([
		fetchInfo(`https://www.youtube.com/watch?v=${id}`),
		metadata(id)
	])
	return { info, meta }
}

function baseInfo(id, info, meta) {
	return {
		title: info.title || meta?.title || id,
		author: meta?.author || '',
		duration: Number(info.duration) || meta?.duration || 0,
		thumbnail: info.thumbnail || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
		description: meta?.description || '',
		views: meta?.views || 0
	}
}

export async function downloadAudio(input, quality = '128') {
	const id = parseId(input)
	if (!id) throw new Error('Invalid YouTube URL')
	const { info, meta } = await fetchAll(id)
	const url = await getDownloadUrl(info, 'audio', quality)
	const base = baseInfo(id, info, meta)
	return {
		...base, url, size: await remoteSize(url), type: 'audio', label: `MP3 ${quality}kbps`,
		filename: `${base.title}.mp3`
	}
}

// Default 360p: format 480p/720p dari SaveTube codec-nya AV1, rawan tidak
// bisa diputar WhatsApp. 360p H264 aman. Pilihan kualitas lain ada di .plays.
export async function downloadVideo(input, preferredQuality = 360) {
	const id = parseId(input)
	if (!id) throw new Error('Invalid YouTube URL')
	const { info, meta } = await fetchAll(id)
	const base = baseInfo(id, info, meta)
	const preferred = Number(preferredQuality) || 360
	const qualities = videoQualities(info)
	// Kualitas tertinggi yang tidak melebihi pilihan dulu, baru di atasnya.
	// 720p kadang gagal dari SaveTube, jadi turun ke 480p/360p otomatis.
	const candidates = [
		...qualities.filter(q => q <= preferred),
		...qualities.filter(q => q > preferred).sort((a, b) => a - b)
	].slice(0, 4)
	let lastError
	for (const quality of candidates) {
		try {
			const url = await getDownloadUrl(info, 'video', quality)
			return {
				...base, url, quality, label: `${quality}p`, ext: 'mp4', type: 'video',
				size: await remoteSize(url), filename: `${base.title}.mp4`
			}
		} catch (e) { lastError = e }
	}
	const direct = directVideoFormats(info)[0]
	if (direct) return { ...base, ...direct, filename: `${base.title}.mp4` }
	throw new Error(`SaveTube video failed: ${lastError?.message || 'no MP4 formats'}`)
}

export async function listFormats(input) {
	const id = parseId(input)
	if (!id) throw new Error('Invalid YouTube URL')
	const { info, meta } = await fetchAll(id)
	const base = baseInfo(id, info, meta)
	const qualities = videoQualities(info).filter(q => q <= 720).slice(0, 3)
	const videos = []
	for (const quality of qualities) {
		try {
			const url = await getDownloadUrl(info, 'video', quality)
			videos.push({
				url, quality, label: `${quality}p`, ext: 'mp4', type: 'video',
				size: await remoteSize(url), title: base.title
			})
		} catch { /* kualitas ini tidak tersedia, lewati */ }
	}
	if (!videos.length) videos.push(...directVideoFormats(info))
	const audioUrl = await getDownloadUrl(info, 'audio', '128')
	const audio = {
		url: audioUrl, quality: 128, label: 'MP3 128kbps',
		ext: 'mp3', type: 'audio', size: await remoteSize(audioUrl), title: base.title
	}
	return { ...base, formats: [...videos, audio] }
}

export function downloadFormat(format) {
	if (!format?.url) throw new Error('Invalid format URL')
	const audio = format.type === 'audio' || format.ext === 'mp3'
	return {
		title: format.title || 'youtube', author: '', duration: 0, thumbnail: '',
		url: format.url, size: Number(format.size) || 0,
		filename: `${format.title || 'youtube'}.${audio ? 'mp3' : 'mp4'}`,
		type: audio ? 'audio' : 'video', ext: audio ? 'mp3' : 'mp4', label: format.label || format.quality
	}
}

export async function search(query) {
	const { videos } = await yts(String(query || '').trim())
	const vid = videos?.[0]
	if (!vid) throw new Error('Video/Audio Tidak Ditemukan')
	return {
		id: vid.videoId, url: vid.url, title: vid.title, duration: vid.duration.seconds,
		timestamp: vid.duration.timestamp, views: vid.views, ago: vid.ago,
		author: vid.author?.name || '', thumbnail: vid.thumbnail, description: vid.description || ''
	}
}

export const sizeLabel = bytes => {
	if (!bytes) return '? MB'
	const mb = bytes / 1024 / 1024
	return mb < 1 ? `${(bytes / 1024).toFixed(0)} KB` : `${mb.toFixed(1)} MB`
}
