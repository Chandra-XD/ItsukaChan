import FormData from 'form-data'
import { execFile } from 'child_process'
import { promisify } from 'util'
import fs from 'fs'
import os from 'os'
import path from 'path'

const execFileAsync = promisify(execFile)

async function imageSize(buffer) {
  const tmp = path.join(os.tmpdir(), `hd-size-${Date.now()}-${Math.random().toString(36).slice(2)}`)
  await fs.promises.writeFile(tmp, buffer)
  try {
    const { stdout } = await execFileAsync('/usr/bin/ffprobe', [
      '-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'stream=width,height', '-of', 'csv=p=0', tmp
    ])
    const [width, height] = stdout.trim().split(',').map(Number)
    if (!width || !height) throw new Error('ukuran gambar tidak terbaca')
    return { width, height }
  } finally {
    fs.promises.unlink(tmp).catch(() => {})
  }
}

async function upscale(buffer, scale = 2) {
  const { width, height } = await imageSize(buffer)
  const maxSide = 4096
  let targetWidth = width * scale
  let targetHeight = height * scale
  if (Math.max(targetWidth, targetHeight) > maxSide) {
    const ratio = maxSide / Math.max(targetWidth, targetHeight)
    targetWidth = Math.round(targetWidth * ratio)
    targetHeight = Math.round(targetHeight * ratio)
  }
  if (targetWidth <= width && targetHeight <= height) {
    throw new Error('gambar sudah besar, tidak perlu di-HD-kan lagi')
  }
  const name = `upscale-${Date.now()}`
  const form = new FormData()
  form.append('name', name)
  form.append('imageName', name)
  form.append('desiredHeight', String(targetHeight))
  form.append('desiredWidth', String(targetWidth))
  form.append('outputFormat', 'png')
  form.append('compressionLevel', 'none')
  form.append('anime', 'false')
  form.append('image_file', buffer, { filename: `${name}.png`, contentType: 'image/png' })

  const res = await fetch('https://api.upscalepics.com/upscale-to-size', {
    method: 'POST',
    headers: {
      ...form.getHeaders(),
      origin: 'https://upscalepics.com',
      referer: 'https://upscalepics.com/'
    },
    body: form.getBuffer(),
    signal: AbortSignal.timeout(120000)
  })
  if (!res.ok) throw new Error(`layanan upscale balas ${res.status}`)
  const data = await res.json().catch(() => null)
  const url = data?.processed_image_url || data?.bgRemoved
  if (!url || data?.error) throw new Error('layanan upscale tidak mengembalikan gambar')

  const imgRes = await fetch(url, { signal: AbortSignal.timeout(120000) })
  if (!imgRes.ok) throw new Error(`gagal ambil hasil upscale (${imgRes.status})`)
  const result = Buffer.from(await imgRes.arrayBuffer())
  if (result.length < 1000 || result[0] !== 0x89 || result[1] !== 0x50) {
    throw new Error('hasil upscale bukan gambar yang valid')
  }
  return { buffer: result, from: `${width}x${height}`, to: `${targetWidth}x${targetHeight}` }
}

async function localFilter(buffer, filter) {
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2)}`
  const input = path.join(os.tmpdir(), `hd-in-${stamp}`)
  const output = path.join(os.tmpdir(), `hd-out-${stamp}.jpg`)
  await fs.promises.writeFile(input, buffer)
  try {
    await execFileAsync('/usr/bin/ffmpeg', [
      '-y', '-i', input, '-vf', filter, '-frames:v', '1', '-q:v', '2', output
    ], { timeout: 60000 })
    return await fs.promises.readFile(output)
  } finally {
    fs.promises.unlink(input).catch(() => {})
    fs.promises.unlink(output).catch(() => {})
  }
}

let handler = async (m, { conn, command, text }) => {
  conn.enhancer = conn.enhancer || {}
  if (m.sender in conn.enhancer) throw 'Masih ada proses yang belum selesai, mohon tunggu beberapa saat...'
  const q = m.quoted ? m.quoted : m
  const mime = (q.msg || q).mimetype || q.mediaType || ''
  if (!mime) throw 'Fotonya? Reply gambar lalu ketik perintahnya.'
  if (!/image\/(jpe?g|png|webp)/.test(mime)) throw `Mime ${mime} tidak support, kirim gambar jpeg/png/webp.`

  conn.enhancer[m.sender] = true
  await conn.sendMessage(m.chat, { react: { text: '🕑', key: m.key } }).catch(() => {})
  try {
    const img = await q.download?.()
    if (!img?.length) throw new Error('gambarnya sudah tidak ada di bot, kirim ulang gambarnya lalu reply lagi')

    if (command === 'colorize') {
      const result = await localFilter(img, 'eq=saturation=1.6:contrast=1.05')
      await conn.sendFile(m.chat, result, 'colorize.jpg', 'Selesai, warnanya dinaikkan.', m)
    } else if (command === 'dehaze') {
      const result = await localFilter(img, 'eq=contrast=1.25:brightness=-0.03:saturation=1.15,unsharp=5:5:0.8')
      await conn.sendFile(m.chat, result, 'dehaze.jpg', 'Selesai, kabutnya dikurangi.', m)
    } else {
      const scale = /\b4\b/.test(text || '') ? 4 : 2
      const { buffer, from, to } = await upscale(img, scale)
      await conn.sendFile(m.chat, buffer, 'hd.png', `Selesai di-HD-kan ${scale}x, dari ${from} jadi ${to}.`, m)
    }
    await conn.sendMessage(m.chat, { react: { text: '✅', key: m.key } }).catch(() => {})
  } catch (e) {
    await conn.sendMessage(m.chat, { react: { text: '❌', key: m.key } }).catch(() => {})
    throw `Proses gagal: ${e.message || e}`
  } finally {
    delete conn.enhancer[m.sender]
  }
}
handler.help = handler.alias = ['hd', 'hdr', 'unblur', 'remini', 'colorize', 'dehaze']
handler.tags = ['tools']
handler.command = /^(hd|hdr|unblur|remini|colorize|dehaze)$/i
export default handler
