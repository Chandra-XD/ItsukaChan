import axios from 'axios'
import tiktokHandler from './downloader-tiktok.js'
import instagramHandler from './downloader-ig.js'
import facebookHandler from './downloader-facebook.js'
import twitterHandler from './downloader-twitter.js'
import pinterestHandler from './downloader-pinterest.js'
import youtubeHandler from './downloader-ytv.js'
import spotifyHandler from './downloader-spotify.js'
import soundcloudHandler from './downloader-soundcloud.js'
import sfileHandler from './downloader-sfile.js'
import mediafireHandler from './downloader-mediafire.js'
import megaHandler from './downloader-mega.js'
import gdriveHandler from './downloader-gdrive.js'
import gitHandler from './downloader-git.js'

// AIO downloader: satu command untuk semua link.
// Jenis link dikenali dari hostname-nya, lalu pekerjaannya diteruskan
// ke plugin downloader yang memang menangani situs itu, jadi logika
// unduhnya tidak diduplikasi di sini. Link yang tidak dikenal dicoba
// diunduh langsung sebagai file.

const LIMIT_BYTES = 100 * 1024 * 1024
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'

const ROUTES = [
	{ name: 'TikTok', command: 'tiktok', handler: tiktokHandler, test: host => /(^|\.)tiktok\.com$/i.test(host) },
	{ name: 'Instagram', command: 'instagram', handler: instagramHandler, test: host => /(^|\.)instagram\.com$/i.test(host) },
	{ name: 'Facebook', command: 'facebook', handler: facebookHandler, test: host => /(^|\.)facebook\.com$/i.test(host) || host === 'fb.watch' },
	{ name: 'X/Twitter', command: 'twitter', handler: twitterHandler, test: host => /(^|\.)(x|twitter)\.com$/i.test(host) },
	{ name: 'Pinterest', command: 'pinterest', handler: pinterestHandler, test: host => /(^|\.)pinterest\.[a-z.]+$/i.test(host) || host === 'pin.it' },
	{ name: 'YouTube', command: 'ytv', handler: youtubeHandler, test: host => /(^|\.)youtube\.com$/i.test(host) || host === 'youtu.be' },
	{ name: 'Spotify', command: 'spotify', handler: spotifyHandler, test: host => /(^|\.)spotify\.com$/i.test(host) || host === 'spoti.fi' },
	{ name: 'SoundCloud', command: 'soundcloud', handler: soundcloudHandler, test: host => /(^|\.)soundcloud\.com$/i.test(host) },
	{ name: 'Sfile', command: 'sfile', handler: sfileHandler, test: host => /(^|\.)sfile\.[a-z.]+$/i.test(host) },
	{ name: 'MediaFire', command: 'mediafire', handler: mediafireHandler, test: host => /(^|\.)mediafire\.com$/i.test(host) },
	{ name: 'Mega', command: 'mega', handler: megaHandler, test: host => /(^|\.)mega\.(nz|co\.nz)$/i.test(host) },
	{ name: 'Google Drive', command: 'gdrive', handler: gdriveHandler, test: host => host === 'drive.google.com' || host === 'docs.google.com' },
	{ name: 'GitHub', command: 'gitclone', handler: gitHandler, test: host => host === 'github.com' }
]

export function detectRoute(input) {
	const found = String(input || '').match(/https?:\/\/[^\s]+/i)?.[0]
	if (!found) return null
	let url
	try { url = new URL(found) } catch { return null }
	const route = ROUTES.find(item => item.test(url.hostname))
	return route ? { ...route, url: found } : { name: 'file langsung', command: 'aio', handler: null, url: found }
}

const safeName = name => String(name || 'file').replace(/[\\/:*?"<>|]/g, '_').trim() || 'file'

function nameFromDisposition(disposition) {
	const match = String(disposition || '').match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i)
	if (!match) return ''
	try { return safeName(decodeURIComponent(match[1])) } catch { return safeName(match[1]) }
}

async function downloadDirect(m, conn, link) {
	const res = await axios.get(link, {
		headers: { 'User-Agent': BROWSER_UA },
		responseType: 'arraybuffer',
		timeout: 300000,
		maxRedirects: 5,
		maxContentLength: LIMIT_BYTES,
		maxBodyLength: LIMIT_BYTES
	})
	const mimetype = String(res.headers['content-type'] || '').split(';')[0].trim()
	const buffer = Buffer.from(res.data)
	if (mimetype.includes('text/html')) {
		throw new Error('Link itu halaman web dan situsnya belum didukung AIO.')
	}
	if (!buffer.length) throw new Error('File yang diterima kosong.')
	if (buffer.length > LIMIT_BYTES) throw new Error('File melebihi batas 100 MB untuk dikirim lewat WhatsApp.')
	const finalUrl = res.request?.res?.responseUrl || link
	const pathName = decodeURIComponent(new URL(finalUrl).pathname.split('/').filter(Boolean).pop() || '')
	const fileName = nameFromDisposition(res.headers['content-disposition']) || safeName(pathName)
	const sizeMb = (buffer.length / 1024 / 1024).toFixed(2)
	await conn.sendMessage(m.chat, {
		document: buffer,
		fileName,
		mimetype: mimetype || 'application/octet-stream',
		caption: `*${fileName}*\nUkuran: ${sizeMb} MB`
	}, { quoted: m })
}

let handler = async (m, extra) => {
	const { conn, text, usedPrefix, command } = extra
	if (!text) {
		return m.reply(
			'Kirim link apa saja, nanti dikenali sendiri.\n' +
			`Contoh: ${usedPrefix}${command} https://vt.tiktok.com/xxxxxxx\n` +
			'Didukung: TikTok, Instagram, Facebook, X, Pinterest, YouTube, Spotify, SoundCloud, Sfile, MediaFire, Mega, Google Drive, GitHub, dan link file langsung.'
		)
	}
	const route = detectRoute(text)
	if (!route) return m.reply('Itu bukan link yang valid.')
	if (!route.handler) {
		await conn.sendMessage(m.chat, { react: { text: '🕑', key: m.key } })
		try {
			await downloadDirect(m, conn, route.url)
			await conn.sendMessage(m.chat, { react: { text: '✅', key: m.key } })
		} catch (error) {
			await conn.sendMessage(m.chat, { react: { text: '❌', key: m.key } })
			return m.reply(`Gagal mengunduh file langsung: ${error.message || error}`)
		}
		return
	}
	return route.handler(m, {
		...extra,
		text: route.url,
		args: [route.url],
		command: route.command
	})
}
handler.help = ['aio <url>']
handler.tags = ['downloader']
handler.command = /^(aio|alldl)$/i
export default handler
