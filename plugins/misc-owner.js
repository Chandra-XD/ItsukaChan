let handler = async (m, { conn, usedPrefix }) => {
  const owners = (global.owner || [])
    .map(([number, name]) => ({
      number: String(number).replace(/[^0-9]/g, ''),
      name: (name || '').trim()
    }))
    .filter((o) => o.number.length >= 10)

  if (!owners.length) {
    return conn.reply(m.chat, 'Owner belum diatur di config.', m)
  }

  const botName = global.namebot || 'ItsukaChan'
  const list = owners
    .map((o, i) => `${i + 1}. ${o.name || 'Owner'} — wa.me/${o.number}`)
    .join('\n')

  const text =
    `👑 *Owner ${botName}*\n\n` +
    `Halo! Ini kontak owner bot ini. ` +
    `Silakan hubungi kalau ada keperluan penting, ` +
    `tolong jangan spam ya 🙏\n\n` +
    `${list}`

  // Pesan interaktif: tombol chat owner + menu, fallback teks biasa
  try {
    const nativeFlow = owners.map((o) => ({
      text: `💬 Chat ${o.name || 'Owner'}`,
      url: `https://wa.me/${o.number}`
    }))
    nativeFlow.push({ text: '📋 Menu', id: `${usedPrefix || '.'}menu` })
    await conn.sendInteractive(
      m.chat,
      { text, footer: botName, nativeFlow },
      m
    )
  } catch {
    await conn.reply(m.chat, text, m)
  }

  // Kontak vcard tetap dikirim biar gampang disimpan
  const contacts = owners.map((o) => {
    const display = o.name || 'Owner'
    return {
      displayName: display,
      vcard:
        `BEGIN:VCARD\nVERSION:3.0\n` +
        `N:;${display};;;\nFN:${display}\n` +
        `ORG:Owner ${botName}\n` +
        `item1.TEL;waid=${o.number}:+${o.number}\n` +
        `item1.X-ABLabel:Owner ${botName}\nEND:VCARD`
    }
  })
  await conn.sendMessage(
    m.chat,
    {
      contacts: {
        displayName:
          owners.length === 1
            ? owners[0].name || 'Owner'
            : `${owners.length} kontak owner`,
        contacts
      }
    },
    { quoted: m }
  )
}
handler.help = ['owner', 'creator']
handler.tags = ['info']
handler.command = /^(creator|owner)$/i
export default handler
