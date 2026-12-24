// Resolve LID ke nomor telepon (PN) buat mention.
//
// WhatsApp sekarang sering mengirim pengirim sebagai LID
// (contoh: 123456789012345@lid). Digit LID itu BUKAN nomor telepon,
// jadi mention yang dibuat dari digitnya akan menunjuk ke nomor lain.
// Helper ini mencari PN aslinya lewat mapping Baileys, cache
// lid-mapping, atau daftar owner di config. Kalau PN tidak ketemu,
// mention tidak dibuat sama sekali daripada men-tag nomor yang salah.

function decode(conn, jid) {
  if (!jid) return ''
  jid = String(jid)
  try {
    jid = conn?.decodeJid ? conn.decodeJid(jid) : jid
  } catch {}
  return String(jid).replace(/:\d+@/, '@')
}

function asPnJid(value) {
  if (!value) return ''
  value = String(value).replace(/:\d+@/, '@')
  if (value.endsWith('@s.whatsapp.net')) return value
  // Digit LID bukan nomor telepon, jangan pernah diubah jadi PN.
  if (value.includes('@')) return ''
  const digits = value.replace(/[^0-9]/g, '')
  return digits.length >= 10 ? digits + '@s.whatsapp.net' : ''
}

function asLidJid(value) {
  if (!value) return ''
  value = String(value).replace(/:\d+@/, '@')
  if (value.endsWith('@lid')) return value
  if (value.includes('@')) return ''
  const digits = value.replace(/[^0-9]/g, '')
  return digits.length >= 10 ? digits + '@lid' : ''
}

function ownerPair(jid) {
  for (const owner of global.owner || []) {
    const number = String(owner?.[0] || '').replace(/[^0-9]/g, '')
    if (number.length < 10) continue
    const pn = number + '@s.whatsapp.net'
    const lid = owner?.[3] ? asLidJid(owner[3]) : ''
    if (jid === pn || (lid && jid === lid)) return { pn, lid }
  }
  return null
}

// PN JID asli dari sebuah JID, atau '' kalau tidak ketemu.
export async function resolvePnJid(conn, jid) {
  jid = decode(conn, jid)
  if (!jid) return ''
  if (jid.endsWith('@s.whatsapp.net')) return jid
  if (!jid.endsWith('@lid')) return ''

  const cached = asPnJid(conn?._lidMap?.[jid])
  if (cached) return cached

  try {
    const pn = asPnJid(await conn?.signalRepository?.lidMapping?.getPNForLID?.(jid))
    if (pn) return pn
  } catch {}

  return ownerPair(jid)?.pn || ''
}

// Semua bentuk JID dari orang yang sama (asli, PN, LID), buat lookup
// data user yang mungkin tersimpan di bawah bentuk yang berbeda.
export async function jidForms(conn, jid) {
  jid = decode(conn, jid)
  const forms = new Set(jid ? [jid] : [])
  const pn = await resolvePnJid(conn, jid)
  if (pn) forms.add(pn)

  let lid = jid.endsWith('@lid') ? jid : asLidJid(conn?._lidMap?.[pn])
  if (!lid && pn) {
    try {
      lid = asLidJid(await conn?.signalRepository?.lidMapping?.getLIDForPN?.(pn))
    } catch {}
  }
  if (!lid) lid = ownerPair(jid)?.lid || ownerPair(pn)?.lid || ''
  if (lid) forms.add(lid)

  return [...forms]
}

// Bentuk JID dari cache/owner saja, tanpa lookup async. Buat jalur
// yang jalan di setiap pesan/presence biar tidak berat.
export function cachedJidForms(conn, jid) {
  jid = decode(conn, jid)
  const forms = new Set(jid ? [jid] : [])
  const cached = conn?._lidMap?.[jid]
  const cachedPn = asPnJid(cached)
  const cachedLid = asLidJid(cached)
  if (cachedPn) forms.add(cachedPn)
  if (cachedLid) forms.add(cachedLid)
  const pair = ownerPair(jid)
  if (pair?.pn) forms.add(pair.pn)
  if (pair?.lid) forms.add(pair.lid)
  return [...forms]
}

function cleanName(name) {
  name = String(name || '').trim()
  // getName untuk LID/nomor tak dikenal bisa balik nomor terformat,
  // itu bukan nama dan tidak boleh dipakai sebagai tag.
  if (!name || name.includes('@')) return ''
  if (name.replace(/[^0-9]/g, '').length >= 9 && /^[+\d\s().-]+$/.test(name)) return ''
  return name
}

// Teks mention yang aman: "@<nomor asli>" + mentions [PN JID] kalau PN
// ketemu, selain itu nama biasa tanpa mention.
export async function mentionFor(conn, jid, fallbackName = '') {
  const pn = await resolvePnJid(conn, jid)
  if (pn) {
    return { text: '@' + pn.split('@')[0], mentions: [pn], jid: pn }
  }

  let name = cleanName(fallbackName)
  if (!name) {
    try {
      name = cleanName(await conn?.getName?.(decode(conn, jid)))
    } catch {}
  }
  return { text: name || 'Pengguna', mentions: [], jid: '' }
}
