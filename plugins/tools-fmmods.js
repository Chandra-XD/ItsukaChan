import axios from 'axios'
import * as cheerio from 'cheerio'

// FMMods: ambil daftar mod terbaru dari fmmods.com beserta link
// download-nya. Situsnya sekarang WordPress, link download di
// halaman postingan disimpan ter-encode base64 di parameter dl.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const BASE = 'https://fmmods.com'
const SKIP = new Set(['ccpa', 'dmca', 'privacy-policy', 'terms-of-use', 'feed', 'category', 'wp-json', 'wp-admin', 'wp-login.php'])

async function getHtml(url) {
	const { data } = await axios.get(url, {
		timeout: 30000,
		headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' },
	})
	return String(data)
}

function postLinks(html) {
	const $ = cheerio.load(html)
	const links = []
	const seen = new Set()
	const push = href => {
		if (!href) return
		let u
		try { u = new URL(href, BASE) } catch { return }
		if (u.hostname !== 'fmmods.com') return
		const parts = u.pathname.split('/').filter(Boolean)
		if (parts.length !== 1 || SKIP.has(parts[0])) return
		const link = `${BASE}/${parts[0]}/`
		if (seen.has(link)) return
		seen.add(link)
		links.push(link)
	}
	$('article a[href]').each((_, el) => push($(el).attr('href')))
	if (!links.length) $('a[href]').each((_, el) => push($(el).attr('href')))
	return links.slice(0, 5)
}

function downloadLinks(html) {
	const links = []
	const seen = new Set()
	const push = link => {
		if (!link || seen.has(link)) return
		seen.add(link)
		links.push(link)
	}
	for (const m of html.matchAll(/download-center\/\?dl=([A-Za-z0-9+/=]+)/g)) {
		try {
			const decoded = Buffer.from(m[1], 'base64').toString('utf8').trim()
			if (/^https?:\/\//i.test(decoded)) push(decoded)
		} catch {}
	}
	const $ = cheerio.load(html)
	$('a[href]').each((_, el) => {
		const href = $(el).attr('href') || ''
		if (/mega\.nz|mediafire\.com|\.apk(\?|$)/i.test(href)) push(href)
	})
	return links
}

function infoTable(html) {
	const $ = cheerio.load(html)
	const info = {}
	$('tr').each((_, tr) => {
		const cells = $(tr).find('th, td')
		if (cells.length < 2) return
		const key = $(cells[0]).text().trim().toLowerCase()
		const value = $(cells[1]).text().trim()
		if (key && value && !info[key]) info[key] = value
	})
	return info
}

async function latestMods() {
	const home = await getHtml(BASE + '/')
	const posts = postLinks(home)
	const mods = []
	for (const link of posts) {
		try {
			const html = await getHtml(link)
			const $ = cheerio.load(html)
			const title = $('h1').first().text().trim() ||
				$('title').text().replace(/\s*[–-]\s*FMMODS\s*$/i, '').trim()
			const info = infoTable(html)
			mods.push({
				title: title || link,
				name: info.name || '',
				version: info.version || '',
				size: info.size || '',
				updated: info['updated on'] || info.updated || '',
				page: link,
				downloads: downloadLinks(html),
			})
		} catch {}
	}
	return mods
}

let handler = async (m, { conn }) => {
	await conn.sendMessage(m.chat, { react: { text: '🕑', key: m.key } })
	try {
		const mods = await latestMods()
		if (!mods.length) throw new Error('daftar mod kosong')
		const text = mods.map(mod => {
			const lines = [`*${mod.title}*`]
			if (mod.name && mod.name !== mod.title) lines.push(`Name: ${mod.name}`)
			if (mod.version) lines.push(`Version: ${mod.version}`)
			if (mod.size) lines.push(`Size: ${mod.size}`)
			if (mod.updated) lines.push(`Updated: ${mod.updated}`)
			if (mod.downloads.length) {
				for (const link of mod.downloads) lines.push(`Download: ${link}`)
			} else {
				lines.push(`Download: ${mod.page}`)
			}
			return lines.join('\n')
		}).join('\n\n')
		await conn.reply(m.chat, text, m)
		await conn.sendMessage(m.chat, { react: { text: '✅', key: m.key } })
	} catch (e) {
		await conn.sendMessage(m.chat, { react: { text: '❌', key: m.key } })
		await conn.reply(m.chat, 'Gagal mengambil daftar mod dari fmmods.com, coba lagi sebentar lagi.', m)
	}
}
handler.help = ['fmmods']
handler.tags = ['tools']
handler.command = /^(fmmods)$/i
export default handler
