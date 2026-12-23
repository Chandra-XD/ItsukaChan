import cp, { exec as _exec } from 'child_process'
import { promisify } from 'util'
import os from 'os'

let exec = promisify(_exec).bind(cp)

function formatUptime(seconds) {
  seconds = Math.floor(seconds)
  let d = Math.floor(seconds / 86400)
  let h = Math.floor((seconds % 86400) / 3600)
  let m = Math.floor((seconds % 3600) / 60)
  let s = seconds % 60
  return [d && `${d} hari`, h && `${h} jam`, m && `${m} menit`, `${s} detik`]
    .filter(Boolean)
    .join(' ')
}

function pingInfo(m) {
  let now = Date.now()
  let sent = Number(m.messageTimestamp) * 1000
  let respon = sent && sent <= now ? `${now - sent} ms` : '-'
  let mem = process.memoryUsage()
  return [
    '🏓 *Pong!*',
    '',
    `⚡ Respon: ${respon}`,
    `⏱️ Uptime bot: ${formatUptime(process.uptime())}`,
    `🖥️ Uptime server: ${formatUptime(os.uptime())}`,
    `💾 RAM bot: ${(mem.rss / 1024 / 1024).toFixed(1)} MB`,
    `🧠 RAM server: ${((os.totalmem() - os.freemem()) / 1024 / 1024 / 1024).toFixed(2)} / ${(os.totalmem() / 1024 / 1024 / 1024).toFixed(2)} GB`,
    `⚙️ Node: ${process.version} (${process.platform} ${process.arch})`
  ].join('\n')
}

let handler = async (m, { conn, command }) => {
  if (/^ping$/i.test(command)) return m.reply(pingInfo(m))

  // .speed / .speedtest
  let bin = ''
  try {
    let { stdout } = await exec(
      'command -v speedtest || command -v speedtest-cli',
      { timeout: 5000 }
    )
    bin = stdout.trim().split('\n')[0]
  } catch {}

  if (!bin) {
    return m.reply(
      '⚠️ Speedtest CLI belum terinstall di server ini, jadi tes kecepatan internet nggak bisa jalan.\n\n' +
        pingInfo(m)
    )
  }

  await m.reply('_Testing speed..._')
  try {
    let args = bin.endsWith('speedtest-cli') ? '--simple' : '--accept-license'
    let { stdout, stderr } = await exec(`${bin} ${args}`, { timeout: 90000 })
    let out = (stdout || stderr || '').trim()
    return conn.reply(m.chat, out || 'Speedtest selesai tapi nggak ada output.', m)
  } catch (e) {
    let out = ((e.stdout || '') + (e.stderr || '')).trim()
    return m.reply(
      out ||
        `⚠️ Speedtest gagal jalan${e.killed ? ' (timeout)' : ''}. Coba lagi nanti ya.`
    )
  }
}

handler.help = ['ping', 'speedtest']
handler.tags = ['info']
handler.command = /^(ping|speed|speedtest)$/i
export default handler
