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

const mbps = bytesPerSecond => ((bytesPerSecond || 0) * 8 / 1e6).toFixed(2)

let speedtestRunning = false

let handler = async (m, { conn, command }) => {
  if (/^ping$/i.test(command)) return m.reply(pingInfo(m))

  // .speed / .speedtest: Ookla Speedtest CLI, hasil dikirim sebagai gambar
  if (speedtestRunning) return m.reply('⏳ Speedtest lagi jalan, tunggu bentar ya.')
  speedtestRunning = true
  await m.reply('_Testing speed pakai Ookla, tunggu bentar..._')
  try {
    let { stdout } = await exec(
      '/usr/local/bin/speedtest --accept-license --accept-gdpr --format=json --progress=no',
      { timeout: 120000, maxBuffer: 1024 * 1024 }
    )
    // Output JSON ada di baris terakhir, sebelumnya bisa ada teks lisensi
    let jsonLine = stdout.trim().split('\n').reverse().find(line => line.trim().startsWith('{'))
    let data = JSON.parse(jsonLine)
    let caption = [
      '🚀 *Speedtest Ookla*',
      '',
      `⬇️ Download: *${mbps(data.download?.bandwidth)} Mbps*`,
      `⬆️ Upload: *${mbps(data.upload?.bandwidth)} Mbps*`,
      `🏓 Ping: *${data.ping?.latency ?? '-'} ms* (jitter ${data.ping?.jitter ?? '-'} ms)`,
      `🖥️ Server: ${data.server?.name || '-'} (${data.server?.location || '-'}, ${data.server?.country || '-'})`,
      `🌐 ISP: ${data.isp || '-'}`,
      data.result?.url ? `🔗 ${data.result.url}` : ''
    ].filter(Boolean).join('\n')

    if (data.result?.url) {
      try {
        return await conn.sendMessage(m.chat, {
          image: { url: `${data.result.url}.png` },
          caption
        }, { quoted: m })
      } catch { /* gambar gagal terkirim, jatuh ke teks di bawah */ }
    }
    return m.reply(caption)
  } catch (e) {
    return m.reply(
      `⚠️ Speedtest gagal jalan${e.killed ? ' (timeout)' : ''}. Coba lagi nanti ya.\n\n` + pingInfo(m)
    )
  } finally {
    speedtestRunning = false
  }
}

handler.help = ['ping', 'speedtest']
handler.tags = ['info']
handler.command = /^(ping|speed|speedtest)$/i
export default handler
