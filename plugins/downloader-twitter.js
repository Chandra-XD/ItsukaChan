import axios from 'axios'

// Downloader X/Twitter murni scrape langsung ke endpoint embed
// resmi X (syndication), tanpa API pihak ketiga.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const X_HOST = /^(?:[a-z0-9-]+\.)*(?:x\.com|twitter\.com)$/i

function statusId(url) {
	let raw = String(url || '').trim()
	if (!raw) throw 'Input *URL*'
	if (/^\d+$/.test(raw)) return raw
	if (!/^https?:\/\//i.test(raw)) raw = 'https://' + raw.replace(/^\/+/, '')
	let u
	try { u = new URL(raw) } catch { throw 'Invalid *URL*' }
	if (!X_HOST.test(u.hostname)) throw 'Invalid *URL* (only X / Twitter links)'
	const id = (u.pathname.match(/\/status(?:es)?\/(\d+)/i) || [])[1]
	if (!id) throw 'Invalid *URL* (only status links)'
	return id
}

// Token + parameter turunan id yang diminta endpoint embed X.
function getToken(id) {
	return ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '')
}

function getSignature(id) {
	let seed = 9
	for (const c of id) seed = Math.imul(seed ^ c.charCodeAt(0), 9 ** 9)
	seed ^= seed >>> 9
	const rand = () => {
		let h = (seed += 0x6d2b79f5)
		h = Math.imul(h ^ (h >>> 15), h | 1)
		h ^= h + Math.imul(h ^ (h >>> 7), h | 61)
		return ((h ^ (h >>> 14)) >>> 0) / 2 ** 32
	}
	const byte = () => Math.floor(rand() * 256)
	const range = (lo, hi) => Number(((byte() * (hi - lo)) / 255 + lo).toFixed(2))
	const params = {}
	for (let i = 0; i < range(4, 10); i++) {
		const name = rand().toString(36).slice(2, 8)
		const digits = String(Number(id) * byte()).slice(-range(7, 15)).split('e')[0] || '-1'
		const reversed = [...digits].reverse().join('').replace(/0/g, '')
		params[name] = (Number(reversed) * Math.PI).toString(36).replace('.', '8')
	}
	return params
}

async function extract(rawUrl) {
	const id = statusId(rawUrl)
	const url = new URL('https://cdn.syndication.twimg.com/tweet-result')
	url.searchParams.set('id', id)
	url.searchParams.set('lang', 'en')
	url.searchParams.set('token', getToken(id))
	for (const [name, value] of Object.entries(getSignature(id))) url.searchParams.set(name, value)

	const { data } = await axios.get(url.toString(), {
		timeout: 30000,
		headers: { 'user-agent': UA, origin: 'https://platform.twitter.com' }
	})
	if (!data || data.__typename !== 'Tweet') throw 'Failed to extract media (post private / tidak ditemukan?)'

	const videos = [], images = []
	for (const media of data.mediaDetails || []) {
		if (media.type === 'photo' && media.media_url_https) {
			images.push(`${media.media_url_https}?name=orig`)
		} else if (media.video_info?.variants?.length) {
			const mp4 = media.video_info.variants
				.filter(v => v.content_type === 'video/mp4')
				.sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))
				.map(v => v.url)
			if (mp4.length) videos.push(mp4)
		}
	}
	if (!videos.length && !images.length) throw 'No media found in this post'
	const text = String(data.text || '').replace(/\s*https:\/\/t\.co\/\w+\s*$/i, '').trim()
	return { title: text, author: data.user?.screen_name || '', videos, images }
}

let handler = async (m, { conn, args }) => {
	if (!args[0]) throw `Input *URL*`
	statusId(args[0])
	await conn.sendMessage(m.chat, { react: { text: '🕑', key: m.key } })

	let res
	try { res = await extract(args[0]) }
	catch (e) {
		await conn.sendMessage(m.chat, { react: { text: '❌', key: m.key } })
		return m.reply(typeof e === 'string' ? e : `Error: ${e.message}`)
	}

	const sd = /-sd$/i.test(args[1] || '')
	let caption = res.title ? `*${res.title}*` : ''
	if (res.author) caption += `${caption ? '\n\n' : ''}@${res.author}`
	let first = true
	for (const variants of res.videos) {
		const pick = sd && variants.length > 1 ? variants[variants.length - 1] : variants[0]
		let cap = first ? caption : ''
		if (variants.length > 1 && !sd && first) cap += `${cap ? '\n\n' : ''}_Tambah *-sd* di belakang URL untuk kualitas ringan._`
		await conn.sendMessage(m.chat, { video: { url: pick }, caption: cap }, { quoted: m })
		first = false
	}
	for (const img of res.images) {
		await conn.sendMessage(m.chat, { image: { url: img }, caption: first ? caption : '' }, { quoted: m })
		first = false
	}
	await conn.sendMessage(m.chat, { react: { text: '✅', key: m.key } })
}

handler.help = ['twitter'].map(v => v + ' <url>')
handler.tags = ['downloader']
handler.alias = ['twt', 'twtdl', 'twitter', 'twitterdl', 'x', 'xdl']
handler.command = /^((twt|twitter|x)(dl)?)$/i

export default handler
export { extract as twitterDl }
