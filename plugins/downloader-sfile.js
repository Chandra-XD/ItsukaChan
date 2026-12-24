import axios from 'axios'
import * as cheerio from 'cheerio'

// Sfile downloader.
// Alurnya dua tahap: halaman file memberi tombol menuju halaman
// perantara (kadang dengan waktu tunggu), lalu halaman perantara
// menanam tautan unduhan langsung di script-nya. Cookie dari tahap
// pertama harus dibawa ke tahap berikutnya.

const LIMIT_BYTES = 100 * 1024 * 1024
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'

const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const safeName = name => String(name || 'file').replace(/[\\/:*?"<>|]/g, '_').trim() || 'file'

function parseSfileUrl(input) {
	const found = String(input || '').match(/https?:\/\/[^\s]+/i)?.[0]
	if (!found) return null
	let url
	try { url = new URL(found) } catch { return null }
	if (!/(^|\.)sfile\.[a-z.]+$/i.test(url.hostname)) return null
	if (!/^\/[A-Za-z0-9]+/.test(url.pathname)) return null
	return url
}

async function openFilePage(url) {
	const res = await axios.get(url.href, {
		headers: { 'User-Agent': BROWSER_UA },
		timeout: 30000,
		maxRedirects: 5
	})
	const cookies = (res.headers['set-cookie'] || [])
		.map(value => value.split(';')[0])
		.join('; ')
	const $ = cheerio.load(String(res.data || ''))
	const button = $('[data-dw-url]').first()
	const target = button.attr('data-dw-url') || $('#download').attr('href') || $('a.dbtn').attr('href')
	if (!target || target.startsWith('javascript:')) {
		throw new Error('Tombol unduh tidak ketemu, file mungkin sudah dihapus.')
	}
	const bodyText = $('body').text().replace(/\s+/g, ' ')
	const titleName = $('title').text().replace(/\s*-\s*Sfile.*$/i, '').trim()
	const namedInBody = bodyText.match(/Download\s+(.+?\.[A-Za-z0-9]{2,5})[,.]/)?.[1]
	const sizeLabel = bodyText.match(/(?:Ukuran|Size):\s*([\d.,]+\s*[KMGT]?B)/i)?.[1] || ''
	return {
		cookies,
		nextUrl: new URL(target, url.origin).href,
		waitSeconds: Math.min(Math.max(parseInt(button.attr('data-wait-seconds')) || 0, 0), 60),
		fileName: safeName(namedInBody || titleName || 'file'),
		sizeLabel
	}
}

function pickDirectLink(html) {
	const links = [...String(html).matchAll(/https?:\\?\/\\?\/[^"'\s<>]+/g)]
		.map(match => match[0].replace(/\\\//g, '/').replace(/&amp;/g, '&'))
	return links.find(link => /download\d*\.[^/]+\/downloadfile\//i.test(link))
		|| links.find(link => /\/download\/\d+\/\d+\//.test(link) && link.includes('k='))
		|| null
}

function nameFromDisposition(disposition) {
	const match = String(disposition || '').match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i)
	if (!match) return ''
	try { return safeName(decodeURIComponent(match[1])) } catch { return safeName(match[1]) }
}

async function fetchThroughGate(url, page) {
	if (page.waitSeconds > 0) await pause(page.waitSeconds * 1000)
	const headers = {
		'User-Agent': BROWSER_UA,
		Referer: url.href,
		...(page.cookies ? { Cookie: page.cookies } : {})
	}
	const gate = await axios.get(page.nextUrl, { headers, timeout: 30000, maxRedirects: 5 })
	const direct = pickDirectLink(gate.data)
	if (!direct) {
		throw new Error(/expired/i.test(String(gate.data))
			? 'Tautan unduhnya kedaluwarsa, coba lagi.'
			: 'Tautan file asli tidak ketemu di halaman perantara.')
	}
	const res = await axios.get(direct, {
		headers: { ...headers, Referer: page.nextUrl },
		responseType: 'arraybuffer',
		timeout: 300000,
		maxContentLength: LIMIT_BYTES,
		maxBodyLength: LIMIT_BYTES
	})
	const mimetype = String(res.headers['content-type'] || '').split(';')[0].trim()
	const buffer = Buffer.from(res.data)
	if (mimetype.includes('text/html')) throw new Error('Server mengembalikan halaman web, bukan file.')
	if (!buffer.length) throw new Error('File yang diterima kosong.')
	if (buffer.length > LIMIT_BYTES) throw new Error('File melebihi batas 100 MB untuk dikirim lewat WhatsApp.')
	let fileName = page.fileName
	const headerName = nameFromDisposition(res.headers['content-disposition'])
	if (headerName && !/\.[A-Za-z0-9]{2,5}$/.test(fileName)) fileName = headerName
	return { buffer, mimetype: mimetype || 'application/octet-stream', fileName, sizeLabel: page.sizeLabel }
}

export async function sfileDl(input) {
	const url = parseSfileUrl(input)
	if (!url) throw new Error('Link Sfile tidak valid.')
	let page = await openFilePage(url)
	try {
		return await fetchThroughGate(url, page)
	} catch (error) {
		if (/melebihi batas/i.test(error.message)) throw error
		// Tautan perantara cepat basi, satu kali ulangi dari halaman file.
		page = await openFilePage(url)
		return fetchThroughGate(url, page)
	}
}

let handler = async (m, { conn, text, usedPrefix, command }) => {
	if (!text) return m.reply(`Kirim link Sfile-nya.\nContoh: ${usedPrefix}${command} https://sfile.co/xxxxxxx`)
	if (!parseSfileUrl(text)) return m.reply('Link itu bukan link Sfile yang valid.')
	await conn.sendMessage(m.chat, { react: { text: '🕑', key: m.key } })
	try {
		const file = await sfileDl(text)
		const sizeMb = (file.buffer.length / 1024 / 1024).toFixed(2)
		await conn.sendMessage(m.chat, {
			document: file.buffer,
			fileName: file.fileName,
			mimetype: file.mimetype,
			caption: `*${file.fileName}*\nUkuran: ${file.sizeLabel || sizeMb + ' MB'}`
		}, { quoted: m })
		await conn.sendMessage(m.chat, { react: { text: '✅', key: m.key } })
	} catch (error) {
		await conn.sendMessage(m.chat, { react: { text: '❌', key: m.key } })
		const detail = error.code === 'ERR_BAD_REQUEST'
			? 'Link tidak bisa diakses, file mungkin sudah dihapus.'
			: (error.message || String(error))
		return m.reply(`Gagal mengunduh dari Sfile: ${detail}`)
	}
}
handler.help = ['sfile <url>']
handler.tags = ['downloader']
handler.command = /^(sfile|sfiledl)$/i
export default handler
