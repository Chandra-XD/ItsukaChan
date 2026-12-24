import fetch from 'node-fetch'

const MAX_SIZE = 500 * 1024 * 1024

function parseRepo(input) {
	let text = String(input || '').trim()
	// git@github.com:owner/repo.git
	let ssh = text.match(/^git@github\.com:([^/]+)\/(.+?)(?:\.git)?\/?$/i)
	if (ssh) return { owner: ssh[1], repo: ssh[2], ref: '' }
	// owner/repo shorthand
	if (/^[\w.-]+\/[\w.-]+$/.test(text)) {
		let [owner, repo] = text.split('/')
		return { owner, repo: repo.replace(/\.git$/i, ''), ref: '' }
	}
	let url
	try {
		url = new URL(/^https?:\/\//i.test(text) ? text : 'https://' + text)
	} catch {
		return null
	}
	if (!/(^|\.)github\.com$/i.test(url.hostname)) return null
	let parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent)
	if (parts.length < 2) return null
	let [owner, repo] = parts
	repo = repo.replace(/\.git$/i, '')
	// https://github.com/owner/repo/tree/<branch>/...
	let ref = ''
	if ((parts[2] === 'tree' || parts[2] === 'blob') && parts[3]) ref = parts[3]
	return { owner, repo, ref }
}

function formatSize(bytes) {
	if (!bytes) return ''
	let units = ['B', 'KB', 'MB', 'GB']
	let i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
	return `${(bytes / 1024 ** i).toFixed(i ? 2 : 0)} ${units[i]}`
}

let handler = async (m, { conn, args }) => {
	if (!args[0]) throw 'Ex: .gitclone https://github.com/Nurutomo/wabot-aq'
	let parsed = parseRepo(args[0])
	if (!parsed) throw 'Invalid URL, contoh: https://github.com/Nurutomo/wabot-aq'
	let { owner, repo, ref } = parsed
	await conn.sendMessage(m.chat, { react: { text: '🕑', key: m.key } })
	let api = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/zipball${ref ? '/' + encodeURIComponent(ref) : ''}`
	let res
	try {
		res = await fetch(api, {
			method: 'HEAD',
			headers: { 'User-Agent': 'ItsukaChan', Accept: 'application/vnd.github+json' }
		})
	} catch (e) {
		throw `Gagal menghubungi GitHub: ${e.message}`
	}
	if (res.status === 404) throw 'Repo tidak ditemukan, mungkin private atau link-nya salah'
	if (res.status === 403) throw 'GitHub membatasi request untuk sementara, coba lagi nanti'
	if (!res.ok) throw `GitHub error ${res.status} ${res.statusText}`
	let disposition = res.headers.get('content-disposition') || ''
	let fileName = (disposition.match(/filename="?([^";]+)"?/) || [])[1] || `${repo}.zip`
	let size = Number(res.headers.get('content-length')) || 0
	if (size > MAX_SIZE) throw `Repo terlalu besar (${formatSize(size)}), maksimal ${formatSize(MAX_SIZE)}. Download manual: https://github.com/${owner}/${repo}`
	let caption = `*${owner}/${repo}*${ref ? `\nBranch: ${ref}` : ''}${size ? `\nSize: ${formatSize(size)}` : ''}`
	await conn.sendMessage(m.chat, {
		document: { url: res.url },
		fileName,
		mimetype: 'application/zip',
		caption
	}, { quoted: m })
	await conn.sendMessage(m.chat, { react: { text: '✅', key: m.key } })
}
handler.help = ['gitclone'].map(v => v + ' <url>')
handler.tags = ['downloader']
handler.command = /^(gitclone|gitdl|git)$/i
export default handler
