import fetch from 'node-fetch'
import mime from 'mime-types'

const MAX_SIZE = 500 * 1024 * 1024
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'
const DOCS_EXPORT = {
	document: { format: 'docx', mimetype: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
	spreadsheets: { format: 'xlsx', mimetype: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
	presentation: { format: 'pptx', mimetype: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }
}

function parseDrive(input) {
	let text = String(input || '').trim()
	if (!text) return null
	// bare file id
	if (/^[\w-]{19,64}$/.test(text)) return { kind: 'file', id: text }
	let match = text.match(/https?:\/\/[^\s]+/i)
	if (match) text = match[0]
	let url
	try {
		url = new URL(/^https?:\/\//i.test(text) ? text : 'https://' + text)
	} catch {
		return null
	}
	let resourcekey = url.searchParams.get('resourcekey') || ''
	let parts = url.pathname.split('/').filter(Boolean)
	if (url.hostname === 'docs.google.com') {
		let [type, d, id] = parts
		if (d === 'd' && id && /^[\w-]+$/.test(id)) {
			if (!DOCS_EXPORT[type]) return { kind: 'unsupported', type }
			return { kind: 'docs', type, id, resourcekey }
		}
		return null
	}
	if (url.hostname !== 'drive.google.com') return null
	if (parts.includes('folders')) return { kind: 'folder' }
	let dIndex = parts.indexOf('d')
	if (dIndex !== -1 && parts[dIndex + 1] && /^[\w-]+$/.test(parts[dIndex + 1])) {
		return { kind: 'file', id: parts[dIndex + 1], resourcekey }
	}
	let id = url.searchParams.get('id')
	if (id && /^[\w-]+$/.test(id)) return { kind: 'file', id, resourcekey }
	return null
}

function formatSize(bytes) {
	if (!bytes) return ''
	let units = ['B', 'KB', 'MB', 'GB']
	let i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
	return `${(bytes / 1024 ** i).toFixed(i ? 2 : 0)} ${units[i]}`
}

function fileNameFromDisposition(disposition) {
	if (!disposition) return ''
	let utf8 = disposition.match(/filename\*=UTF-8''([^;]+)/i)
	if (utf8) {
		try { return decodeURIComponent(utf8[1].trim()) } catch { return utf8[1].trim() }
	}
	let plain = disposition.match(/filename="?([^";]+)"?/i)
	return plain ? plain[1].trim() : ''
}

async function verifyDownload(downloadUrl, fallback = {}) {
	let res
	try {
		res = await fetch(downloadUrl, {
			method: 'HEAD',
			headers: { 'User-Agent': UA },
			redirect: 'follow'
		})
	} catch (e) {
		throw `Gagal menghubungi Google Drive: ${e.message}`
	}
	if (res.status === 404) throw 'File tidak ditemukan, mungkin link-nya salah atau file sudah dihapus'
	if (res.status === 401 || res.status === 403) throw 'Bot tidak memiliki akses ke file ini, pastikan sharing-nya "Anyone with the link"'
	if (!res.ok) throw `Google Drive error ${res.status} ${res.statusText}`
	let disposition = res.headers.get('content-disposition') || ''
	let contentType = (res.headers.get('content-type') || '').split(';')[0].trim()
	// quota / sign-in / virus-scan pages come back as HTML without an attachment
	if (contentType === 'text/html' && !/attachment/i.test(disposition)) {
		throw 'File tidak bisa diakses publik, mungkin private atau kuota download Google Drive untuk file ini sudah habis. Pastikan sharing-nya "Anyone with the link", lalu coba lagi nanti'
	}
	let fileName = fileNameFromDisposition(disposition) || fallback.fileName || 'gdrive-file'
	let size = Number(res.headers.get('content-length')) || fallback.size || 0
	if (size > MAX_SIZE) throw `File terlalu besar (${formatSize(size)}), maksimal ${formatSize(MAX_SIZE)}`
	let mimetype = contentType
	if (!mimetype || mimetype === 'application/octet-stream' || mimetype === 'application/binary') {
		mimetype = mime.lookup(fileName) || fallback.mimetype || 'application/octet-stream'
	}
	return { downloadUrl: res.url || downloadUrl, fileName, fileSize: size, mimetype }
}

async function resolveFile({ id, resourcekey }) {
	let direct = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(id)}&export=download&confirm=t`
	if (resourcekey) direct += `&resourcekey=${encodeURIComponent(resourcekey)}`
	// metadata request: real name/size, and quota state before downloading
	try {
		let metaUrl = `https://drive.google.com/uc?id=${encodeURIComponent(id)}&authuser=0&export=download`
		if (resourcekey) metaUrl += `&resourcekey=${encodeURIComponent(resourcekey)}`
		let res = await fetch(metaUrl, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
				origin: 'https://drive.google.com',
				'User-Agent': UA,
				'x-drive-first-party': 'DriveWebUi',
				'x-json-requested': 'true'
			},
			redirect: 'follow'
		})
		if (res.status === 404) throw 'File tidak ditemukan, mungkin link-nya salah atau file sudah dihapus'
		let text = await res.text()
		let data = null
		try { data = JSON.parse(text.replace(/^\)\]\}'\s*/, '')) } catch {}
		if (data?.disposition === 'QUOTA_EXCEEDED') {
			throw 'Kuota download Google Drive untuk file ini sudah habis, coba lagi nanti atau salin file-nya ke Drive sendiri dulu'
		}
		if (data?.downloadUrl) {
			return await verifyDownload(data.downloadUrl, {
				fileName: data.fileName,
				size: Number(data.sizeBytes) || 0
			})
		}
	} catch (e) {
		if (typeof e === 'string') throw e
		// fall through to the direct download URL
	}
	return verifyDownload(direct)
}

async function resolveDocs({ type, id, resourcekey }) {
	let exp = DOCS_EXPORT[type]
	let url = `https://docs.google.com/${type}/d/${encodeURIComponent(id)}/export?format=${exp.format}`
	if (resourcekey) url += `&resourcekey=${encodeURIComponent(resourcekey)}`
	return verifyDownload(url, { fileName: `${type}.${exp.format}`, mimetype: exp.mimetype })
}

export async function gdriveDl(input) {
	let parsed = parseDrive(input)
	if (!parsed) throw 'Link Google Drive tidak valid! Contoh: https://drive.google.com/file/d/FILE_ID/view?usp=sharing'
	if (parsed.kind === 'folder') throw 'Itu link folder, kirim link file-nya satu-satu ya'
	if (parsed.kind === 'unsupported') throw 'Jenis file Google itu tidak bisa diekspor, kirim link file Drive biasa'
	return parsed.kind === 'docs' ? resolveDocs(parsed) : resolveFile(parsed)
}

let handler = async (m, { conn, args, text }) => {
	if (!args[0]) throw 'Ex: .gdrive https://drive.google.com/file/d/FILE_ID/view?usp=sharing'
	await conn.sendMessage(m.chat, { react: { text: '🕑', key: m.key } })
	let res = await gdriveDl(text || args[0])
	let caption = `*${res.fileName}*`
	if (res.fileSize) caption += `\nSize: ${formatSize(res.fileSize)}`
	caption += `\nType: ${res.mimetype}`
	await conn.sendMessage(m.chat, {
		document: { url: res.downloadUrl },
		fileName: res.fileName,
		mimetype: res.mimetype,
		caption
	}, { quoted: m })
	await conn.sendMessage(m.chat, { react: { text: '✅', key: m.key } })
}
handler.help = ['gdrive'].map(v => v + ' <url>')
handler.tags = ['downloader']
handler.command = /^(gdrive|gdl)$/i
export default handler
