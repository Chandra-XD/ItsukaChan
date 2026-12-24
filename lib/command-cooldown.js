// Cooldown command per user per chat.
//
// Kuncinya chat + semua bentuk JID pengirim (PN dan LID), jadi user
// yang spam di satu chat hanya dirinya yang diabaikan sampai delay
// selesai. User lain di chat yang sama dan chat lain tidak ikut kena.

export const commandCooldownMs = {
  private: 3000,
  group: 5000
}

const store =
  globalThis.__itsukachanCommandCooldowns ||
  (globalThis.__itsukachanCommandCooldowns = new Map())

function normalize(jid) {
  return typeof jid === 'string' ? jid.replace(/:\d+@/, '@') : ''
}

export function checkAndMarkCommandCooldown({
  chat,
  isGroup,
  forms,
  now = Date.now()
}) {
  const cooldownMs = isGroup
    ? commandCooldownMs.group
    : commandCooldownMs.private
  const keys = [
    ...new Set(
      (forms || []).map(normalize).filter(Boolean).map((jid) => `${chat}|${jid}`)
    )
  ]
  if (!chat || !keys.length) return { allowed: true, cooldownMs, remainingMs: 0 }

  // Bersihkan entri lama supaya Map tidak tumbuh terus.
  const maxCooldown = Math.max(commandCooldownMs.private, commandCooldownMs.group)
  for (const [key, at] of store) {
    if (now - at >= maxCooldown) store.delete(key)
  }

  let last = 0
  for (const key of keys) last = Math.max(last, store.get(key) || 0)
  const remainingMs = cooldownMs - (now - last)
  if (last && remainingMs > 0) {
    return { allowed: false, cooldownMs, remainingMs }
  }

  for (const key of keys) store.set(key, now)
  return { allowed: true, cooldownMs, remainingMs: 0 }
}
