import axios from 'axios'
import yts from 'yt-search'

// Satu pintu buat semua plugin YouTube (play, plays, yta, ytv)
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const API = 'https://gendownload.com/api/extract'

const VIDEO_ID = /^[\w-]{11}$/
const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be', 'www.youtu.be'])

export function parseId(input) {
	const text = String(input || '').trim()
	if (VIDEO_ID.test(text)) return text
	let parsed
	try { parsed = new URL(text) } catch { return null }
	if (!['http:', 'https:'].includes(parsed.protocol) || !YOUTUBE_HOSTS.has(parsed.hostname.toLowerCase())) return null

	let id = parsed.hostname.toLowerCase().endsWith('youtu.be')
		? parsed.pathname.split('/').filter(Boolean)[0]
		: parsed.searchParams.get('v') || parsed.pathname.match(/^\/(?:shorts|embed|live|v)\/([^/]+)/i)?.[1]
	return VIDEO_ID.test(id || '') ? id : null
}

export function isYoutube(input) {
	try {
		const u = new URL(String(input || ''))
		return YOUTUBE_HOSTS.has(u.hostname.toLowerCase())
	} catch { return false }
}

// Gendownload returns short-lived stream URLs; extract per request so they stay fresh.
async function extract(id) {
	const { data } = await axios.post(API, { url: `https://youtu.be/${id}` }, {
		timeout: 90000,
		headers: { 'user-agent': UA, accept: 'application/json', 'content-type': 'application/json' }
	})
	if (!Array.isArray(data?.formats)) throw data?.error || 'No formats returned'
	return data
}

async function request(id, kind) {
	let data
	try { data = await extract(id) }
	catch (e) { throw `Gagal ambil ${kind.toUpperCase()}: ${e.response?.data?.error || e.message || e}` }

	const format = kind === 'mp3'
		? data.formats.find(f => f.type === 'audio')
		: data.formats.find(f => f.type === 'video' && f.ext === 'mp4' && f.label === '720p')
			|| data.formats.find(f => f.type === 'video' && f.ext === 'mp4')
	if (!format?.url) throw `Gagal ambil ${kind.toUpperCase()}: format tidak tersedia`

	return {
		title: data.title || '',
		author: data.author || '',
		duration: Number(data.duration) || 0,
		thumbnail: data.thumbnail || '',
		description: '',
		views: Number(data.views) || 0,
		url: format.url,
		// Provider currently reports the same filesize for every quality; do not trust it.
		size: 0,
		type: format.type,
		label: format.label,
		filename: `${data.title || id}.${kind === 'mp3' ? 'mp3' : 'mp4'}`
	}
}

export const downloadAudio = id => request(id, 'mp3')
export const downloadVideo = id => request(id, 'mp4')

export async function listFormats(id) {
	const data = await extract(id)
	return {
		title: data.title || '', author: data.author || '',
		duration: Number(data.duration) || 0,
		thumbnail: data.thumbnail || '',
		formats: (data.formats || [])
			.filter(f => f.url && ((f.type === 'audio') || (f.type === 'video' && f.ext === 'mp4')))
			.map(f => ({ ...f, filesize: 0, title: data.title || '' }))
	}
}

export function downloadFormat(format) {
	if (!format?.url) throw new Error('Invalid format URL')
	return {
		title: format.title || '', author: '', duration: 0, thumbnail: '',
		url: format.url, size: Number(format.filesize) || 0,
		filename: `${format.title || 'youtube'}.${format.ext || 'mp4'}`,
		type: format.type, ext: format.ext, label: format.label
	}
}

export async function search(query) {
	const { videos } = await yts(String(query || '').trim())
	const vid = videos?.[0]
	if (!vid) throw 'Video/Audio Tidak Ditemukan'
	return {
		id: vid.videoId,
		url: vid.url,
		title: vid.title,
		duration: vid.duration.seconds,
		timestamp: vid.duration.timestamp,
		views: vid.views,
		ago: vid.ago,
		author: vid.author?.name || '',
		thumbnail: vid.thumbnail,
		description: vid.description || ''
	}
}

export const sizeLabel = bytes => {
	if (!bytes) return '? MB'
	const mb = bytes / 1024 / 1024
	return `${mb < 1 ? (bytes / 1024).toFixed(0) + ' KB' : mb.toFixed(1) + ' MB'}`
}
