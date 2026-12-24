import { File } from 'megajs'
import { fileTypeFromBuffer } from 'file-type'
import mime from 'mime-types'

const MAX_SIZE = 500 * 1024 * 1024
const MAX_FOLDER_FILES = 10

// mime-types already covers most extensions; these overrides fix the ones it
// misses or names in a way WhatsApp does not recognise, so every common file
// type gets a real mimetype instead of a generic octet-stream.
const MIME_OVERRIDES = {
	// video
	mp4: 'video/mp4', m4v: 'video/mp4', mkv: 'video/x-matroska', webm: 'video/webm',
	mov: 'video/quicktime', avi: 'video/x-msvideo', wmv: 'video/x-ms-wmv',
	flv: 'video/x-flv', '3gp': 'video/3gpp', '3gpp': 'video/3gpp', '3g2': 'video/3gpp2',
	mpg: 'video/mpeg', mpeg: 'video/mpeg', mpe: 'video/mpeg', ogv: 'video/ogg',
	ts: 'video/mp2t', mts: 'video/mp2t', m2ts: 'video/mp2t', vob: 'video/mpeg',
	asf: 'video/x-ms-asf', rm: 'application/vnd.rn-realmedia', rmvb: 'application/vnd.rn-realmedia-vbr',
	f4v: 'video/x-f4v', divx: 'video/divx', swf: 'application/x-shockwave-flash',
	// audio
	mp3: 'audio/mpeg', m4a: 'audio/mp4', m4b: 'audio/mp4', m4p: 'audio/mp4',
	aac: 'audio/aac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg',
	spx: 'audio/ogg', flac: 'audio/flac', wav: 'audio/wav', wave: 'audio/wav',
	wma: 'audio/x-ms-wma', aif: 'audio/aiff', aiff: 'audio/aiff', amr: 'audio/amr',
	awb: 'audio/amr-wb', mid: 'audio/midi', midi: 'audio/midi', kar: 'audio/midi',
	ape: 'audio/x-ape', alac: 'audio/mp4', dsf: 'audio/x-dsf', mka: 'audio/x-matroska',
	weba: 'audio/webm', caf: 'audio/x-caf', '3ga': 'audio/3gpp',
	// image
	jpg: 'image/jpeg', jpeg: 'image/jpeg', jfif: 'image/jpeg', png: 'image/png',
	gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', dib: 'image/bmp',
	svg: 'image/svg+xml', ico: 'image/vnd.microsoft.icon', cur: 'image/vnd.microsoft.icon',
	tif: 'image/tiff', tiff: 'image/tiff', heic: 'image/heic', heif: 'image/heif',
	avif: 'image/avif', jxl: 'image/jxl', psd: 'image/vnd.adobe.photoshop',
	ai: 'application/pdf', eps: 'application/postscript', raw: 'image/x-raw',
	cr2: 'image/x-canon-cr2', nef: 'image/x-nikon-nef', dng: 'image/x-adobe-dng',
	ppm: 'image/x-portable-pixmap', pgm: 'image/x-portable-graymap', pbm: 'image/x-portable-bitmap',
	// document / office / ebook
	pdf: 'application/pdf', doc: 'application/msword', dot: 'application/msword',
	docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
	dotx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.template',
	xls: 'application/vnd.ms-excel', xlt: 'application/vnd.ms-excel',
	xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
	xltx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.template',
	ppt: 'application/vnd.ms-powerpoint', pot: 'application/vnd.ms-powerpoint',
	pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
	potx: 'application/vnd.openxmlformats-officedocument.presentationml.template',
	pps: 'application/vnd.ms-powerpoint', ppsx: 'application/vnd.openxmlformats-officedocument.presentationml.slideshow',
	odt: 'application/vnd.oasis.opendocument.text', ods: 'application/vnd.oasis.opendocument.spreadsheet',
	odp: 'application/vnd.oasis.opendocument.presentation', odg: 'application/vnd.oasis.opendocument.graphics',
	rtf: 'application/rtf', epub: 'application/epub+zip', mobi: 'application/x-mobipocket-ebook',
	azw: 'application/vnd.amazon.ebook', azw3: 'application/vnd.amazon.ebook',
	kfx: 'application/vnd.amazon.ebook', cbz: 'application/vnd.comicbook+zip',
	cbr: 'application/vnd.comicbook-rar', fb2: 'application/x-fictionbook+xml',
	tex: 'application/x-tex', pages: 'application/vnd.apple.pages',
	numbers: 'application/vnd.apple.numbers', key: 'application/vnd.apple.keynote',
	vsd: 'application/vnd.visio', vsdx: 'application/vnd.ms-visio.drawing',
	pub: 'application/x-mspublisher', wpd: 'application/wordperfect',
	// text / code / data
	txt: 'text/plain', text: 'text/plain', log: 'text/plain', md: 'text/markdown',
	markdown: 'text/markdown', html: 'text/html', htm: 'text/html', xhtml: 'application/xhtml+xml',
	css: 'text/css', csv: 'text/csv', tsv: 'text/tab-separated-values',
	json: 'application/json', json5: 'application/json', xml: 'application/xml',
	yml: 'application/yaml', yaml: 'application/yaml', toml: 'application/toml',
	ini: 'text/plain', cfg: 'text/plain', conf: 'text/plain', env: 'text/plain',
	js: 'text/javascript', mjs: 'text/javascript', cjs: 'text/javascript',
	jsx: 'text/javascript', tsx: 'text/javascript', php: 'application/x-php',
	py: 'text/x-python', rb: 'text/x-ruby', pl: 'text/x-perl', lua: 'text/x-lua',
	java: 'text/x-java-source', class: 'application/java-vm', jar: 'application/java-archive',
	war: 'application/java-archive', c: 'text/x-c', h: 'text/x-c',
	cpp: 'text/x-c++src', cxx: 'text/x-c++src', cc: 'text/x-c++src', hpp: 'text/x-c++hdr',
	cs: 'text/x-csharp', go: 'text/x-go', rs: 'text/rust', swift: 'text/x-swift',
	kt: 'text/x-kotlin', kts: 'text/x-kotlin', scala: 'text/x-scala', hs: 'text/x-haskell',
	sh: 'application/x-sh', bash: 'application/x-sh', zsh: 'application/x-sh',
	bat: 'application/x-msdos-program', cmd: 'application/x-msdos-program',
	ps1: 'application/x-powershell', sql: 'application/sql', db: 'application/octet-stream',
	sqlite: 'application/vnd.sqlite3', sqlite3: 'application/vnd.sqlite3',
	srt: 'application/x-subrip', ass: 'text/x-ssa', ssa: 'text/x-ssa', vtt: 'text/vtt',
	m3u: 'audio/x-mpegurl', m3u8: 'application/vnd.apple.mpegurl', pls: 'audio/x-scpls',
	vcf: 'text/vcard', ics: 'text/calendar', eml: 'message/rfc822', msg: 'application/vnd.ms-outlook',
	// archive / disk image
	zip: 'application/zip', rar: 'application/vnd.rar', '7z': 'application/x-7z-compressed',
	tar: 'application/x-tar', gz: 'application/gzip', gzip: 'application/gzip',
	bz2: 'application/x-bzip2', bz: 'application/x-bzip', xz: 'application/x-xz',
	zst: 'application/zstd', lz4: 'application/x-lz4', lz: 'application/x-lzip',
	lzma: 'application/x-lzma', cab: 'application/vnd.ms-cab-compressed',
	iso: 'application/x-iso9660-image', img: 'application/octet-stream',
	dmg: 'application/x-apple-diskimage', vmdk: 'application/x-vmdk',
	vdi: 'application/x-virtualbox-vdi', qcow2: 'application/x-qemu-disk',
	// application / installer / firmware
	apk: 'application/vnd.android.package-archive', aab: 'application/octet-stream',
	xapk: 'application/octet-stream', apks: 'application/octet-stream',
	ipa: 'application/octet-stream', exe: 'application/x-msdownload',
	msi: 'application/x-msdownload', dll: 'application/x-msdownload',
	deb: 'application/vnd.debian.binary-package', rpm: 'application/x-rpm',
	appimage: 'application/octet-stream', flatpak: 'application/octet-stream',
	snap: 'application/octet-stream', pkg: 'application/octet-stream',
	bin: 'application/octet-stream', hex: 'application/octet-stream',
	uf2: 'application/octet-stream', rom: 'application/octet-stream',
	nes: 'application/octet-stream', sfc: 'application/octet-stream',
	smc: 'application/octet-stream', gba: 'application/octet-stream',
	nds: 'application/octet-stream', torrent: 'application/x-bittorrent',
	// font / design / 3d
	ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2',
	eot: 'application/vnd.ms-fontobject', sketch: 'application/octet-stream',
	fig: 'application/octet-stream', xd: 'application/octet-stream',
	blend: 'application/octet-stream', obj: 'model/obj', stl: 'model/stl',
	gltf: 'model/gltf+json', glb: 'model/gltf-binary', '3mf': 'model/3mf',
	fbx: 'application/octet-stream', dwg: 'application/acad', dxf: 'image/vnd.dxf',
	gcode: 'text/plain', step: 'model/step', stp: 'model/step'
}

// Extensions whose container is really a zip/tar underneath: the extension
// mimetype is more useful than the generic container type file-type reports.
const CONTAINER_EXTS = new Set([
	'docx', 'dotx', 'xlsx', 'xltx', 'pptx', 'potx', 'ppsx', 'odt', 'ods', 'odp', 'odg',
	'epub', 'apk', 'xapk', 'apks', 'aab', 'jar', 'war', 'cbz', 'ipa', 'sketch', 'fig', 'xd', '3mf'
])

function extensionOf(fileName) {
	let name = String(fileName || '').trim().toLowerCase()
	let dot = name.lastIndexOf('.')
	if (dot <= 0 || dot === name.length - 1) return ''
	return name.slice(dot + 1)
}

function mimetypeFromName(fileName) {
	let name = String(fileName || '').trim().toLowerCase()
	if (/\.(tar\.gz|tgz)$/.test(name)) return 'application/gzip'
	if (/\.(tar\.bz2|tbz2?)$/.test(name)) return 'application/x-bzip2'
	if (/\.(tar\.xz|txz)$/.test(name)) return 'application/x-xz'
	if (/\.(tar\.zst|tzst)$/.test(name)) return 'application/zstd'
	let ext = extensionOf(name)
	if (!ext) return ''
	if (MIME_OVERRIDES[ext]) return MIME_OVERRIDES[ext]
	return mime.lookup(ext) || ''
}

// Resolve the mimetype from the file name and, when the bytes are available,
// from the actual content. The extension wins for container formats (a .docx
// is not just a zip), the content wins when the name is unknown or plainly
// wrong, and octet-stream is only the last resort for unknown types.
export async function resolveMimetype(fileName, data) {
	let fromName = mimetypeFromName(fileName)
	let detected = ''
	if (data && data.length) {
		try {
			let type = await fileTypeFromBuffer(data)
			if (type?.mime) detected = type.mime
		} catch {}
	}
	if (!detected) return fromName || 'application/octet-stream'
	if (!fromName || fromName === 'application/octet-stream') return detected
	if (fromName === detected) return fromName
	let ext = extensionOf(fileName)
	if (CONTAINER_EXTS.has(ext) && (detected === 'application/zip' || detected === 'application/x-tar')) {
		return fromName
	}
	// Same family, different flavour (renamed .jpg that is really a .png):
	// trust the bytes so WhatsApp decodes it correctly.
	let family = m => m.split('/')[0]
	if (['image', 'video', 'audio'].includes(family(detected)) && family(detected) === family(fromName)) {
		// ...except where the extension is the WhatsApp-friendly name for the
		// same stream (m4a/m4v/opus and friends).
		if (['m4a', 'm4b', 'm4v', 'opus', 'oga', 'ogv', 'weba', 'mka', 'mkv', 'webm'].includes(ext)) return fromName
		return detected
	}
	if (['image', 'video', 'audio'].includes(family(detected))) return detected
	return fromName
}

function formatSize(bytes) {
	if (!bytes) return ''
	let units = ['B', 'KB', 'MB', 'GB']
	let i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
	return `${(bytes / 1024 ** i).toFixed(i ? 2 : 0)} ${units[i]}`
}

function parseMegaUrl(input) {
	let text = String(input || '').trim()
	let match = text.match(/https?:\/\/[^\s]+/i)
	if (match) text = match[0]
	if (!/^https?:\/\//i.test(text)) text = 'https://' + text
	let url
	try {
		url = new URL(text)
	} catch {
		return null
	}
	if (!/(^|\.)mega\.(nz|co\.nz)$/i.test(url.hostname)) return null
	let known = /^\/(file|folder)\/[\w-]+/.test(url.pathname) || /^#(!|F!)/.test(url.hash)
	if (!known) return null
	if (!url.hash || url.hash.length < 10) return { missingKey: true }
	return { url: url.toString() }
}

function readableError(error) {
	let message = String(error?.message || error || '')
	if (/ENOENT|-9/.test(message)) return 'File tidak ditemukan, mungkin link-nya salah, key-nya kurang, atau file sudah dihapus'
	if (/EBLOCKED|-16/.test(message)) return 'File ini diblokir Mega, tidak bisa diunduh'
	if (/EOVERQUOTA|-17|quota/i.test(message)) return 'Kuota download Mega habis, coba lagi beberapa jam lagi'
	if (/ETEMPUNAVAIL|-18|EAGAIN|-3/.test(message)) return 'Mega lagi sibuk, coba lagi sebentar lagi'
	if (/EACCESS|-11/.test(message)) return 'File ini tidak bisa diakses publik, mungkin link-nya sudah dicabut'
	if (/EKEY|decrypt|MAC/i.test(message)) return 'Key di link Mega-nya salah, salin link lengkapnya termasuk bagian setelah #'
	return `Gagal mengunduh dari Mega: ${message || 'error tidak dikenal'}`
}

function collectFiles(node, out = []) {
	if (!node) return out
	if (node.directory) {
		for (let child of node.children || []) collectFiles(child, out)
	} else {
		out.push(node)
	}
	return out
}

export async function megaFiles(input) {
	let parsed = parseMegaUrl(input)
	if (!parsed) throw 'Link Mega tidak valid! Contoh: https://mega.nz/file/FILE_ID#KEY'
	if (parsed.missingKey) throw 'Link Mega-nya kurang key, salin link lengkapnya termasuk bagian setelah #'
	let root
	try {
		root = await File.fromURL(parsed.url).loadAttributes()
	} catch (e) {
		throw readableError(e)
	}
	let files = collectFiles(root)
	if (!files.length) throw 'Folder Mega ini kosong, tidak ada file yang bisa diunduh'
	return { root, files }
}

async function sendMegaFile(conn, m, file) {
	if (file.size > MAX_SIZE) {
		throw `File terlalu besar (${formatSize(file.size)}), maksimal ${formatSize(MAX_SIZE)}`
	}
	let data
	try {
		data = await file.downloadBuffer()
	} catch (e) {
		throw readableError(e)
	}
	let fileName = file.name || 'mega-file'
	let mimetype = await resolveMimetype(fileName, data)
	let caption = `*${fileName}*`
	if (file.size) caption += `\nSize: ${formatSize(file.size)}`
	caption += `\nType: ${mimetype}`
	await conn.sendMessage(m.chat, {
		document: data,
		fileName,
		mimetype,
		caption
	}, { quoted: m })
	return { fileName, fileSize: file.size || data.length, mimetype }
}

let handler = async (m, { conn, args, text }) => {
	if (!args[0]) throw 'Ex: .mega https://mega.nz/file/FILE_ID#KEY'
	await conn.sendMessage(m.chat, { react: { text: '🕑', key: m.key } })
	try {
		let { root, files } = await megaFiles(text || args[0])
		if (root.directory && files.length > MAX_FOLDER_FILES) {
			let list = files.slice(0, 20)
				.map((f, i) => `${i + 1}. ${f.name || 'file'}${f.size ? ` (${formatSize(f.size)})` : ''}`)
				.join('\n')
			throw `Folder *${root.name || 'Mega'}* isinya ${files.length} file, terlalu banyak buat dikirim sekaligus.\n\n${list}${files.length > 20 ? '\n...' : ''}\n\nKirim link file-nya satu-satu ya`
		}
		let total = files.reduce((sum, f) => sum + (f.size || 0), 0)
		if (total > MAX_SIZE) {
			throw `Total file terlalu besar (${formatSize(total)}), maksimal ${formatSize(MAX_SIZE)}`
		}
		for (let file of files) await sendMegaFile(conn, m, file)
	} catch (e) {
		await conn.sendMessage(m.chat, { react: { text: '❌', key: m.key } }).catch(() => {})
		throw e
	}
	await conn.sendMessage(m.chat, { react: { text: '✅', key: m.key } })
}
handler.help = ['mega'].map(v => v + ' <url>')
handler.tags = ['downloader']
handler.command = /^mega(dl)?$/i
export default handler
