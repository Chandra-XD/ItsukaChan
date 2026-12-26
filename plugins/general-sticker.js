import fetch from 'node-fetch'
import webp from 'node-webpmux'
import { Sticker } from 'wa-sticker-formatter'
import { execFile } from 'child_process'
import { promisify } from 'util'
import fs from 'fs'
import os from 'os'
import path from 'path'
import crypto from 'crypto'
import { cachedJidForms } from '../lib/lid.js'

const execFileAsync = promisify(execFile)

// Stiker audio (fitur baru WhatsApp):
// - .stiker reply gambar  -> bot nanya mau pakai audio apa tidak, nunggu sebentar;
//                       kalau tidak ada audio, langsung jadi stiker biasa.
// - .stiker reply video   -> muncul dua pilihan: GIF atau stiker audio.
// - .stiker reply audio -> audio disimpan, lalu reply gambar/video pakai .stiker.
//
// Catatan teknis (dicek dari @itsliaaa/baileys 0.5.6 yang terpasang):
// README fork itu cuma mendokumentasikan stiker biasa, stiker pack, Lottie,
// dan audio terpisah. Tidak ada API/helper stiker audio. Yang ada di proto
// cuma wrapper `audioStickerMessage` (FutureProofMessage) dan field
// `stickerMessage.audioMessage`, plus jalur kirim raw. Jadi di sini stiker
// dan audio di-upload terpisah lewat prepareWAMessageMedia, lalu digabung
// jadi satu pesan raw audioStickerMessage. Kalau pengiriman raw itu gagal,
// fallback-nya stiker biasa + audio dikirim terpisah biar tidak hilang.

const WAIT_MS = 45_000
const validBuffer = (buf) => Buffer.isBuffer(buf) && buf.length > 0
const pending = new Map() // key: chat|sender

const keyOf = (m) => `${m.chat}|${m.sender}`

// Pengirim yang sama bisa datang sebagai LID di satu pesan dan nomor
// telepon di pesan berikutnya (tombol vs audio), jadi pending dicari
// di semua bentuk JID-nya, bukan cuma key persis.
function findPending(conn, m) {
	for (const jid of cachedJidForms(conn, m.sender)) {
		const key = `${m.chat}|${jid}`
		if (pending.has(key)) return [key, pending.get(key)]
	}
	return [keyOf(m), undefined]
}

function clearPending(key) {
	const p = pending.get(key)
	if (p?.timer) clearTimeout(p.timer)
	pending.delete(key)
	return p
}

// Ekstrak track audio dari video pakai ffmpeg jadi Ogg/Opus (format audio
// WhatsApp), sekalian baca durasinya pakai ffprobe. Dulu file videonya
// dilampirkan apa adanya sebagai audio/mp4, durasinya jadi NaN dan audionya
// tidak bunyi di client.
async function extractAudioFromVideo(videoBuffer) {
	const id = crypto.randomBytes(6).toString('hex')
	const inFile = path.join(os.tmpdir(), `sticker-vid-${id}.mp4`)
	const outFile = path.join(os.tmpdir(), `sticker-aud-${id}.ogg`)
	try {
		await fs.promises.writeFile(inFile, videoBuffer)
		await execFileAsync('/usr/bin/ffmpeg', [
			'-y', '-i', inFile,
			'-vn', '-map', '0:a:0',
			'-c:a', 'libopus', '-b:a', '64k', '-ar', '48000', '-ac', '1',
			outFile
		], { timeout: 60_000 })
		const buffer = await fs.promises.readFile(outFile)
		let seconds = 0
		try {
			const { stdout } = await execFileAsync('/usr/bin/ffprobe', [
				'-v', 'error', '-show_entries', 'format=duration',
				'-of', 'default=noprint_wrappers=1:nokey=1', outFile
			], { timeout: 30_000 })
			seconds = Math.round(parseFloat(stdout)) || 0
		} catch {}
		return { buffer, mimetype: 'audio/ogg; codecs=opus', seconds }
	} catch (e) {
		console.log('ekstrak audio video gagal:', e?.stderr || e)
		throw 'Video ini tidak ada track audionya, atau audionya gagal diekstrak.'
	} finally {
		fs.promises.unlink(inFile).catch(() => {})
		fs.promises.unlink(outFile).catch(() => {})
	}
}

const isWebp = (buf) => validBuffer(buf) && buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP'

// Buffer stiker yang bukan WebP (mis. PNG hasil konversi) akan di-upload
// Baileys sebagai imageMessage, jadi yang sampai ke user gambar biasa
// (kasus: gambar speedtest balik lagi), bukan stiker. Paksa WebP 512.
async function ensureWebpSticker(buffer) {
	if (isWebp(buffer)) return buffer
	const id = crypto.randomBytes(6).toString('hex')
	const inFile = path.join(os.tmpdir(), `sticker-raw-${id}`)
	const outFile = path.join(os.tmpdir(), `sticker-webp-${id}.webp`)
	try {
		await fs.promises.writeFile(inFile, buffer)
		await execFileAsync('/usr/bin/ffmpeg', [
			'-y', '-i', inFile, '-frames:v', '1',
			'-vf', 'scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000',
			'-c:v', 'libwebp', '-lossless', '0', '-q:v', '80', outFile
		], { timeout: 60_000 })
		const webpBuffer = await fs.promises.readFile(outFile)
		if (!isWebp(webpBuffer)) throw 'Gagal mengonversi stiker ke WebP.'
		return webpBuffer
	} finally {
		fs.promises.unlink(inFile).catch(() => {})
		fs.promises.unlink(outFile).catch(() => {})
	}
}

// Audio kiriman user sering berupa file mp3/m4a (document), bukan voice
// note ogg/opus. Dilampirkan apa adanya ke audioStickerMessage, client
// gagal memutarnya dan stiker tampil sebagai gambar biasa. Konversi
// dulu ke Ogg/Opus + isi durasi, sama seperti audio dari video.
async function normalizeAudio(buffer, mime = '') {
	if (/ogg|opus/i.test(mime) && buffer.subarray(0, 4).toString() === 'OggS') {
		return { buffer, mimetype: 'audio/ogg; codecs=opus', seconds: 0 }
	}
	const id = crypto.randomBytes(6).toString('hex')
	const inFile = path.join(os.tmpdir(), `sticker-audin-${id}`)
	const outFile = path.join(os.tmpdir(), `sticker-audout-${id}.ogg`)
	try {
		await fs.promises.writeFile(inFile, buffer)
		await execFileAsync('/usr/bin/ffmpeg', [
			'-y', '-i', inFile, '-vn', '-map', '0:a:0',
			'-c:a', 'libopus', '-b:a', '64k', '-ar', '48000', '-ac', '1', outFile
		], { timeout: 60_000 })
		const out = await fs.promises.readFile(outFile)
		let seconds = 0
		try {
			const { stdout } = await execFileAsync('/usr/bin/ffprobe', [
				'-v', 'error', '-show_entries', 'format=duration',
				'-of', 'default=noprint_wrappers=1:nokey=1', outFile
			], { timeout: 30_000 })
			seconds = Math.max(1, Math.round(parseFloat(stdout)) || 0)
		} catch {}
		return { buffer: out, mimetype: 'audio/ogg; codecs=opus', seconds }
	} finally {
		fs.promises.unlink(inFile).catch(() => {})
		fs.promises.unlink(outFile).catch(() => {})
	}
}

async function sendAudioSticker(conn, m, stickerBuffer, audio) {
	// audio: { buffer, mimetype } atau { proto } (audioMessage yang sudah ter-upload)
	const uploadOpts = { upload: conn.waUploadToServer, logger: conn.logger, jid: m.chat }
	stickerBuffer = await ensureWebpSticker(stickerBuffer)
	const { stickerMessage } = await conn.prepareWAMessageMedia({ sticker: stickerBuffer }, uploadOpts)
	if (!stickerMessage) throw 'Upload stiker tidak menghasilkan stickerMessage.'
	let audioMessage = audio.proto
	if (!audioMessage) {
		;({ audioMessage } = await conn.prepareWAMessageMedia(
			{ audio: audio.buffer, mimetype: audio.mimetype || undefined, ptt: false },
			uploadOpts
		))
	}
	if (audio.seconds > 0) audioMessage.seconds = audio.seconds
	stickerMessage.audioMessage = audioMessage
	stickerMessage.stickerSentTs = Date.now()
	return conn.sendMessage(
		m.chat,
		{ audioStickerMessage: { message: { stickerMessage } }, raw: true },
		{ quoted: m }
	)
}

async function sendStickerMaybeAudio(conn, m, stickerBuffer, audio) {
	if (!audio) return conn.sendMessage(m.chat, { sticker: await ensureWebpSticker(stickerBuffer) }, { quoted: m })
	try {
		return await sendAudioSticker(conn, m, stickerBuffer, audio)
	} catch (e) {
		console.log('stiker audio raw gagal, fallback terpisah:', e)
		await conn.sendMessage(m.chat, { sticker: await ensureWebpSticker(stickerBuffer) }, { quoted: m })
		if (audio.buffer) {
			await conn.sendMessage(
				m.chat,
				{ audio: audio.buffer, mimetype: audio.mimetype || undefined, ptt: false },
				{ quoted: m }
			)
		}
		await m.reply('Stikernya jadi, tapi audionya gagal nempel jadi gw kirim terpisah ya.')
	}
}

// Format gambar yang ditolak wa-sticker-formatter (mis. hasil download
// bot yang bukan jpeg/png polos) dikonversi dulu ke PNG pakai ffmpeg.
async function createStickerRobust(img, packname, author) {
	try {
		return await createSticker(img, false, packname || '', author || '')
	} catch (e) {
		console.log('createSticker langsung gagal, coba via ffmpeg:', e?.message || e)
	}
	const id = crypto.randomBytes(6).toString('hex')
	const inFile = path.join(os.tmpdir(), `sticker-in-${id}`)
	const outFile = path.join(os.tmpdir(), `sticker-out-${id}.png`)
	try {
		await fs.promises.writeFile(inFile, img)
		await execFileAsync('/usr/bin/ffmpeg', ['-y', '-i', inFile, '-frames:v', '1', outFile], { timeout: 60_000 })
		const png = await fs.promises.readFile(outFile)
		if (!validBuffer(png)) throw 'Gagal mengonversi gambarnya.'
		return createSticker(png, false, packname || '', author || '')
	} finally {
		fs.promises.unlink(inFile).catch(() => {})
		fs.promises.unlink(outFile).catch(() => {})
	}
}

async function makeStickerFrom(q, mime, packname, author) {
	if (/webp/i.test(mime)) {
		const img = await q.download?.()
		if (!validBuffer(img)) throw 'Gagal download stikernya, medianya sudah tidak ada di bot. Kirim ulang stikernya ya.'
		return addExif(img, packname || '', author || '')
	}
	if (/image/i.test(mime)) {
		const img = await q.download?.()
		console.log('[stiker] mime=', mime, 'fromMe=', q.fromMe, 'sender=', q.sender, 'buffer=', img?.length ?? null, 'magic=', validBuffer(img) ? img.subarray(0, 12).toString('hex') : null)
		if (!validBuffer(img)) throw 'Gagal download gambarnya, medianya sudah tidak ada di bot. Kirim ulang gambarnya ya.'
		return createStickerRobust(img, packname, author)
	}
	if (/video/i.test(mime)) {
		const vid = await q.download?.()
		if (!validBuffer(vid)) throw 'Gagal download videonya, medianya sudah tidak ada di bot. Kirim ulang videonya ya.'
		return mp4ToWebp(vid, { pack: packname || '', author: author || '' })
	}
	throw 'Reply gambar, video, atau stiker ya.'
}

const isAudioUrl = (t) => /^https?:\/\/\S+\.(mp3|ogg|opus|m4a|wav|aac)(\?\S*)?$/i.test(t || '')
const isImageUrl = (t) => /^https?:\/\/\S+\.(jpe?g|png|gif|webp)(\?\S*)?$/i.test(t || '')

async function fetchBuffer(url) {
	const res = await fetch(url)
	if (!res.ok) throw `Gagal ambil file dari link (${res.status}).`
	return Buffer.from(await res.arrayBuffer())
}

let handler = async (m, { conn, args, usedPrefix, command }) => {
	const key = keyOf(m)
	const q = m.quoted ? m.quoted : m
	const mime = (q.msg || q).mimetype || q.mediaType || ''
	const first = (args[0] || '').toLowerCase()
	const wantAudioCmd = /audio/i.test(command) || first === 'audio'
	const wantGifCmd = /gif/i.test(command) || first === 'gif'
	const plainCmd = ['biasa', 'tidak', 'nggak', 'gak', 'no', 'langsung'].includes(first)

	// Pisahkan argumen: link audio/gambar, sisanya pack|author
	let audioUrl = null
	let imageUrl = null
	const rest = []
	for (const a of args) {
		if (isAudioUrl(a)) audioUrl = a
		else if (isImageUrl(a)) imageUrl = a
		else if (!['audio', 'gif', 'biasa', 'tidak', 'nggak', 'gak', 'no', 'langsung', 'batal'].includes(a.toLowerCase())) rest.push(a)
	}
	let [packname, ...authorParts] = rest.join(' ').split('|')
	if (!packname) packname = global.wm || ''
	const author = (authorParts || []).join('|')

	try {
		if (first === 'batal') {
			clearPending(key)
			return m.reply('Oke, dibatalin.')
		}

		// Jawaban pilihan dari tombol / perintah lanjutan, tanpa media baru
		const [pKey, p] = findPending(conn, m)
		if (p && !/image|video|webp|audio/i.test(mime)) {
			if (p.kind === 'image' && (plainCmd || wantGifCmd)) {
				clearPending(pKey)
				return sendStickerMaybeAudio(conn, m, p.stickerBuffer, null)
			}
			if (p.kind === 'image' && wantAudioCmd) {
				p.waitAudio = true
				if (p.timer) clearTimeout(p.timer)
				p.timer = setTimeout(() => p.finishPlain?.(), WAIT_MS)
				return m.reply('Oke, kirim audionya sekarang (audio / voice note), gw tunggu 45 detik. Kalau tidak ada, jadi stiker biasa.')
			}
			if (p.kind === 'video' && wantGifCmd) {
				clearPending(key)
				const stickerBuffer = await mp4ToWebp(p.videoBuffer, { pack: p.packname, author: p.author })
				return sendStickerMaybeAudio(conn, m, stickerBuffer, null)
			}
			if (p.kind === 'video' && wantAudioCmd) {
				clearPending(key)
				const stickerBuffer = await mp4ToWebp(p.videoBuffer, { pack: p.packname, author: p.author })
				const audio = await extractAudioFromVideo(p.videoBuffer)
				return sendStickerMaybeAudio(conn, m, stickerBuffer, audio)
			}
		}

		// Reply audio: simpan dulu, atau langsung gabung kalau ada link gambar
		if (/audio/i.test(mime)) {
			const buffer = await q.download?.()
			if (!validBuffer(buffer)) throw 'Gagal download audionya, medianya sudah tidak ada di bot. Kirim ulang audionya ya.'
			const audio = await normalizeAudio(buffer, mime)
			if (imageUrl) {
				const stickerBuffer = await createSticker(false, imageUrl, packname || '', author || '', 20)
				return sendStickerMaybeAudio(conn, m, stickerBuffer, audio)
			}
			if (p?.kind === 'image') {
				clearPending(pKey)
				return sendStickerMaybeAudio(conn, m, p.stickerBuffer, audio)
			}
			clearPending(key)
			pending.set(key, { kind: 'audio', audio, timer: setTimeout(() => pending.delete(key), 5 * 60_000) })
			return m.reply(`Audio disimpan. Sekarang reply gambar/video/stiker pakai ${usedPrefix}stiker, nanti audionya nempel jadi stiker audio. Berlaku 5 menit.`)
		}

		// Reply gambar / stiker
		if (/image|webp/i.test(mime)) {
			const stickerBuffer = await makeStickerFrom(q, mime, packname, author)
			if (audioUrl) {
				const buffer = await fetchBuffer(audioUrl)
				return sendStickerMaybeAudio(conn, m, stickerBuffer, { buffer })
			}
			if (p?.kind === 'audio') {
				clearPending(pKey)
				return sendStickerMaybeAudio(conn, m, stickerBuffer, p.audio)
			}
			if (plainCmd) return sendStickerMaybeAudio(conn, m, stickerBuffer, null)
			// Tanya dulu mau pakai audio apa tidak, tunggu 45 detik.
			clearPending(key)
			const entry = { kind: 'image', stickerBuffer, waitAudio: wantAudioCmd, timer: null }
			entry.finishPlain = async () => {
				if (pending.get(key) !== entry) return
				pending.delete(key)
				try {
					await conn.sendMessage(m.chat, { sticker: stickerBuffer }, { quoted: m })
				} catch (e) {
					console.log('kirim stiker biasa setelah timeout gagal:', e)
				}
			}
			entry.timer = setTimeout(() => entry.finishPlain(), WAIT_MS)
			pending.set(key, entry)
			const text = wantAudioCmd
				? 'Kirim audionya sekarang (audio / voice note), gw tunggu 45 detik. Kalau tidak ada, jadi stiker biasa.'
				: 'Mau pakai audio? Kirim audio / voice note-nya sekarang, gw tunggu 45 detik.\nKalau tidak mau, pencet Stiker biasa atau diamkan saja, nanti langsung jadi stiker biasa.'
			try {
				return await conn.sendButton(m.chat, text, 'ItsukaChan', [
					['🎵 Pakai audio', `${usedPrefix}stiker audio`],
					['🖼️ Stiker biasa', `${usedPrefix}stiker biasa`]
				], m)
			} catch {
				return m.reply(text)
			}
		}

		// Reply video: dua pilihan, GIF atau stiker audio
		if (/video/i.test(mime)) {
			const videoBuffer = await q.download?.()
			if (!validBuffer(videoBuffer)) throw 'Gagal download videonya, medianya sudah tidak ada di bot. Kirim ulang videonya ya.'
			if (audioUrl) {
				const stickerBuffer = await mp4ToWebp(videoBuffer, { pack: packname || '', author: author || '' })
				const buffer = await fetchBuffer(audioUrl)
				return sendStickerMaybeAudio(conn, m, stickerBuffer, { buffer })
			}
			if (p?.kind === 'audio') {
				clearPending(pKey)
				const stickerBuffer = await mp4ToWebp(videoBuffer, { pack: packname || '', author: author || '' })
				return sendStickerMaybeAudio(conn, m, stickerBuffer, p.audio)
			}
			if (wantGifCmd || plainCmd) {
				const stickerBuffer = await mp4ToWebp(videoBuffer, { pack: packname || '', author: author || '' })
				return sendStickerMaybeAudio(conn, m, stickerBuffer, null)
			}
			if (wantAudioCmd) {
				const stickerBuffer = await mp4ToWebp(videoBuffer, { pack: packname || '', author: author || '' })
				const audio = await extractAudioFromVideo(videoBuffer)
				return sendStickerMaybeAudio(conn, m, stickerBuffer, audio)
			}
			clearPending(key)
			const entry = { kind: 'video', videoBuffer, packname: packname || '', author: author || '', timer: null }
			entry.timer = setTimeout(() => {
				if (pending.get(key) === entry) pending.delete(key)
			}, 2 * 60_000)
			pending.set(key, entry)
			const text = 'Video ini mau dibikin apa?'
			try {
				return await conn.sendButton(m.chat, text, 'ItsukaChan', [
					['🎞️ GIF', `${usedPrefix}stiker gif`],
					['🎵 Stiker audio', `${usedPrefix}stiker audio`]
				], m)
			} catch {
				return m.reply(`${text}\nBalas ${usedPrefix}stiker gif atau ${usedPrefix}stiker audio.`)
			}
		}

		// Link gambar saja
		if (imageUrl) {
			const stickerBuffer = await createSticker(false, imageUrl, packname || '', author || '', 20)
			if (audioUrl) {
				const buffer = await fetchBuffer(audioUrl)
				return sendStickerMaybeAudio(conn, m, stickerBuffer, { buffer })
			}
			return sendStickerMaybeAudio(conn, m, stickerBuffer, null)
		}

		throw `Reply gambar/video/stiker/audio pakai ${usedPrefix + command}\nGambar: ditanya mau pakai audio apa tidak.\nVideo: pilih GIF atau stiker audio.`
	} catch (e) {
		console.log(e)
		return m.reply(typeof e === 'string' ? e : 'Gagal bikin stikernya, coba lagi ya.')
	}
}

// Tangkap audio / voice note yang dikirim saat bot lagi nunggu audio
// untuk gambar (tanpa perlu perintah lagi).
handler.all = async function (m) {
	try {
		if (!m || m.fromMe || m.isBaileys) return
		if (/^\W?s(tic?ker|tiker)?(gif|audio)?\b/i.test(m.text || '')) return // biar ditangani handler perintah
		const [key, p] = findPending(this, m)
		if (!p || p.kind !== 'image') return
		const mime = (m.msg || m).mimetype || ''
		const fileName = (m.msg || m).fileName || ''
		const isAudio = /audio/i.test(mime) || m.mtype === 'audioMessage' || /\.(mp3|ogg|opus|m4a|wav|aac)$/i.test(fileName)
		if (!isAudio) return
		const buffer = await m.download?.()
		if (!validBuffer(buffer)) return
		clearPending(key)
		const audio = await normalizeAudio(buffer, mime)
		console.log('[stiker] audio diterima mime=', mime, 'file=', fileName, 'bytes=', buffer.length, '-> ogg', audio.buffer.length, 'detik=', audio.seconds)
		await sendStickerMaybeAudio(this, m, p.stickerBuffer, audio)
	} catch (e) {
		console.log('tangkap audio stiker gagal:', e)
	}
}

handler.help = ['stiker']
handler.tags = ['general']
handler.command = /^s(tic?ker|tiker)?(gif|audio)?$/i

export default handler


async function createSticker(img, url, packName, authorName, quality) {
	let stickerMetadata = {
		type: 'full',
		pack: packName,
		author: authorName,
		quality
	}
	return (new Sticker(img ? img : url, stickerMetadata)).toBuffer()
}

async function mp4ToWebp(file, stickerMetadata) {
	if (stickerMetadata) {
		if (!stickerMetadata.pack) stickerMetadata.pack = '‎'
		if (!stickerMetadata.author) stickerMetadata.author = '‎'
		if (!stickerMetadata.crop) stickerMetadata.crop = false
	} else if (!stickerMetadata) {
		stickerMetadata = { pack: '‎', author: '‎', crop: false }
	}
	let getBase64 = file.toString('base64')
	const Format = {
		file: `data:video/mp4;base64,${getBase64}`,
		processOptions: {
			crop: stickerMetadata?.crop,
			startTime: '00:00:00.0',
			endTime: '00:00:7.0',
			loop: 0
		},
		stickerMetadata: {
			...stickerMetadata
		},
		sessionInfo: {
			WA_VERSION: '2.2106.5',
			PAGE_UA: 'WhatsApp/2.2037.6 Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_6) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/85.0.4183.83 Safari/537.36',
			WA_AUTOMATE_VERSION: '3.6.10 UPDATE AVAILABLE: 3.6.11',
			BROWSER_VERSION: 'HeadlessChrome/88.0.4324.190',
			OS: 'Windows Server 2016',
			START_TS: 1614310326309,
			NUM: '6247',
			LAUNCH_TIME_MS: 7934,
			PHONE_VERSION: '2.20.205.16'
		},
		config: {
			sessionId: 'session',
			headless: true,
			qrTimeout: 20,
			authTimeout: 0,
			cacheEnabled: false,
			useChrome: true,
			killProcessOnBrowserClose: true,
			throwErrorOnTosBlock: false,
			chromiumArgs: [
				'--no-sandbox',
				'--disable-setuid-sandbox',
				'--aggressive-cache-discard',
				'--disable-cache',
				'--disable-application-cache',
				'--disable-offline-load-stale-cache',
				'--disk-cache-size=0'
			],
			executablePath: 'C:\\\\Program Files (x86)\\\\Google\\\\Chrome\\\\Application\\\\chrome.exe',
			skipBrokenMethodsCheck: true,
			stickerServerEndpoint: true
		 }
	}
	let res = await fetch('https://sticker-api.openwa.dev/convertMp4BufferToWebpDataUrl', {
		method: 'post',
		headers: {
			Accept: 'application/json, text/plain, /',
			'Content-Type': 'application/json;charset=utf-8',
		},
		body: JSON.stringify(Format)
	})
	return Buffer.from((await res.text()).split(';base64,')[1], 'base64')
}

async function addExif(webpSticker, packname, author, categories = [''], extra = {}) {
  const img = new webp.Image();
  const json = { 'sticker-pack-id': global.wm || '', 'sticker-pack-name': packname, 'sticker-pack-publisher': author, 'emojis': categories, ...extra };
  let exifAttr = Buffer.from([0x49, 0x49, 0x2A, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00, 0x00, 0x00, 0x16, 0x00, 0x00, 0x00]);
  let jsonBuffer = Buffer.from(JSON.stringify(json), 'utf8');
  let exif = Buffer.concat([exifAttr, jsonBuffer]);
  exif.writeUIntLE(jsonBuffer.length, 14, 4);
  await img.load(webpSticker)
  img.exif = exif
  return await img.save(null)
}