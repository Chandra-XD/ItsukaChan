import axios from 'axios'

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'

let handler = async (m, { conn, args, usedPrefix: _p, command }) => {
	if (!args[0]) throw 'Input URL'
	if (!/(?:https?:\/\/)?(?:www\.|vm\.|vt\.|t\.)?tiktok\.com\/[^\s&]+/i.test(args[0])) throw 'Invalid URL'
	await conn.sendMessage(m.chat, { react: { text: '🕑', key: m.key } })
	let data = await tiktokDl(args[0])
	let audioOnly = args.slice(1).some(v => /^-?audio$/i.test(v))
	if (audioOnly) {
		let music = data.music_info?.play || abs(data.music)
		if (!music) throw 'Audio tidak tersedia untuk video ini'
		await conn.sendMessage(m.chat, { audio: { url: music }, mimetype: 'audio/mpeg', fileName: `${data.music_info?.title || 'tiktok-audio'}.mp3` }, { quoted: m })
	} else if (data?.images?.length) {
		for (let x = 0; x < data.images.length; x++) {
			let capt = x == 0 ? data.title : ''
			await conn.sendMessage(m.chat, { image: { url: data.images[x] }, caption: capt }, { quoted: m })
		}
		if (data.music) {
			await conn.sendMessage(m.chat, { audio: { url: data.music_info?.play || abs(data.music) }, mimetype: 'audio/mpeg' }, { quoted: m }).catch(() => {})
		}
	} else {
		let hd = /-?hd$/i.test(args[1] || '')
		let vid = abs(hd && data.hdplay ? data.hdplay : data.play)
		let desc = `${formatK(data.digg_count)} Likes, ${formatK(data.comment_count)} Comments. TikTok video from ${data.author?.nickname || '-'} (@${data.author?.unique_id || '-'}): "${data.title || ''}". ${data.music_info?.title || ''}.`
		let buttons = [{ buttonText: { displayText: 'Audio' }, buttonId: `${_p + command} ${args[0]} -audio` }]
		if (!hd && data.hdplay) buttons.push({ buttonText: { displayText: 'HD Quality' }, buttonId: `${_p + command} ${args[0]} -hd` })
		await conn.sendMessage(m.chat, { video: { url: vid }, caption: desc, buttons }, { quoted: m })
	}
	await conn.sendMessage(m.chat, { react: { text: '✅', key: m.key } })
}
handler.help = ['tiktok'].map(v => v + ' <url>')
handler.tags = ['downloader']
handler.command = /^(tt|tiktok)(dl|nowm)?$/i

export default handler

function abs(path) {
	if (!path) return path
	return /^https?:\/\//i.test(path) ? path : `https://www.tikwm.com${path}`
}

function formatK(num) {
	return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(num || 0)
}

export async function tiktokDl(url) {
	let res = await axios.post('https://www.tikwm.com/api/', new URLSearchParams({
		url, count: 12, cursor: 0, web: 1, hd: 1
	}), {
		headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded' },
		timeout: 30000
	})
	let { code, msg, data } = res.data || {}
	if (code !== 0 || !data) throw msg || 'Gagal mengambil video TikTok'
	return data
}
