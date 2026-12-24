import webp from 'node-webpmux'
import { execFile } from 'child_process'
import { promisify } from 'util'
import fs from 'fs'
import os from 'os'
import path from 'path'
import crypto from 'crypto'

const execFileAsync = promisify(execFile)

// attp/ttp dibuat lokal pakai ffmpeg. Dulu attp ngambil gambar dari
// bloggif, tapi situsnya sekarang balas 403 (Cloudflare) dari server,
// form-nya kosong, hasil download kosong, plugin crash jadi "Error".
// ttp dulu dari picturetopeople, sekalian dibuat lokal biar tidak
// tergantung situs orang dan tidak ada cookie nempel di kode.

const FONT_CANDIDATES = [
	'/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
	'/usr/share/fonts/TTF/DejaVuSans-Bold.ttf',
	'/data/data/com.termux/files/usr/share/fonts/TTF/DejaVuSans-Bold.ttf',
	'C:\\Windows\\Fonts\\arialbd.ttf',
	'/System/Library/Fonts/Supplemental/Arial Bold.ttf'
]

const COLORS = ['ff3b30', 'ff9500', 'ffcc00', '34c759', '00c7be', '0a84ff', 'bf5af2', 'ff375f']

function findFont() {
	for (const f of FONT_CANDIDATES) {
		try {
			if (fs.existsSync(f)) return f
		} catch {}
	}
	return null
}

async function runFfmpeg(args) {
	try {
		return await execFileAsync('/usr/bin/ffmpeg', args, { timeout: 60_000 })
	} catch (e) {
		if (e?.code === 'ENOENT') return execFileAsync('ffmpeg', args, { timeout: 60_000 })
		throw e
	}
}

// Pecah teks jadi baris-baris pendek biar muat di stiker 512x512.
function wrapText(text) {
	const maxPerLine = text.length <= 8 ? 8 : text.length <= 24 ? 10 : 14
	const lines = []
	for (const paragraph of text.split('\n')) {
		let line = ''
		for (const word of paragraph.split(/\s+/).filter(Boolean)) {
			if (word.length > maxPerLine) {
				if (line) lines.push(line)
				for (let i = 0; i < word.length; i += maxPerLine) lines.push(word.slice(i, i + maxPerLine))
				line = ''
			} else if (!line) {
				line = word
			} else if ((line + ' ' + word).length <= maxPerLine) {
				line += ' ' + word
			} else {
				lines.push(line)
				line = word
			}
		}
		if (line) lines.push(line)
	}
	return lines.length ? lines : [text]
}

async function renderTextSticker(text, animated) {
	const lines = wrapText(text)
	const longest = Math.max(...lines.map(l => l.length))
	const fontSize = Math.max(28, Math.min(120, Math.floor(460 / (longest * 0.62)), Math.floor(430 / (lines.length * 1.3))))
	const border = Math.max(3, Math.round(fontSize / 14))
	const font = findFont()
	const fontArg = font ? `fontfile='${font.replace(/\\/g, '/').replace(/:/g, '\\:')}':` : ''

	const id = crypto.randomBytes(6).toString('hex')
	const textFile = path.join(os.tmpdir(), `attp-${id}.txt`)
	const outFile = path.join(os.tmpdir(), `attp-${id}.webp`)
	try {
		await fs.promises.writeFile(textFile, lines.join('\n'))
		const draw = (color, extra = '') =>
			`drawtext=${fontArg}textfile='${textFile}':expansion=none:fontsize=${fontSize}:fontcolor=0x${color}` +
			`:borderw=${border}:bordercolor=black:line_spacing=${Math.round(fontSize * 0.15)}` +
			`:x=(w-text_w)/2:y=(h-text_h)/2${extra}`

		let filter
		let input
		let encode
		if (animated) {
			// 8 warna bergantian, tiap warna 0,2 detik, teksnya mantul pelan.
			const parts = COLORS.map((color, i) => {
				const start = (i * 0.2).toFixed(1)
				const end = ((i + 1) * 0.2).toFixed(1)
				return draw(color, `+12*sin(2*PI*t*1.25):enable='between(t,${start},${end})'`)
			})
			filter = `format=rgba,${parts.join(',')},format=yuva420p`
			input = ['-f', 'lavfi', '-i', 'color=c=black@0.0:s=512x512:r=10:d=1.6']
			encode = ['-c:v', 'libwebp_anim', '-lossless', '0', '-q:v', '80', '-loop', '0']
		} else {
			filter = `format=rgba,${draw('ffffff')},format=yuva420p`
			input = ['-f', 'lavfi', '-i', 'color=c=black@0.0:s=512x512']
			encode = ['-frames:v', '1', '-c:v', 'libwebp', '-lossless', '0', '-q:v', '90']
		}

		await runFfmpeg(['-y', '-v', 'error', ...input, '-vf', filter, ...encode, outFile])
		const buffer = await fs.promises.readFile(outFile)
		if (!buffer.length) throw new Error('hasil render kosong')
		return buffer
	} finally {
		fs.promises.unlink(textFile).catch(() => {})
		fs.promises.unlink(outFile).catch(() => {})
	}
}

async function addExif(webpSticker, packname, author) {
	const img = new webp.Image()
	const json = { 'sticker-pack-id': 'Chandra XD 3.07', 'sticker-pack-name': packname, 'sticker-pack-publisher': author, 'emojis': [''] }
	let exifAttr = Buffer.from([0x49, 0x49, 0x2A, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00, 0x00, 0x00, 0x16, 0x00, 0x00, 0x00])
	let jsonBuffer = Buffer.from(JSON.stringify(json), 'utf8')
	let exif = Buffer.concat([exifAttr, jsonBuffer])
	exif.writeUIntLE(jsonBuffer.length, 14, 4)
	await img.load(webpSticker)
	img.exif = exif
	return img.save(null)
}

let handler = async (m, { text, command }) => {
	text = (text || m.quoted?.text || m.quoted?.caption || m.quoted?.description || '').trim()
	if (!text) throw 'Input *text*'
	if (text.length > 120) throw 'Teksnya kepanjangan, maksimal 120 karakter ya.'

	let d = new Date
	let date = d.toLocaleDateString('id', { day: 'numeric', month: 'numeric', year: 'numeric' })
	let pack = `Created by ItsukaBot-Md\n\nOwner : Chandra 3.07\nPanther collab : Rico2378, Skigem Pack`

	try {
		const sticker = await renderTextSticker(text, command === 'attp')
		return m.reply(await addExif(sticker, pack, date))
	} catch (e) {
		console.log('[attp] gagal render:', e?.stderr || e)
		throw 'Gagal bikin stiker teksnya. Coba teks yang lebih pendek ya.'
	}
}

handler.help = ['attp', 'ttp']
handler.tags = ['general']
handler.command = handler.alias = ['attp', 'ttp']
export default handler
