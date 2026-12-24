import axios from 'axios'
import * as cheerio from 'cheerio'
import fs from 'fs'
import path from 'path'
import crypto from 'crypto'

// MediaFire downloader, scrape murni tanpa API pihak ketiga.
// Halaman file MediaFire menanam tautan unduhan langsung di tombol
// unduhnya, jadi cukup ambil halamannya, petik tautan itu beserta
// nama dan ukuran file, lalu unduh isinya.

const LIMIT_BYTES = 500 * 1024 * 1024
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'

const safeName = name => String(name || 'file').replace(/[\\/:*?"<>|]/g, '_').trim() || 'file'

function parseMediafireUrl(input) {
	const found = String(input || '').match(/https?:\/\/[^\s]+/i)?.[0]
	if (!found) return null
	let url
	try { url = new URL(found) } catch { return null }
	if (!/(^|\.)mediafire\.com$/i.test(url.hostname)) return null
	if (!/^\/(file|folder|view)\//i.test(url.pathname)) return null
	return url
}

function nameFromDisposition(disposition) {
	const match = String(disposition || '').match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i)
	if (!match) return ''
	try { return safeName(decodeURIComponent(match[1])) } catch { return safeName(match[1]) }
}

async function openFilePage(url) {
	const res = await axios.get(url.href, {
		headers: { 'User-Agent': BROWSER_UA },
		timeout: 30000,
		maxRedirects: 5
	})
	const html = String(res.data || '')
	const $ = cheerio.load(html)
	if (/^\/(folder)\//i.test(url.pathname)) {
		throw new Error('Itu link folder MediaFire, kirim link file-nya satu-satu.')
	}
	let direct = $('#downloadButton').attr('href')
		|| $('a.input.popsok').attr('href')
		|| $('a[aria-label="Download file"]').attr('href')
		|| ''
	if (!direct || direct.startsWith('javascript:')) {
		direct = html.match(/https?:\/\/download\d+\.mediafire\.com\/[^"'\\s<>]+/i)?.[0] || ''
	}
	if (!direct) {
		throw new Error(/captcha|verify/i.test(html)
			? 'MediaFire minta verifikasi captcha, coba lagi nanti.'
			: 'Tombol unduh tidak ketemu, file mungkin sudah dihapus atau link-nya salah.')
	}
	const labelName = $('.dl-btn-label').attr('title') || $('.filename').first().text()
	const pathName = decodeURIComponent(url.pathname.split('/').filter(Boolean)[2] || '')
	const bodyText = $('body').text().replace(/\s+/g, ' ')
	const sizeLabel = $('.details li').filter((_, el) => /file size/i.test($(el).text()))
		.find('span').first().text().trim()
		|| bodyText.match(/File size:\s*([\d.,]+\s*[KMGT]?B)/i)?.[1]
		|| ''
	return {
		direct: new URL(direct.replace(/&amp;/g, '&'), url.origin).href,
		fileName: safeName(labelName || pathName || 'file'),
		sizeLabel
	}
}

export async function mediafireDl(input) {
	const url = parseMediafireUrl(input)
	if (!url) throw new Error('Link MediaFire tidak valid.')
	const page = await openFilePage(url)
	const res = await axios.get(page.direct, {
		headers: { 'User-Agent': BROWSER_UA, Referer: url.href },
		responseType: 'stream',
		timeout: 1800000,
		maxRedirects: 5
	})
	const mimetype = String(res.headers['content-type'] || '').split(';')[0].trim()
	if (mimetype.includes('text/html')) {
		res.data.destroy()
		throw new Error('Server mengembalikan halaman web, bukan file.')
	}
	const declared = Number(res.headers['content-length']) || 0
	if (declared > LIMIT_BYTES) {
		res.data.destroy()
		throw new Error('File melebihi batas 500 MB untuk dikirim lewat WhatsApp.')
	}
	let fileName = page.fileName
	const headerName = nameFromDisposition(res.headers['content-disposition'])
	if (headerName && !/\.[A-Za-z0-9]{2,5}$/.test(fileName)) fileName = headerName
	// File besar di-stream ke disk, bukan ditahan di RAM.
	fs.mkdirSync('./tmp', { recursive: true })
	const filePath = path.join('./tmp', `mediafire-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`)
	let size = 0
	try {
		await new Promise((resolve, reject) => {
			const out = fs.createWriteStream(filePath)
			res.data.on('data', chunk => {
				size += chunk.length
				if (size > LIMIT_BYTES) {
					res.data.destroy()
					out.destroy()
					reject(new Error('File melebihi batas 500 MB untuk dikirim lewat WhatsApp.'))
				}
			})
			res.data.on('error', reject)
			out.on('error', reject)
			out.on('finish', resolve)
			res.data.pipe(out)
		})
	} catch (error) {
		try { fs.unlinkSync(filePath) } catch {}
		throw error
	}
	if (!size) {
		try { fs.unlinkSync(filePath) } catch {}
		throw new Error('File yang diterima kosong.')
	}
	return { filePath, size, mimetype: mimetype || 'application/octet-stream', fileName, sizeLabel: page.sizeLabel }
}

let handler = async (m, { conn, text, usedPrefix, command }) => {
	if (!text) return m.reply(`Kirim link MediaFire-nya, maksimal 500 MB.\nContoh: ${usedPrefix}${command} https://www.mediafire.com/file/xxxxxx/namafile.zip/file`)
	if (!parseMediafireUrl(text)) return m.reply('Link itu bukan link MediaFire yang valid.')
	await conn.sendMessage(m.chat, { react: { text: '🕑', key: m.key } })
	let file
	try {
		file = await mediafireDl(text)
		const sizeMb = (file.size / 1024 / 1024).toFixed(2)
		await conn.sendMessage(m.chat, {
			document: { url: file.filePath },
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
		return m.reply(`Gagal mengunduh dari MediaFire: ${detail}`)
	} finally {
		if (file?.filePath) try { fs.unlinkSync(file.filePath) } catch {}
	}
}
handler.help = ['mediafire <url>']
handler.tags = ['downloader']
handler.command = /^(mediafire|mfdl)$/i
export default handler
