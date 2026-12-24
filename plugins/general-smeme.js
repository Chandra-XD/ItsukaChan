import { Sticker } from 'wa-sticker-formatter'
import { execFile } from 'child_process'
import { promisify } from 'util'
import fs from 'fs'
import os from 'os'
import path from 'path'
import crypto from 'crypto'

const execFileAsync = promisify(execFile)

const date = new Date().toLocaleDateString('id', { day: 'numeric', month: 'numeric', year: 'numeric' })
const pack = 'Created by ItsukaBot-Md\n\nOwner : Chandra 3.07\nPanther collab : Rico2378, Skigem Pack'

function wrapText(value, maxChars) {
    const words = String(value || '').trim().replace(/\s+/g, ' ').toUpperCase().split(' ').filter(Boolean)
    if (!words.length) return []
    const lines = []
    let line = ''
    for (let word of words) {
        while (word.length > maxChars) {
            if (line) {
                lines.push(line)
                line = ''
            }
            lines.push(word.slice(0, maxChars))
            word = word.slice(maxChars)
        }
        if (!line) line = word
        else if (`${line} ${word}`.length <= maxChars) line += ` ${word}`
        else {
            lines.push(line)
            line = word
        }
    }
    if (line) lines.push(line)
    if (lines.length > 3) {
        lines.length = 3
        lines[2] = `${lines[2].slice(0, Math.max(0, maxChars - 1))}…`
    }
    return lines
}

function fontSizeFor(lines) {
    const longest = Math.max(0, ...lines.map(line => line.length))
    if (longest <= 14 && lines.length <= 2) return 58
    if (longest <= 20) return 48
    if (longest <= 28) return 40
    return 32
}

async function makeMemePng(image, topText, bottomText) {
    const id = crypto.randomBytes(6).toString('hex')
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), `smeme-${id}-`))
    const input = path.join(dir, 'input')
    const output = path.join(dir, 'output.png')
    try {
        await fs.promises.writeFile(input, image)
        const fontCandidates = [
            '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
            '/usr/share/fonts/TTF/DejaVuSans-Bold.ttf',
            '/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf'
        ]
        const fontFile = fontCandidates.find(file => fs.existsSync(file))
        const filters = ['scale=512:512:force_original_aspect_ratio=increase', 'crop=512:512', 'format=rgba']

        const addText = async (value, position) => {
            const roughLines = wrapText(value, 18)
            const size = fontSizeFor(roughLines)
            const maxChars = Math.max(10, Math.floor(470 / (size * 0.62)))
            const lines = wrapText(value, maxChars)
            for (let i = 0; i < lines.length; i++) {
                const textFile = path.join(dir, `${position}-${i}.txt`)
                await fs.promises.writeFile(textFile, lines[i])
                const lineHeight = Math.round(size * 1.08)
                const y = position === 'top'
                    ? 18 + (i * lineHeight)
                    : 512 - 18 - ((lines.length - i) * lineHeight)
                const options = [
                    fontFile ? `fontfile='${fontFile}'` : '',
                    `textfile='${textFile}'`,
                    `fontsize=${size}`,
                    'fontcolor=white',
                    'borderw=3',
                    'bordercolor=black',
                    'x=(w-text_w)/2',
                    `y=${y}`
                ].filter(Boolean).join(':')
                filters.push(`drawtext=${options}`)
            }
        }

        await addText(topText, 'top')
        await addText(bottomText, 'bottom')
        await execFileAsync('/usr/bin/ffmpeg', [
            '-y', '-i', input,
            '-frames:v', '1',
            '-vf', filters.join(','),
            output
        ], { timeout: 60_000 })
        const png = await fs.promises.readFile(output)
        if (!png.length) throw new Error('hasil meme kosong')
        return png
    } finally {
        await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {})
    }
}

let handler = async (m, { conn, text, usedPrefix, command }) => {
    if (!text) throw `Input *Text*\n\nContoh: ${usedPrefix + command} teks atas|teks bawah`
    const [top = '', bottom = ''] = text.split('|').map(part => part.trim())
    if (!top && !bottom) throw `Input *Text*\n\nContoh: ${usedPrefix + command} teks atas|teks bawah`

    const q = m.quoted ? m.quoted : m
    const mime = (q.msg || q).mimetype || q.mimetype || ''
    const mediaType = q.mediaType || q.mtype || ''
    const isImage = /^image\//i.test(mime) || /image|sticker/i.test(mediaType)
    if (!isImage) {
        throw `Balas gambar atau stiker dengan perintah\n\n${usedPrefix + command} ${top || 'teks atas'}|${bottom || 'teks bawah'}`
    }

    let image
    try {
        image = await q.download?.()
    } catch {}
    if (!Buffer.isBuffer(image) || !image.length) {
        throw 'Gagal download gambarnya, medianya sudah tidak ada di bot. Kirim ulang gambar atau stikernya ya.'
    }

    try {
        const meme = await makeMemePng(image, top, bottom)
        const sticker = await new Sticker(meme, { type: 'full', pack, author: date }).toMessage()
        return conn.sendMessage(m.chat, sticker, { quoted: m })
    } catch (e) {
        console.log('[smeme] gagal membuat meme:', e?.stderr || e)
        throw 'Gagal membuat stiker meme-nya. Coba gambar atau stiker lain ya.'
    }
}

handler.help = ['smeme <teks atas>|<teks bawah>']
handler.tags = ['sticker']
handler.command = /^(smeme|memeg|memegen)$/i

export default handler
