import { Sticker } from 'wa-sticker-formatter'
import sharp from 'sharp'

// qc/quotly dibuat lokal pakai SVG + sharp. Dulu gambarnya diambil dari
// API quote di Hugging Face, tapi space-nya sudah mati dan balasannya
// HTML, jadi plugin crash baca result.image yang kosong.

const NAME_COLORS = ['#53bdeb', '#ff7a59', '#ffd166', '#06d6a0', '#ef476f', '#c77dff', '#4cc9f0', '#f72585']
const FONT = 'DejaVu Sans, Arial, sans-serif'

function escapeXml(text) {
	return String(text)
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&apos;')
}

// Perkiraan lebar teks DejaVu Sans, cukup buat wrap baris bubble.
function textWidth(text, fontSize) {
	let width = 0
	for (const ch of text) {
		if (ch === ' ') width += fontSize * 0.3
		else if ('ilj.,:;!|\''.includes(ch)) width += fontSize * 0.28
		else if ('mwMW@'.includes(ch)) width += fontSize * 0.92
		else if (ch >= 'A' && ch <= 'Z') width += fontSize * 0.68
		else width += fontSize * 0.55
	}
	return width
}

function wrapText(text, fontSize, maxWidth, maxLines) {
	const lines = []
	for (const paragraph of String(text).split('\n')) {
		let line = ''
		for (let word of paragraph.split(/\s+/).filter(Boolean)) {
			while (textWidth(word, fontSize) > maxWidth && word.length > 1) {
				const cut = Math.max(1, Math.floor(word.length * maxWidth / textWidth(word, fontSize)))
				if (line) lines.push(line)
				lines.push(word.slice(0, cut))
				word = word.slice(cut)
				line = ''
			}
			if (!line) line = word
			else if (textWidth(line + ' ' + word, fontSize) <= maxWidth) line += ' ' + word
			else {
				lines.push(line)
				line = word
			}
		}
		if (line || !paragraph.trim()) lines.push(line)
	}
	const clean = lines.filter((line, i) => line || (i > 0 && i < lines.length - 1))
	if (clean.length > maxLines) {
		const kept = clean.slice(0, maxLines)
		kept[maxLines - 1] = kept[maxLines - 1].replace(/\s*\S*$/, '') + '…'
		return kept
	}
	return clean.length ? clean : ['']
}

async function resolveJid(conn, jid) {
	if (!jid) return jid
	jid = conn.decodeJid ? conn.decodeJid(jid) : jid
	if (jid.endsWith('@lid')) {
		try {
			const pn = await conn.signalRepository?.lidMapping?.getPNForLID(jid)
			if (pn) return conn.decodeJid ? conn.decodeJid(pn) : pn
		} catch {}
	}
	return jid
}

function cleanName(name, fallback) {
	name = String(name || '').trim()
	// getName buat LID bisa balik nomor mentah, itu bukan nama.
	if (!name || name.includes('@') || /^\+?[\d\s-]{9,}$/.test(name)) return fallback || 'Pengguna'
	return name.slice(0, 40)
}

async function authorInfo(conn, jid, pushName) {
	const resolved = await resolveJid(conn, jid)
	const isBot = conn.user?.jid && resolved && resolved.split('@')[0] === conn.user.jid.split('@')[0]
	let name = ''
	try {
		name = await conn.getName(resolved)
	} catch {}
	name = cleanName(name, isBot ? (conn.user?.name || 'ItsukaChan') : pushName)

	let avatar = null
	try {
		const url = await conn.profilePictureUrl(resolved, 'image')
		if (url) {
			const res = await fetch(url, { signal: AbortSignal.timeout(10000) })
			if (res.ok) avatar = Buffer.from(await res.arrayBuffer())
		}
	} catch {}
	return { jid: resolved, name, avatar }
}

// Pesan aslinya dicari di store bot, biar reply pesan bot sendiri atau
// pesan sendiri tetap ketahuan pengirimnya. Quoted dari WhatsApp sering
// tidak bawa participant, apalagi di chat pribadi.
function findOriginal(conn, id) {
	if (!id) return null
	try {
		const mem = conn.inMemoryStore
		if (mem?.messages) {
			for (const list of Object.values(mem.messages)) {
				const found = list?.get?.(id)
				if (found) return found
			}
		}
	} catch {}
	try {
		for (const chat of Object.values(conn.chats || {})) {
			const found = chat?.messages?.[id]
			if (found) return found
		}
	} catch {}
	try {
		return conn.loadMessage?.(id) || null
	} catch {
		return null
	}
}

async function quotedAuthor(conn, m) {
	const original = findOriginal(conn, m.quoted?.id)
	if (original?.key?.fromMe) return authorInfo(conn, conn.user.jid, conn.user?.name)
	const participant = original?.key?.participant || original?.participant
	if (participant) return authorInfo(conn, participant, original?.pushName)
	if (m.quoted?.fromMe) return authorInfo(conn, conn.user.jid, conn.user?.name)
	// quoted.sender jatuh ke id chat kalau participant kosong, jadi cuma
	// dipakai kalau memang beda dari chat-nya (artinya dari grup).
	if (m.quoted?.sender && m.quoted.sender !== m.chat) {
		return authorInfo(conn, m.quoted.sender, original?.pushName)
	}
	if (original?.key?.remoteJid && !m.isGroup) {
		// Di chat pribadi pesan masuk berarti dari lawan chat, pesan
		// keluar dari bot sudah ditangani fromMe di atas.
		return authorInfo(conn, m.chat, original?.pushName)
	}
	return authorInfo(conn, m.sender, m.pushName)
}

async function renderQuote({ name, text, reply, avatar }) {
	const fontSize = text.length <= 80 ? 32 : text.length <= 200 ? 28 : text.length <= 400 ? 24 : 21
	const maxTextWidth = 368
	const lines = wrapText(text, fontSize, maxTextWidth, 14)
	const lineHeight = Math.round(fontSize * 1.32)

	const replyLines = reply ? wrapText(reply.text, 21, maxTextWidth - 24, 2) : []
	const replyHeight = reply ? 16 + 26 + replyLines.length * 27 + 10 : 0

	const contentWidth = Math.max(
		textWidth(name, 25),
		...lines.map(line => textWidth(line, fontSize)),
		reply ? textWidth(reply.name, 21) + 24 : 0,
		...replyLines.map(line => textWidth(line, 21) + 24),
		150
	)
	const bubbleWidth = Math.min(412, Math.ceil(contentWidth * 1.06) + 36)
	const bubbleX = 84
	const pad = 18
	const nameY = pad + 25
	const replyY = nameY + 14
	const textY = replyY + replyHeight + fontSize
	const timeY = textY + (lines.length - 1) * lineHeight + 34
	const bubbleHeight = timeY + 12
	const width = bubbleX + bubbleWidth + 16
	const height = Math.max(96, bubbleHeight + 16)
	const bubbleTop = Math.round((height - bubbleHeight) / 2)

	const color = NAME_COLORS[[...name].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % NAME_COLORS.length]
	const time = new Date().toLocaleTimeString('id-ID', {
		hour: '2-digit',
		minute: '2-digit',
		hour12: false,
		timeZone: 'Asia/Jakarta'
	}).replace(':', '.')

	let avatarSvg
	if (avatar?.length) {
		const png = await sharp(avatar).resize(112, 112, { fit: 'cover' }).png().toBuffer()
		avatarSvg = `<clipPath id="ava"><circle cx="44" cy="${bubbleTop + 28}" r="28"/></clipPath>` +
			`<image href="data:image/png;base64,${png.toString('base64')}" x="16" y="${bubbleTop}" width="56" height="56" clip-path="url(#ava)"/>`
	} else {
		const initial = escapeXml((name.trim()[0] || '?').toUpperCase())
		avatarSvg = `<circle cx="44" cy="${bubbleTop + 28}" r="28" fill="${color}"/>` +
			`<text x="44" y="${bubbleTop + 38}" font-family="${FONT}" font-size="28" font-weight="bold" fill="#111b21" text-anchor="middle">${initial}</text>`
	}

	const replySvg = reply ? `
		<rect x="${bubbleX + pad}" y="${bubbleTop + replyY}" width="${bubbleWidth - pad * 2}" height="${replyHeight - 6}" rx="8" fill="#ffffff" fill-opacity="0.08"/>
		<rect x="${bubbleX + pad}" y="${bubbleTop + replyY}" width="5" height="${replyHeight - 6}" rx="2" fill="#00a884"/>
		<text x="${bubbleX + pad + 16}" y="${bubbleTop + replyY + 27}" font-family="${FONT}" font-size="21" font-weight="bold" fill="#53bdeb">${escapeXml(reply.name)}</text>
		${replyLines.map((line, i) => `<text x="${bubbleX + pad + 16}" y="${bubbleTop + replyY + 54 + i * 27}" font-family="${FONT}" font-size="21" fill="#aebac1">${escapeXml(line)}</text>`).join('\n\t\t')}` : ''

	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
	${avatarSvg}
	<rect x="${bubbleX}" y="${bubbleTop}" width="${bubbleWidth}" height="${bubbleHeight}" rx="14" fill="#1f2c34"/>
	<text x="${bubbleX + pad}" y="${bubbleTop + nameY}" font-family="${FONT}" font-size="25" font-weight="bold" fill="${color}">${escapeXml(name)}</text>
	${replySvg}
	${lines.map((line, i) => `<text x="${bubbleX + pad}" y="${bubbleTop + textY + i * lineHeight}" font-family="${FONT}" font-size="${fontSize}" fill="#e9edef">${escapeXml(line)}</text>`).join('\n\t')}
	<text x="${bubbleX + bubbleWidth - pad}" y="${bubbleTop + timeY}" font-family="${FONT}" font-size="18" fill="#8696a0" text-anchor="end">${time}</text>
</svg>`

	return sharp(Buffer.from(svg))
		.resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
		.png()
		.toBuffer()
}

let handler = async (m, { conn, text }) => {
	text = (text || '').trim()
	const quotedText = (m.quoted?.text || m.quoted?.caption || '').trim()

	let author
	let reply = null
	if (text && quotedText) {
		// .qc teks sambil reply: teksnya jadi isi quote, pesan yang
		// di-reply tampil sebagai blok reply di dalamnya.
		author = await authorInfo(conn, m.mentionedJid?.[0] || m.sender, m.pushName)
		const quoted = await quotedAuthor(conn, m)
		reply = { name: quoted.name, text: quotedText }
	} else if (quotedText) {
		author = await quotedAuthor(conn, m)
		text = quotedText
	} else if (text) {
		author = await authorInfo(conn, m.mentionedJid?.[0] || m.sender, m.pushName)
	} else {
		throw 'Input teks atau reply teks yang ingin dijadikan quote!'
	}
	if (text.length > 1000) throw 'Teksnya kepanjangan, maksimal 1000 karakter ya.'

	const date = new Date().toLocaleDateString('id', { day: 'numeric', month: 'numeric', year: 'numeric' })
	const pack = `Created by ItsukaBot-Md\n\nOwner : Chandra 3.07\nPanther collab : Rico2378, Skigem Pack`

	try {
		const buffer = await renderQuote({ name: author.name, text, reply, avatar: author.avatar })
		const sticker = await new Sticker(buffer, { type: 'full', pack, author: date }).toMessage()
		return conn.sendMessage(m.chat, sticker, { quoted: m })
	} catch (e) {
		console.log('[qc] gagal render:', e)
		throw 'Gagal bikin stiker quote-nya. Coba teks yang lebih pendek ya.'
	}
}

handler.help = ['qc']
handler.tags = ['general']
handler.command = /^(qc|quotly)$/i
export default handler
