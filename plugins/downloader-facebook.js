import axios from 'axios'
import * as cheerio from 'cheerio'

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const FB_HOST = /^(?:[a-z0-9-]+\.)*(?:facebook\.com|fb\.watch|fb\.me)$/i
const IMAGE_EXT = /\.(?:jpe?g|png|webp|gif)(?:\?|$)/i

const sanitize = s => String(s || '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim()

function normalize(url) {
	let raw = String(url || '').trim()
	if (!raw) throw 'Input URL'
	if (!/^https?:\/\//i.test(raw)) raw = 'https://' + raw.replace(/^\/+/, '')
	let u
	try { u = new URL(raw) } catch { throw 'Invalid *URL*' }
	if (!FB_HOST.test(u.hostname)) throw 'Invalid *URL* (only Facebook links)'
	if (/^\/(?:share|sharer|dialog|login)\b/i.test(u.pathname)) u.searchParams.delete('t')
	return u.toString()
}

// Sumber 1: API ammaricano (paling cepat, tapi bergantung pihak ketiga)
async function viaAmmaricano(url) {
	const { data } = await axios.get('https://api.ammaricano.my.id/api/download/facebook', {
		params: { url }, timeout: 30000,
		headers: { 'user-agent': UA, accept: 'application/json' }
	})
	if (!data?.success) throw data?.message || 'Ammaricano: no result'
	const r = data.result || {}
	const videos = [r.hd, r.sd].filter(Boolean)
	const images = (r.thumbnail ? [r.thumbnail] : []).filter(v => IMAGE_EXT.test(v) || /scontent|fbcdn/.test(v))
	if (!videos.length && !images.length) throw 'No media found'
	return { title: sanitize(r.title), videos: [...new Set(videos)], images: [...new Set(images)] }
}

// Sumber 2: scrape HTML expertsphp, label tombol nentuin HD / SD / foto
async function viaExpertsPhp(url) {
	const { data } = await axios.post('https://www.expertsphp.com/download.php', new URLSearchParams({ url }).toString(), {
		timeout: 30000,
		headers: {
			'user-agent': UA,
			'content-type': 'application/x-www-form-urlencoded',
			origin: 'https://www.expertsphp.com',
			referer: 'https://www.expertsphp.com/facebook-video-downloader.html'
		}
	})
	const $ = cheerio.load(data)
	const videos = [], images = []
	$('a[href*="fbcdn"], a[href*="scontent"]').each((_, el) => {
		const href = $(el).attr('href')?.replace(/&amp;/g, '&')
		if (!href) return
		const label = $(el).text().toLowerCase()
		if (IMAGE_EXT.test(href) || label.includes('image')) images.push(href)
		else videos.push({ url: href, hd: label.includes('hd') })
	})
	const found = videos.length || images.length
	if (!found) throw 'ExpertsPHP: no media found'
	const title = sanitize($('title').text() || '')
	return {
		title: /online image downloader/i.test(title) ? '' : title,
		videos: [...new Set(videos.sort((a, b) => b.hd - a.hd).map(v => v.url))],
		images: [...new Set(images)]
	}
}

async function extract(url) {
	const errors = []
	for (const fn of [viaAmmaricano, viaExpertsPhp]) {
		try {
			const data = await fn(url)
			if (data.videos.length || data.images.length) return data
			errors.push(`${fn.name}: empty`)
		} catch (e) {
			errors.push(`${fn.name}: ${e.message || e}`)
		}
	}
	throw `Failed to extract media\n${errors.join('\n')}`
}

let handler = async (m, { conn, args }) => {
	if (!args[0]) throw `Input *URL*`
	const url = normalize(args[0])
	await conn.sendMessage(m.chat, { react: { text: '🕑', key: m.key } })

	let res
	try { res = await extract(url) }
	catch (e) {
		await conn.sendMessage(m.chat, { react: { text: '❌', key: m.key } })
		return m.reply(typeof e === 'string' ? e : `Error: ${e.message}`)
	}

	const sd = /-sd$/i.test(args[1] || '')
	const pick = sd && res.videos.length > 1 ? res.videos[res.videos.length - 1] : res.videos[0]
	let caption = res.title ? `*${res.title}*` : ''
	if (res.videos.length > 1 && !sd) caption += `${caption ? '\n\n' : ''}_Tambah *-sd* di belakang URL untuk kualitas ringan._`
	if (res.videos.length) {
		await conn.sendMessage(m.chat, { video: { url: pick }, caption }, { quoted: m })
	} else if (res.images.length) {
		for (const [i, img] of res.images.entries()) {
			await conn.sendMessage(m.chat, { image: { url: img }, caption: i === 0 ? caption : '' }, { quoted: m })
		}
	}
	await conn.sendMessage(m.chat, { react: { text: '✅', key: m.key } })
}

handler.help = ['facebook'].map(v => v + ' <url>')
handler.tags = ['downloader']
handler.alias = ['fb', 'fbdl', 'facebookdl']
handler.command = /^((facebook|fb)(dl)?)$/i

export default handler
export { extract as facebookDl }
