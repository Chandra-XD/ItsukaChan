import axios from 'axios'
import crypto from 'node:crypto'
import yts from 'yt-search'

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

async function getAudioUrl(info, quality = '128') {
	const { data } = await axios.post(`https://${info.cdn}/download`, {
		downloadType: 'audio', quality: String(quality), key: info.key
	}, { ...axiosConfig, headers: { ...axiosConfig.headers, 'content-type': 'application/json' } })
	if (!data?.status || !data.data?.downloadUrl) throw new Error(data?.message || 'SaveTube audio download link unavailable')
	return data.data.downloadUrl
}

function getVideoFormats(info) {
	return (info.video_formats || [])
		.filter(f => f?.url && Number(f.quality) > 0)
		.map(f => ({
			url: f.url, quality: Number(f.quality), label: f.label || `${f.quality}p`,
			ext: 'mp4', type: 'video', size: Number(f.size) || 0, title: info.title || info.id
		}))
		.sort((a, b) => b.quality - a.quality)
}

export async function downloadAudio(input, quality = '128') {
	const id = parseId(input) || (VIDEO_ID.test(String(input)) ? String(input) : null)
	if (!id) throw new Error('Invalid YouTube URL')
	const info = await fetchInfo(`https://www.youtube.com/watch?v=${id}`)
	const url = await getAudioUrl(info, quality)
	return {
		title: info.title || id, author: '', duration: Number(info.duration) || 0,
		thumbnail: info.thumbnail || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
		description: '', views: 0, url, size: 0, type: 'audio', label: `MP3 ${quality}kbps`,
		filename: `${info.title || id}.mp3`
	}
}

export async function downloadVideo(input, preferredQuality = 720) {
	const id = parseId(input) || (VIDEO_ID.test(String(input)) ? String(input) : null)
	if (!id) throw new Error('Invalid YouTube URL')
	const info = await fetchInfo(`https://www.youtube.com/watch?v=${id}`)
	const formats = getVideoFormats(info)
	if (!formats.length) throw new Error('SaveTube returned no direct MP4 formats')
	const format = formats.find(f => f.quality === Number(preferredQuality)) || formats[0]
	return {
		title: info.title || id, author: '', duration: Number(info.duration) || 0,
		thumbnail: info.thumbnail || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
		description: '', views: 0, ...format, filename: `${info.title || id}.mp4`
	}
}

export async function listFormats(input) {
	const id = parseId(input) || (VIDEO_ID.test(String(input)) ? String(input) : null)
	if (!id) throw new Error('Invalid YouTube URL')
	const info = await fetchInfo(`https://www.youtube.com/watch?v=${id}`)
	const videos = getVideoFormats(info)
	const audio = {
		url: await getAudioUrl(info, '128'), quality: 128, label: 'MP3 128kbps',
		ext: 'mp3', type: 'audio', size: 0, title: info.title || id
	}
	return {
		title: info.title || id, author: '', duration: Number(info.duration) || 0,
		thumbnail: info.thumbnail || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
		formats: [...videos, audio]
	}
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
