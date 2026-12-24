import fs from 'fs'
import { cachedJidForms } from './lid.js'

// Jadibot adalah koneksi numpangan milik user lain. Fiturnya hanya
// downloader, dengan batas file 25 MB per kiriman. Bot utama tidak
// memakai batas ini.
export const JADIBOT_MAX_FILE_BYTES = 25 * 1024 * 1024

export function isJadibotConn(conn) {
  return !!conn?.isJadibot ||
    (global.conns instanceof Map && [...global.conns.values()].includes(conn))
}

// Jadibot hanya boleh dipakai nomor jadibot itu sendiri. Pesan orang
// lain diabaikan total oleh handler, termasuk di grup.
export function isJadibotSelfMessage(conn, m) {
  if (m?.fromMe || m?.key?.fromMe) return true
  const normalize = (jid) => String(jid || '').replace(/:\d+@/, '@')
  const botForms = new Set()
  for (const jid of [conn?.user?.id, conn?.user?.lid, conn?.user?.jid]) {
    for (const form of cachedJidForms(conn, jid)) botForms.add(normalize(form))
  }
  const senderForms = []
  for (const jid of [m?.sender, m?.participant, m?.participantAlt, m?.key?.participant, m?.key?.participantAlt]) {
    senderForms.push(...cachedJidForms(conn, jid))
  }
  return senderForms.some((form) => botForms.has(normalize(form)))
}

// Anti-abuse jadibot: semua orang, termasuk owner, hanya boleh
// menautkan nomor pengirimnya sendiri, supaya jadibot tidak dijual
// atau dipakai menautkan nomor orang lain. Sender yang tidak
// ter-resolve ke nomor telepon selalu ditolak.
export function jadibotTargetAllowed(senderNumber, number) {
  return !!senderNumber && !!number && senderNumber === number
}

export function pluginCommandMatches(plugin, command) {
  if (!plugin || !command) return false
  if (plugin.command instanceof RegExp) return plugin.command.test(command)
  if (Array.isArray(plugin.command)) {
    return plugin.command.some((cmd) =>
      cmd instanceof RegExp ? cmd.test(command) : cmd === command
    )
  }
  return typeof plugin.command === 'string' && plugin.command === command
}

export function jadibotPluginAllowed(name, plugin) {
  if (name === 'general-menu.js') return true
  // Plugin jadibot sendiri supaya pemilik nomor bisa .logoutbot dari
  // koneksi jadibotnya. Membuat jadibot dari jadibot tetap ditolak
  // di dalam plugin-nya.
  if (name === 'owner-scanbot.js') return true
  // Infrastruktur tombol/edit supaya tombol downloader tetap jalan.
  // Command hasil tombol tetap melewati pemeriksaan handler.
  if (name === '_templateResponse.js' || name === '_templateResponseEdit.js') return true
  return Array.isArray(plugin?.tags) && plugin.tags.includes('downloader')
}

export function jadibotFileTooBigError(size) {
  const mb = size ? ` (${(size / 1024 / 1024).toFixed(1)} MB)` : ''
  return new Error(
    `File${mb} melebihi batas jadibot 25 MB, jadi tidak dikirim. ` +
    'Pakai bot utama untuk file yang lebih besar.'
  )
}

async function remoteFileSize(url) {
  try {
    const head = await fetch(url, { method: 'HEAD', redirect: 'follow' })
    const length = Number(head.headers.get('content-length'))
    if (Number.isFinite(length) && length > 0) return length
  } catch {}
  try {
    const res = await fetch(url, {
      headers: { Range: 'bytes=0-0' },
      redirect: 'follow'
    })
    const range = res.headers.get('content-range') || ''
    const total = Number(range.split('/')[1])
    try { await res.body?.cancel() } catch {}
    if (Number.isFinite(total) && total > 0) return total
    const length = Number(res.headers.get('content-length'))
    if (res.status === 200 && Number.isFinite(length) && length > 0) return length
  } catch {}
  return 0
}

export async function jadibotMediaSize(value) {
  if (!value) return 0
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return value.length
  if (value instanceof ArrayBuffer) return value.byteLength
  const target = typeof value === 'string' ? value : value.url
  if (Buffer.isBuffer(target) || target instanceof Uint8Array) return target.length
  if (typeof target !== 'string') return 0
  if (/^https?:\/\//i.test(target)) return remoteFileSize(target)
  try {
    if (fs.existsSync(target)) return fs.statSync(target).size
  } catch {}
  return 0
}

export async function assertJadibotSendMessageSize(content) {
  if (!content || typeof content !== 'object') return
  for (const key of ['image', 'video', 'audio', 'document', 'sticker']) {
    if (!(key in content)) continue
    const size = await jadibotMediaSize(content[key])
    if (size > JADIBOT_MAX_FILE_BYTES) throw jadibotFileTooBigError(size)
  }
}

export function installJadibotLimits(sock) {
  sock.isJadibot = true
  if (sock.__jadibotLimitsInstalled) return sock
  const originalSendMessage = sock.sendMessage.bind(sock)
  sock.sendMessage = async (jid, content, options) => {
    await assertJadibotSendMessageSize(content)
    return originalSendMessage(jid, content, options)
  }
  sock.__jadibotLimitsInstalled = true
  return sock
}

// Logout jadibot: koneksi ditutup, session di folder jadibot/<nomor>
// dihapus, dan registry dibersihkan supaya tidak reconnect lagi.
// Dipakai saat user melepas perangkat tertaut sendiri (loggedOut)
// maupun saat command .logoutbot dijalankan.
export function jadibotNumberOf(sock) {
  const raw = sock?.jadibotNumber || sock?.user?.id || ''
  const number = String(raw).split('@')[0].split(':')[0].replace(/[^0-9]/g, '')
  return /^[1-9][0-9]{9,14}$/.test(number) ? number : ''
}

export function findJadibotByNumber(number) {
  if (!(global.conns instanceof Map)) return null
  for (const sock of global.conns.values()) {
    if (jadibotNumberOf(sock) === number) return sock
  }
  return null
}

export function removeJadibotSession(number) {
  if (!/^[1-9][0-9]{9,14}$/.test(String(number || ''))) return false
  try {
    fs.rmSync('./jadibot/' + number, { recursive: true, force: true })
    return true
  } catch {
    return false
  }
}

export async function destroyJadibot(sock, { logout = false } = {}) {
  const number = jadibotNumberOf(sock)
  if (!sock) return number
  if (sock.__jadibotDestroyed) {
    if (number) removeJadibotSession(number)
    return number
  }
  sock.__jadibotDestroyed = true
  if (global.conns instanceof Map) {
    for (const [key, value] of [...global.conns.entries()]) {
      if (value === sock) global.conns.delete(key)
    }
  }
  if (logout && typeof sock.logout === 'function') {
    try {
      await Promise.race([
        sock.logout(),
        new Promise((resolve) => setTimeout(resolve, 5000))
      ])
    } catch {}
  }
  try { sock.ev?.removeAllListeners?.() } catch {}
  try { sock.ws?.close() } catch {}
  try { sock.end?.() } catch {}
  if (number) removeJadibotSession(number)
  return number
}
