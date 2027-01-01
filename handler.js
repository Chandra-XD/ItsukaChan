import chalk from 'chalk'
import { format } from 'util'
import path, { join } from 'path'
import { fileURLToPath } from 'url'
import { smsg } from './lib/simple.js'
import { cachedJidForms, mentionFor } from './lib/lid.js'
import { checkAndMarkCommandCooldown } from './lib/command-cooldown.js'
import {
  isJadibotConn,
  isJadibotSelfMessage,
  jadibotPluginAllowed,
  pluginCommandMatches
} from './lib/jadibot.js'
import { unwatchFile, watchFile } from 'fs'
import fs from 'fs'

const { WAProto, decryptMessageEdit } = await import('@whiskeysockets/baileys')
const isNumber = (x) => typeof x === 'number' && !isNaN(x)
const delay = (ms) =>
  isNumber(ms) &&
  new Promise((resolve) =>
    setTimeout(function () {
      clearTimeout(this)
      resolve()
    }, ms)
  )


const normalizeJid = (jid) =>
  typeof jid === 'string' ? jid.replace(/:\d+@/, '@') : ''
const identityJids = (conn, values) => {
  const out = new Set()
  const add = (jid) => {
    const normalized = normalizeJid(jid)
    if (!normalized || out.has(normalized)) return
    out.add(normalized)
    const mapped = conn?._lidMap?.[normalized]
    if (mapped) add(mapped)
  }
  for (const value of values || []) add(value)
  return [...out]
}
const participantJids = (participant) => {
  if (typeof participant === 'string') return [normalizeJid(participant)].filter(Boolean)
  return [
    participant?.id,
    participant?.jid,
    participant?.lid,
    participant?.phoneNumber,
    participant?.pn,
    participant?.participant,
    participant?.participantAlt
  ].map(normalizeJid).filter(Boolean)
}
const findParticipant = (participants, jids) =>
  (participants || []).find((participant) =>
    participantJids(participant).some((jid) => jids.includes(jid))
  )
const participantJid = (participant) => participantJids(participant)[0] || ''
const participantDisplay = (participant) => {
  const jid =
    typeof participant === 'object'
      ? participant?.phoneNumber || participant?.pn || participantJid(participant)
      : participantJid(participant)
  return String(jid || '').split('@')[0]
}

export async function handler(chatUpdate) {
  this.msgqueue = this.msgqueue || []
  if (!chatUpdate) return
  this.pushMessage(chatUpdate.messages).catch(console.error)
  let m = chatUpdate.messages[chatUpdate.messages.length - 1]
  if (!m) return
  if (
    m.message?.secretEncryptedMessage ||
    m.message?.protocolMessage ||
    m.message?.editedMessage
  )
    console.log(
      '[edit] upsert',
      m.key?.remoteJid,
      m.key?.id,
      'fromMe=' + !!m.key?.fromMe,
      'keys=' + Object.keys(m.message || {}).join(','),
      'secretEncType=' +
        (m.message?.secretEncryptedMessage?.secretEncType ?? '-'),
      'protoType=' + (m.message?.protocolMessage?.type ?? '-')
    )
  // Pesan hasil edit diproses seperti pesan baru (command hasil edit ikut jalan)
  const _proto = m.message?.protocolMessage
  const _edited =
    m.message?.editedMessage?.message ||
    (_proto?.editedMessage &&
    (_proto.type === 14 || _proto.type === 'MESSAGE_EDIT')
      ? _proto.editedMessage
      : null)
  // Fallback dekripsi edit SecretEncrypted: process-message bawaan paket
  // salah menentukan originalSenderJid saat targetKey.remoteJid = LID bot
  // sendiri (tanpa participant), sehingga AES-GCM gagal diam-diam dan
  // messages.update editedMessage tidak pernah terbit. Dekripsi sendiri
  // dengan mencoba kombinasi JID pengirim/editor yang masuk akal.
  const _sec = m.message?.secretEncryptedMessage
  if (_sec && _sec.secretEncType === 2 && !m.key?.fromMe && decryptMessageEdit) {
    try {
      const target = _sec.targetMessageKey || {}
      const candidates = []
      const mem = this.inMemoryStore
      if (mem?.messages) for (const list of Object.values(mem.messages)) { const f=list?.get?.(target.id); if(f) candidates.push(f) }
      for (const chat of Object.values(this.chats || {})) { const f=chat?.messages?.[target.id]; if(f) candidates.push(f) }
      const original = candidates.find(c=>c?.message?.messageContextInfo?.messageSecret) || candidates[0]
      const secret = original?.message?.messageContextInfo?.messageSecret
      console.log("[edit] fallback targetKey=", JSON.stringify(target), "originalKey=", JSON.stringify(original?.key||null), "secret=", !!secret)
      if (secret) {
        const jids = new Set()
        const add=(j)=>{ if(!j) return; jids.add(j); jids.add(j.replace(/:\\d+@/,"@")) }
        for (const k of [m.key, target, original?.key]) { add(k?.participantAlt); add(k?.remoteJidAlt); add(k?.participant); add(k?.remoteJid) }
        add(this.user?.id); add(this.user?.lid)
        try {
          const lm=this.signalRepository?.lidMapping
          for (const j of [...jids]) {
            if (j.endsWith("@lid") && lm?.getPNForLID) add(await lm.getPNForLID(j))
            if (j.endsWith("@s.whatsapp.net") && lm?.getLIDForPN) add(await lm.getLIDForPN(j))
          }
        } catch {}
        let done=false
        for (const orig of jids) for (const editor of jids) {
          try {
            const inner = decryptMessageEdit({encPayload:_sec.encPayload, encIv:_sec.encIv},
              {originalSenderJid:orig, originalMsgId:target.id, editEncKey:secret, editorJid:editor})
            const editedInner = inner?.protocolMessage?.editedMessage
            if (!editedInner) continue
            console.log("[edit] fallback BERHASIL orig=",orig,"editor=",editor)
            m = {...m, key:{...m.key, id:target.id}, message:editedInner}
            done=true; break
          } catch {}
        }
        if (!done) console.log("[edit] fallback gagal semua kombinasi", [...jids].join(","))
      }
    } catch(e) { console.error("[edit] fallback error", e) }
  }
  if (_edited) {
    if (m.key?.fromMe) return // edit dari bot sendiri, jangan diproses (anti loop)
    m = {
      ...m,
      key: { ...m.key, id: _proto?.key?.id || m.key.id },
      message: _edited
    }
  }
  if (global.db.data == null) await global.loadDatabase()
  try {
    m = smsg(this, m) || m
    if (!m) return
    m.exp = 0
    m.limit = false
    try {
      // TODO: use loop to insert data instead of this
      let user = global.db.data.users[m.sender]
      if (typeof user !== 'object') global.db.data.users[m.sender] = {}
      if (user) {
        if (!isNumber(user.exp)) user.exp = 0
        if (!isNumber(user.limit)) user.limit = 50
        if (!isNumber(user.joinlimit)) user.joinlimit = 1
        if (!isNumber(user.money)) user.money = 1000000
        if (!isNumber(user.bank)) user.bank = 1000000
        if (!isNumber(user.lastclaim)) user.lastclaim = 0
        if (!('registered' in user)) user.registered = false
        if (!user.registered) {
          if (!('name' in user)) user.name = m.name
          if (!isNumber(user.age)) user.age = -1
          if (!isNumber(user.regTime)) user.regTime = -1
        }
        if (!isNumber(user.afk)) user.afk = -1
        if (!('afkReason' in user)) user.afkReason = ''
        if (!('pasangan' in user)) user.pasangan = ''
        if (!('banned' in user)) user.banned = false
        if (!('premium' in user)) user.premium = false
        if (!('created' in user)) user.created = false
        if (!isNumber(user.premiumDate)) user.premiumDate = 0
        if (!isNumber(user.bannedDate)) user.bannedDate = 0
        if (!isNumber(user.level)) user.level = 0
        if (!isNumber(user.pc)) user.pc = 0
        if (!('role' in user)) user.role = 'Beginner'
        if (!('autolevelup' in user)) user.autolevelup = true
        if (!isNumber(user.lastweekly)) user.lastweekly = 0
        if (!isNumber(user.lastmonthly)) user.lastmonthly = 0
        if (!isNumber(user.reglast)) user.reglast = 0
        if (!isNumber(user.unreglast)) user.unreglast = 0
        if (!isNumber(user.snlast)) user.snlast = 0
      } else
        db.data.users[m.sender] = {
          exp: 0,
          limit: 50,
          joinlimit: 1,
          money: 100000,
          bank: 100000,
          lastclaim: 0,
          registered: false,
          name: m.name,
          age: -1,
          regTime: -1,
          afk: -1,
          afkReason: '',
          pasangan: '',
          banned: false,
          premium: false,
          created: false,
          pc: 0,
          level: 0,
          role: 'Beginner',
          autolevelup: true,
          lastweekly: 0,
          lastmonthly: 0,
          reglast: 0,
          unreglast: 0,
          snlast: 0
        }
      let chat = db.data.chats[m.chat]
      if (typeof chat !== 'object') db.data.chats[m.chat] = {}
      if (chat) {
        if (!('isBanned' in chat)) chat.isBanned = false
        if (!('welcome' in chat)) chat.welcome = false
        if (!('detect' in chat)) chat.detect = false
        if (!('sWelcome' in chat)) chat.sWelcome = ''
        if (!('sBye' in chat)) chat.sBye = ''
        if (!('sPromote' in chat)) chat.sPromote = ''
        if (!('sDemote' in chat)) chat.sDemote = ''
        if (!('delete' in chat)) chat.delete = true
        if (!('antiLink' in chat)) chat.antiLink = false
        if (!('antiBot' in chat)) chat.antiBot = false
        if (!('antiSticker' in chat)) chat.antiSticker = false
        if (!('stiker' in chat)) chat.stiker = false
        if (!('mute' in chat)) chat.mute = true
        if (!('viewonce' in chat)) chat.viewonce = false
        if (!('useDocument' in chat)) chat.useDocument = false
        if (!('nsfw' in chat)) chat.nsfw = false
        if (!('premnsfw' in chat)) chat.premnsfw = false
        if (!('premium' in chat)) chat.premium = false
        if (!('premiumTime' in chat)) chat.premiumTime = false
        if (!isNumber(chat.expired)) chat.expired = 0
      } else
        db.data.chats[m.chat] = {
          isBanned: false,
          welcome: false,
          detect: false,
          sWelcome: '',
          sBye: '',
          sPromote: '',
          sDemote: '',
          delete: true,
          antiLink: false,
          antiBot: false,
          stiker: false,
          mute: true,
          antiSticker: false,
          viewonce: false,
          useDocument: false,
          nsfw: false,
          premnsfw: false,
          premium: false,
          premiumTime: false,
          expired: 0
        }
      let settings = db.data.settings[this.user.jid]
      if (typeof settings !== 'object') db.data.settings[this.user.jid] = {}
      if (settings) {
        if ((!'anticall') in settings) settings.anticall = true
        if (!('self' in settings)) settings.self = false
        if (!('autoread' in settings)) settings.autoread = false
        if (!('restrict' in settings)) settings.restrict = false
        if ((!'autoreset') in settings) settings.autoreset = true
        if (!isNumber(settings.autoresetTime))
          settings.autoresetTime = new Date() * 1 + 3600000 * 720
        if ((!'backup') in settings) settings.backup = true
        if (!isNumber(settings.backupTime)) settings.backupTime = 0
        if (!isNumber(settings.status)) settings.status = 0
      } else
        db.data.settings[this.user.jid] = {
          anticall: true,
          self: false,
          autoread: false,
          restrict: false,
          autoreset: true,
          autoresetTime: new Date() * 1 + 3600000 * 720,
          status: true,
          backup: true,
          backupTime: 0,
          status: 0
        }
    } catch (e) {
      console.error(e)
    }

    const validOwners = (global.owner || []).filter(([number]) => String(number).replace(/[^0-9]/g, '').length >= 10)
    const ownerLids = validOwners.map((o) => o[3]).filter((lid) => lid && String(lid).replace(/[^0-9]/g, '').length >= 10).map((lid) => String(lid).includes('@') ? String(lid) : lid + '@lid')
    const isROwner =
      ownerLids.includes(m.sender) ||
      [
        conn.decodeJid(global.conn.user.id),
        ...validOwners.map(([number]) => number)
      ]
        .map((v) => v.replace(/[^0-9]/g, '') + '@s.whatsapp.net')
        .includes(m.sender)
    const isOwner = isROwner || m.fromMe
    const isMods =
      isOwner ||
      global.mods
        .map((v) => v.replace(/[^0-9]/g, '') + '@s.whatsapp.net')
        .includes(m.sender)
    const isPrems = isROwner || db.data.users[m.sender].premium

    if (opts['nyimak']) return
    if (opts['pconly'] && m.chat.endsWith('g.us') && !isPrems) return
    if (opts['gconly'] && !m.chat.endsWith('g.us') && !isPrems) return
    if (opts['swonly'] && m.chat !== 'status@broadcast') return
    if (typeof m.text !== 'string') m.text = ''

    if (!isOwner && opts['self']) return
    if (m.text && !(isMods || isPrems)) {
      let queque = this.msgqueue,
        time = 1000 * 5
      const previousID = queque[queque.length - 1]
      queque.push(m.id || m.key.id)
      setInterval(async function () {
        if (queque.indexOf(previousID) === -1) clearInterval(this)
        await delay(time)
      }, time)
    }

    if (m.isBaileys) return
    if (m.chat.endsWith('broadcast')) return
    const jadibot = isJadibotConn(this)
    if (jadibot && !isJadibotSelfMessage(this, m)) return
    if (jadibot && m.text) {
      const prefixMatch = global.prefix?.exec(m.text)
      if (prefixMatch) {
        const command = m.text
          .slice(prefixMatch[0].length)
          .trim()
          .split(/\s+/)[0]
          ?.toLowerCase()
        const allowed =
          /^(m|menu|help|\?|logoutbot)$/i.test(command || '') ||
          Object.entries(global.plugins || {}).some(
            ([name, plugin]) =>
              jadibotPluginAllowed(name, plugin) &&
              pluginCommandMatches(plugin, command)
          )
        if (command && !allowed) {
          await this.reply(
            m.chat,
            'Jadibot ini hanya bisa memakai fitur downloader. Ketik .menu untuk melihat daftar downloader. Batas file 25 MB.',
            m
          ).catch(() => {})
          return
        }
      }
    }
    m.exp += Math.ceil(Math.random() * 10)
    let usedPrefix
    let _user =
      global.db.data && global.db.data.users && global.db.data.users[m.sender]

    let groupMetadata =
      (m.isGroup
        ? (conn.chats[m.chat] || {}).metadata ||
          (await this.groupMetadata(m.chat).catch((_) => null))
        : {}) || {}
    let participants = (m.isGroup ? groupMetadata.participants : []) || []
    const senderJids = identityJids(this, [
      m.sender,
      m.participant,
      m.participantAlt,
      m.key?.participant,
      m.key?.participantAlt
    ])
    const botJids = identityJids(this, [
      this.user?.id,
      this.user?.lid,
      this.user?.jid,
      global.conn?.user?.id,
      global.conn?.user?.lid,
      global.conn?.user?.jid
    ])
    let user = m.isGroup ? findParticipant(participants, senderJids) : {}
    let bot = m.isGroup ? findParticipant(participants, botJids) : {}
    // Metadata grup yang tersimpan bisa basi setelah promosi/demosi atau
    // perubahan mode alamat LID/PN. Ambil ulang untuk command dan bila
    // pengirim/bot belum ditemukan, supaya status admin tidak salah baca.
    if (m.isGroup && (global.prefix?.test(m.text || '') || !user || !bot)) {
      const fresh = await this.groupMetadata(m.chat).catch((_) => null)
      if (fresh?.participants) {
        groupMetadata = fresh
        participants = fresh.participants || []
        if (conn.chats[m.chat]) conn.chats[m.chat].metadata = fresh
        user = findParticipant(participants, senderJids)
        bot = findParticipant(participants, botJids)
      }
    }
    user = user || {}
    bot = bot || {}
    const isRAdmin = user?.admin == 'superadmin' || false
    const isAdmin = isRAdmin || user?.admin == 'admin' || user?.admin === true
    const isBotAdmin =
      bot?.admin == 'admin' || bot?.admin == 'superadmin' || bot?.admin === true

    const ___dirname = path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      './plugins'
    )
    for (let name in global.plugins) {
      let plugin = global.plugins[name]
      if (!plugin) continue
      if (plugin.disabled) continue
      // owner-scanbot diizinkan di jadibot hanya supaya pemilik nomor
      // bisa .logoutbot; membuat jadibot dari jadibot ditolak plugin.
      if (jadibot && name !== 'owner-scanbot.js' && !jadibotPluginAllowed(name, plugin)) continue
      const __filename = join(___dirname, name)
      if (typeof plugin.all === 'function') {
        try {
          await plugin.all.call(this, m, {
            chatUpdate,
            __dirname: ___dirname,
            __filename
          })
        } catch (e) {
          console.error(e)
          for (let [jid] of global.owner.filter(
            ([number, _, isDeveloper]) => isDeveloper && String(number).replace(/[^0-9]/g, '').length >= 10
          )) {
            let data = (await conn.onWhatsApp(jid))[0] || {}
            if (data.exists)
              m.reply(
                `*Plugin:* ${name}\n*Sender:* wa.me/${m.sender.split`@`[0]}\n*Chat:* ${m.chat}\n*Command:* ${m.text}\n\n\`\`\`${format(e)}\`\`\``.trim(),
                data.jid
              )
          }
        }
      }

      if (!opts['restrict']) {
        if (plugin.tags && plugin.tags.includes('admin')) {
          continue
        }
      }

      const str2Regex = (str) => str.replace(/[|\\{}()[\]^$+*?.]/g, '\\$&')
      let _prefix = plugin.customPrefix
        ? plugin.customPrefix
        : conn.prefix
          ? conn.prefix
          : global.prefix
      let match = (
        _prefix instanceof RegExp // RegExp Mode?
          ? [[_prefix.exec(m.text), _prefix]]
          : Array.isArray(_prefix) // Array?
            ? _prefix.map((p) => {
                let re =
                  p instanceof RegExp // RegExp in Array?
                    ? p
                    : new RegExp(str2Regex(p))
                return [re.exec(m.text), re]
              })
            : typeof _prefix === 'string' // String?
              ? [
                  [
                    new RegExp(str2Regex(_prefix)).exec(m.text),
                    new RegExp(str2Regex(_prefix))
                  ]
                ]
              : [[[], new RegExp()]]
      ).find((p) => p[1])
      if (typeof plugin.before === 'function')
        if (
          await plugin.before.call(this, m, {
            match,
            conn: this,
            participants,
            groupMetadata,
            user,
            bot,
            isROwner,
            isOwner,
            isRAdmin,
            isAdmin,
            isBotAdmin,
            isPrems,
            chatUpdate,
            __dirname: ___dirname,
            __filename
          })
        )
          continue
      if (typeof plugin !== 'function') continue
      if ((usedPrefix = (match[0] || '')[0])) {
        let noPrefix = m.text.replace(usedPrefix, '')
        let [command, ...args] = noPrefix.trim().split` `.filter((v) => v)
        args = args || []
        let _args = noPrefix.trim().split` `.slice(1)
        let text = _args.join` `
        command = (command || '').toLowerCase()
        let fail = plugin.fail || global.dfail // When failed
        let isAccept =
          plugin.command instanceof RegExp // RegExp Mode?
            ? plugin.command.test(command)
            : Array.isArray(plugin.command) // Array?
              ? plugin.command.some((cmd) =>
                  cmd instanceof RegExp // RegExp in Array?
                    ? cmd.test(command)
                    : cmd === command
                )
              : typeof plugin.command === 'string' // String?
                ? plugin.command === command
                : false

        if (!isAccept) continue
        m.plugin = name
        if (
          m.chat in global.db.data.chats ||
          m.sender in global.db.data.users
        ) {
          let chat = global.db.data.chats[m.chat]
          let user = global.db.data.users[m.sender]
          if (name != 'owner-unbanchat.js' && chat?.isBanned) return // Except this
          if (name != 'owner-unbanuser.js' && user?.banned) return
        }
        if (plugin.rowner && plugin.owner && !(isROwner || isOwner)) {
          // Both Owner
          continue
        }
        if (plugin.rowner && !isROwner) {
          // Real Owner
          continue
        }
        if (plugin.owner && !isOwner) {
          // Number Owner
          continue
        }
        if (plugin.mods && !isMods) {
          // Moderator
          fail('mods', m, this)
          continue
        }
        if (plugin.premium && !isPrems) {
          // Premium
          fail('premium', m, this)
          continue
        }
        if (plugin.group && !m.isGroup) {
          // Group Only
          fail('group', m, this)
          continue
        } else if (plugin.botAdmin && !isBotAdmin) {
          // You Admin
          fail('botAdmin', m, this)
          continue
        } else if (plugin.admin && !isAdmin) {
          // User Admin
          fail('admin', m, this)
          continue
        }
        if (plugin.private && m.isGroup) {
          // Private Chat Only
          fail('private', m, this)
          continue
        }
        if (plugin.register == true && _user.registered == false) {
          // Butuh daftar?
          fail('unreg', m, this)
          continue
        }
        m.isCommand = true
        let xp = 'exp' in plugin ? parseInt(plugin.exp) : 17 // XP Earning per command
        if (xp) m.exp += xp
        if (
          !isPrems &&
          plugin.limit &&
          global.db.data.users[m.sender].limit < plugin.limit * 1
        ) {
          this.reply(m.chat, `Limit anda habis`, m)
          continue // Limit habis
        }
        let extra = {
          match,
          usedPrefix,
          noPrefix,
          _args,
          args,
          command,
          text,
          conn: this,
          participants,
          groupMetadata,
          user,
          bot,
          isROwner,
          isOwner,
          isRAdmin,
          isAdmin,
          isBotAdmin,
          isPrems,
          chatUpdate,
          __dirname: ___dirname,
          __filename
        }
        try {
          // Cooldown per user per chat untuk user biasa saja.
          // Owner dan premium bebas delay. User yang spam dikasih
          // react ❌ saja biar ketahuan lagi cooldown, user lain di
          // chat yang sama tetap dibalas.
          if (!isOwner && !isPrems) {
            const forms = [
              ...senderJids,
              ...senderJids.flatMap((jid) => cachedJidForms(this, jid))
            ]
            const cooldown = checkAndMarkCommandCooldown({
              chat: m.chat,
              isGroup: m.isGroup,
              forms
            })
            if (!cooldown.allowed) {
              await this.sendMessage(m.chat, {
                react: { text: '❌', key: m.key }
              }).catch(() => {})
              return
            }
          }
          await plugin.call(this, m, extra)
          if (!isPrems) m.limit = m.limit || plugin.limit || false
        } catch (e) {
          // Error occured
          m.error = e
          console.error(e)
          if (e) {
            let text = format(e)
            for (let key of Object.values(global.APIKeys))
              text = text.replace(new RegExp(key, 'g'), '#HIDDEN#')
            if (e.name) {
              for (let [jid] of global.owner.filter(
                ([number, _, isDeveloper]) => isDeveloper && String(number).replace(/[^0-9]/g, '').length >= 10
              )) {
                let data = (await conn.onWhatsApp(jid))[0] || {}
                if (data.exists)
                  m.reply(
                    `*Plugin:* ${m.plugin}\n*Sender:* wa.me/${m.sender.split`@`[0]}\n*Chat:* ${m.chat}\n*Command:* ${usedPrefix}${command} ${args.join(' ')}\n\n\`\`\`${text}\`\`\``.trim(),
                    data.jid
                  )
              }
            }
            m.reply(String(e))
          }
        } finally {
          if (typeof plugin.after === 'function') {
            try {
              await plugin.after.call(this, m, extra)
            } catch (e) {
              console.error(e)
            }
          }
        }
        break
      }
    }
  } catch (e) {
    console.error(e)
  } finally {
    if (m.text) {
      const quequeIndex = this.msgqueue.indexOf(m.id || m.key.id)
      if (quequeIndex !== -1) this.msgqueue.splice(quequeIndex, 1)
    }
    let user,
      stats = global.db.data.stats
    if (m) {
      if (m.sender && (user = global.db.data.users[m.sender])) {
        user.exp += m.exp
        user.limit -= m.limit * 1
      }
      let stat
      if (m.plugin) {
        let rn = [
          'unavailable',
          'available',
          'composing',
          'recording',
          'paused'
        ]
        let jd = rn[Math.floor(Math.random() * rn.length)]
        await this.sendPresenceUpdate(jd, m.chat)
        let now = +new Date()
        if (m.plugin in stats) {
          stat = stats[m.plugin]
          if (!isNumber(stat.total)) stat.total = 1
          if (!isNumber(stat.success)) stat.success = m.error != null ? 0 : 1
          if (!isNumber(stat.last)) stat.last = now
          if (!isNumber(stat.lastSuccess))
            stat.lastSuccess = m.error != null ? 0 : now
        } else
          stat = stats[m.plugin] = {
            total: 1,
            success: m.error != null ? 0 : 1,
            last: now,
            lastSuccess: m.error != null ? 0 : now
          }
        stat.total += 1

        stat.last = now
        if (m.error == null) {
          stat.success += 1
          stat.lastSuccess = now
        }
      }
    }

    try {
      if (!opts['noprint'])
        await (
          await import(`./lib/print.js?update=${Date.now()}`)
        ).default(m, this)
    } catch (e) {
      console.log(m, m.quoted, e)
    }
    if (opts['autoread']) await this.readMessages([m.key])
  }
}

export async function participantsUpdate({ id, participants, action }) {
  if (opts['self']) return
  if (this.isInit) return
  if (global.db.data == null) await loadDatabase()
  const chat = global.db.data.chats[id] || {}
  const list = (participants || []).filter(Boolean)
  if (!list.length) return
  switch (action) {
    case 'add':
    case 'remove': {
      if (!chat.welcome) break
      const groupMetadata =
        (await this.groupMetadata(id).catch((_) => null)) ||
        (conn.chats[id] || {}).metadata ||
        {}
      for (const participant of list) {
        const user = participantJid(participant)
        if (!user) continue
        const display = participantDisplay(participant)
        const template =
          action === 'add'
            ? chat.sWelcome || this.welcome || conn.welcome || 'Selamat datang, @user!'
            : chat.sBye || this.bye || conn.bye || 'Selamat tinggal, @user!'
        const text = template
          .replaceAll('@subject', groupMetadata.subject || (await this.getName(id).catch((_) => '')) || '')
          .replaceAll('@desc', groupMetadata.desc?.toString() || 'unknown')
          .replaceAll('@user', '@' + display)
        await this.sendMessage(id, { text, mentions: [user] }).catch(console.error)
      }
      break
    }
    case 'promote':
    case 'demote': {
      if (!chat.detect) break
      for (const participant of list) {
        const user = participantJid(participant)
        if (!user) continue
        const template =
          action === 'promote'
            ? chat.sPromote || this.spromote || conn.spromote || '@user sekarang admin'
            : chat.sDemote || this.sdemote || conn.sdemote || '@user sekarang bukan admin'
        const text = template.replaceAll('@user', '@' + participantDisplay(participant))
        await this.sendMessage(id, { text, mentions: [user] }).catch(console.error)
      }
      break
    }
  }
}

export async function groupsUpdate(groupsUpdate) {
  if (opts['self']) return
  for (const groupUpdate of groupsUpdate) {
    const id = groupUpdate.id
    if (!id) continue
    let chats = global.db.data.chats[id],
      text = ''
    if (!chats?.detect) continue
    if (groupUpdate.desc)
      text = (
        chats.sDesc ||
        this.sDesc ||
        conn.sDesc ||
        '```Description has been changed to```\n@desc'
      ).replace('@desc', groupUpdate.desc)
    if (groupUpdate.subject)
      text = (
        chats.sSubject ||
        this.sSubject ||
        conn.sSubject ||
        '```Subject has been changed to```\n@subject'
      ).replace('@subject', groupUpdate.subject)
    if (groupUpdate.icon)
      text = (
        chats.sIcon ||
        this.sIcon ||
        conn.sIcon ||
        '```Icon has been changed to```'
      ).replace('@icon', groupUpdate.icon)
    if (groupUpdate.revoke)
      text = (
        chats.sRevoke ||
        this.sRevoke ||
        conn.sRevoke ||
        '```Group link has been changed to```\n@revoke'
      ).replace('@revoke', groupUpdate.revoke)
    if (!text) continue
    await this.sendMessage(id, { text, mentions: this.parseMention(text) })
  }
}

export async function messagesUpdate(updates) {
  for (let { key, update } of updates || []) {
    try {
      console.log(
        '[edit] messages.update',
        key?.remoteJid,
        key?.id,
        'fromMe=' + !!key?.fromMe,
        'participant=' + (key?.participant || '-'),
        'updateKeys=' + Object.keys(update || {}).join(','),
        'messageKeys=' + Object.keys(update?.message || {}).join(',')
      )
      const edited =
        update?.message?.editedMessage?.message ||
        update?.message?.protocolMessage?.editedMessage ||
        null
      if (!edited || !key?.remoteJid) continue
      if (key.fromMe) continue // edit dari bot sendiri, anti loop
      // dedup: update yang sama jangan diproses dua kali
      this._editedSeen = this._editedSeen || new Map()
      const stamp = update.messageTimestamp || ''
      const text =
        edited.conversation ||
        edited.extendedTextMessage?.text ||
        edited.imageMessage?.caption ||
        edited.videoMessage?.caption ||
        ''
      const dedupKey = [key.remoteJid, key.id, stamp, text].join('|')
      const now = Date.now()
      for (let [k, t] of this._editedSeen)
        if (now - t > 10 * 60 * 1000) this._editedSeen.delete(k)
      if (this._editedSeen.has(dedupKey)) continue
      this._editedSeen.set(dedupKey, now)
      let original = null
      try {
        original = this.loadMessage?.(key.id)
      } catch {}
      const synthetic = {
        key,
        message: edited,
        messageTimestamp: update.messageTimestamp || Math.floor(now / 1000),
        pushName: original?.pushName || '',
        participant: key.participant || original?.participant
      }
      console.log('[edit] proses command hasil edit:', text)
      await handler.call(this, {
        messages: [synthetic],
        type: 'notify',
        isEdited: true
      })
    } catch (e) {
      console.error(e)
    }
  }
}

export async function presenceUpdate(presenceUpdate) {
  const id = presenceUpdate.id
  const sender = Object.keys(presenceUpdate?.presences || {})[0]
  const status = presenceUpdate.presences?.[sender]?.lastKnownPresence
  if (!sender || status !== 'composing') return
  const botJids = [this.user?.id, this.user?.lid, this.user?.jid]
    .map((jid) => String(jid || '').replace(/:\d+@/, '@')).filter(Boolean)
  if (botJids.includes(String(sender).replace(/:\d+@/, '@'))) return

  // Presence bisa datang sebagai LID sementara data AFK tersimpan di
  // bawah nomornya, atau sebaliknya. Cek semua bentuk yang dikenal.
  const users = global.db?.data?.users || {}
  let user = users[sender]
  if (!user || !(user.afk > -1)) {
    for (const form of cachedJidForms(this, sender)) {
      if (users[form]?.afk > -1) {
        user = users[form]
        break
      }
    }
  }
  if (!user || !(user.afk > -1)) return
  // Mengetik yang memicu .afk itu sendiri tidak boleh langsung
  // membatalkan AFK yang baru saja dimulai.
  if (Date.now() - user.afk < 10_000) return

  if (user.banned) {
    user.afk = -1
    user.afkReason = 'User Banned Afk'
    return
  }

  console.log('AFK - TICK')
  // Mention harus nomor asli hasil resolve LID. Digit LID bukan nomor
  // telepon; kalau PN tidak ketemu, pakai nama saja tanpa mention.
  const mention = await mentionFor(this, sender, user.name)
  const timeAfk = Math.max(0, new Date() - user.afk)
  const duration =
    [
      [Math.floor(timeAfk / 86400000), 'day(s)'],
      [Math.floor(timeAfk / 3600000) % 24, 'hour(s)'],
      [Math.floor(timeAfk / 60000) % 60, 'minute(s)'],
      [Math.floor(timeAfk / 1000) % 60, 'second(s)']
    ]
      .filter(([value]) => value)
      .map(([value, unit]) => `${value} ${unit}`)
      .join(' ') || '0 second(s)'
  const caption = `\n${mention.text} berhenti afk, dia sedang mengetik\n\nAlasan: ${
    user.afkReason ? user.afkReason : 'No Reason'
  }\nSelama ${duration} Yang Lalu\n`

  user.afk = -1
  user.afkReason = ''
  await this.reply(id, caption, null, {
    mentions: mention.mentions
  })
}

export async function deleteUpdate(message) {
  try {
    const { fromMe, id, participant } = message
    if (fromMe) return
    let msg = this.serializeM(this.loadMessage(id))
    if (!msg) return
    let chat = global.db.data.chats[msg.chat] || {}
    if (!chat.antiDelete) return
    await this.reply(
      msg.chat,
      `
Detected @${participant.split`@`[0]} deleted message
To turn off this feature, type
*.disable delete*
`.trim(),
      msg,
      { mentions: [participant] }
    )
    this.copyNForward(msg.chat, msg).catch((e) => console.log(e, msg))
  } catch (e) {
    console.error(e)
  }
}

// ===== Event tambahan itsliaaa/baileys =====
// Semua handler defensif: payload apa pun tidak boleh bikin bot error.
const _log = (name, msg) => console.log('[event]', name, msg || '')
const _arr = (x) => (Array.isArray(x) ? x : x ? [x] : [])

export const extraEventHandlers = {
  'messaging-history.set': async function (data) {
    try {
      const chats = data?.chats || []
      const contacts = data?.contacts || []
      const messages = data?.messages || []
      this.chats = this.chats || {}
      for (const c of chats) {
        const id = this.decodeJid?.(c.id) || c.id
        if (id && id !== 'status@broadcast')
          this.chats[id] = { ...(this.chats[id] || {}), ...c, id, isChats: true }
      }
      for (const c of contacts) {
        const id = this.decodeJid?.(c.id) || c.id
        if (id && id !== 'status@broadcast')
          this.chats[id] = { ...(this.chats[id] || {}), ...c, id }
      }
      _log('messaging-history.set', chats.length + ' chat, ' + contacts.length + ' kontak, ' + messages.length + ' pesan, isLatest=' + !!data?.isLatest)
    } catch (e) { console.error(e) }
  },
  'messaging-history.status': async function (data) {
    _log('messaging-history.status', JSON.stringify(data || {}).slice(0, 200))
  },
  'chats.update': async function (updates) {
    try {
      this.chats = this.chats || {}
      for (const u of _arr(updates)) {
        const id = this.decodeJid?.(u.id) || u.id
        if (!id) continue
        this.chats[id] = { ...(this.chats[id] || {}), ...u, id }
      }
    } catch (e) { console.error(e) }
  },
  'chats.delete': async function (ids) {
    try {
      for (const raw of _arr(ids)) {
        const id = this.decodeJid?.(raw?.id || raw) || raw?.id || raw
        if (id && this.chats) delete this.chats[id]
      }
      _log('chats.delete', _arr(ids).length + ' chat')
    } catch (e) { console.error(e) }
  },
  'chats.lock': async function (data) {
    try {
      for (const u of _arr(data)) {
        const id = this.decodeJid?.(u.id || u.jid) || u.id || u.jid
        if (id && this.chats?.[id]) this.chats[id].locked = u.locked ?? u.lock ?? true
      }
      _log('chats.lock', JSON.stringify(data || {}).slice(0, 150))
    } catch (e) { console.error(e) }
  },
  'lid-mapping.update': async function (data) {
    try {
      this._lidMap = this._lidMap || {}
      for (const p of _arr(data?.pairs || data)) {
        if (p?.lid && p?.pn) this._lidMap[p.lid] = p.pn
        if (p?.lid && p?.pn) this._lidMap[p.pn] = p.lid
      }
      _log('lid-mapping.update', Object.keys(this._lidMap).length + ' mapping')
    } catch (e) { console.error(e) }
  },
  'contacts.update': async function (updates) {
    try {
      this.chats = this.chats || {}
      for (const u of _arr(updates)) {
        const id = this.decodeJid?.(u.id) || u.id
        if (!id || id === 'status@broadcast') continue
        this.chats[id] = { ...(this.chats[id] || {}), ...u, id }
      }
    } catch (e) { console.error(e) }
  },
  'messages.delete': async function (data) {
    try {
      // anti-delete ditangani deleteUpdate lewat message.delete internal
      const keys = data?.keys || _arr(data)
      _log('messages.delete', keys.length + ' pesan')
    } catch (e) { console.error(e) }
  },
  'messages.media-update': async function (updates) {
    _log('messages.media-update', _arr(updates).length + ' media')
  },
  'messages.reaction': async function (reactions) {
    try {
      this._reactions = this._reactions || []
      for (const r of _arr(reactions)) {
        this._reactions.push({ key: r.key, reaction: r.reaction, at: Date.now() })
      }
      if (this._reactions.length > 200) this._reactions.splice(0, this._reactions.length - 200)
    } catch (e) { console.error(e) }
  },
  'message-receipt.update': async function (updates) {
    try {
      this._receipts = this._receipts || {}
      for (const u of _arr(updates)) {
        if (u?.key?.id) this._receipts[u.key.id] = u.receipt || u
      }
      const ids = Object.keys(this._receipts)
      if (ids.length > 500) for (const id of ids.slice(0, ids.length - 500)) delete this._receipts[id]
    } catch (e) { console.error(e) }
  },
  'groups.upsert': async function (groups) {
    try {
      this.chats = this.chats || {}
      for (const g of _arr(groups)) {
        const id = this.decodeJid?.(g.id) || g.id
        if (!id) continue
        this.chats[id] = { ...(this.chats[id] || {}), id, subject: g.subject || this.chats[id]?.subject || '', metadata: g, isChats: true }
      }
      _log('groups.upsert', _arr(groups).length + ' grup')
    } catch (e) { console.error(e) }
  },
  'group.join-request': async function (data) {
    try {
      this._joinRequests = this._joinRequests || []
      for (const r of _arr(data)) {
        this._joinRequests.push({ ...r, at: Date.now() })
        _log('group.join-request', (r.id || r.groupId || '') + ' dari ' + (r.participant || r.author || r.jid || ''))
      }
      if (this._joinRequests.length > 200) this._joinRequests.splice(0, this._joinRequests.length - 200)
    } catch (e) { console.error(e) }
  },
  'group.member-tag.update': async function (data) {
    try {
      this._memberTags = this._memberTags || {}
      for (const r of _arr(data)) {
        const gid = r.groupId || r.id
        if (gid) this._memberTags[gid + '|' + (r.participant || '')] = r.label || r.tag || ''
        _log('group.member-tag.update', gid + ' ' + (r.participant || '') + ' label=' + (r.label || ''))
      }
    } catch (e) { console.error(e) }
  },
  'blocklist.set': async function (data) {
    try {
      this._blocklist = new Set(_arr(data?.blocklist || data).map((j) => this.decodeJid?.(j) || j))
      _log('blocklist.set', this._blocklist.size + ' nomor')
    } catch (e) { console.error(e) }
  },
  'blocklist.update': async function (data) {
    try {
      this._blocklist = this._blocklist || new Set()
      for (const j of _arr(data?.blocklist || data)) {
        const jid = this.decodeJid?.(j?.jid || j) || j?.jid || j
        if (!jid) continue
        if (data?.type === 'remove' || j?.type === 'remove') this._blocklist.delete(jid)
        else this._blocklist.add(jid)
      }
      _log('blocklist.update', this._blocklist.size + ' nomor')
    } catch (e) { console.error(e) }
  },
  call: async function (calls) {
    try {
      for (const c of _arr(calls)) {
        _log('call', (c.from || '') + ' status=' + (c.status || ''))
        const settings = global.db?.data?.settings?.[this.user?.jid] || {}
        const anticall = settings.anticall !== false
        if (anticall && c.status === 'offer' && c.id && c.from && typeof this.rejectCall === 'function') {
          await this.rejectCall(c.id, c.from).catch((e) => console.error(e))
          _log('call', 'ditolak anticall: ' + c.from)
        }
      }
    } catch (e) { console.error(e) }
  },
  'labels.edit': async function (data) {
    try {
      this._labels = this._labels || {}
      for (const l of _arr(data)) {
        const id = l.id || l.labelId
        if (!id) continue
        if (l.deleted) delete this._labels[id]
        else this._labels[id] = { ...(this._labels[id] || {}), ...l }
      }
      _log('labels.edit', Object.keys(this._labels).length + ' label')
    } catch (e) { console.error(e) }
  },
  'labels.association': async function (data) {
    try {
      this._labelAssoc = this._labelAssoc || []
      for (const a of _arr(data)) this._labelAssoc.push({ ...a, at: Date.now() })
      if (this._labelAssoc.length > 500) this._labelAssoc.splice(0, this._labelAssoc.length - 500)
      _log('labels.association', _arr(data).length + ' asosiasi')
    } catch (e) { console.error(e) }
  },
  'newsletter.reaction': async function (data) {
    _log('newsletter.reaction', JSON.stringify(data || {}).slice(0, 150))
  },
  'newsletter.view': async function (data) {
    _log('newsletter.view', JSON.stringify(data || {}).slice(0, 150))
  },
  'newsletter-participants.update': async function (data) {
    try {
      this._newsletter = this._newsletter || {}
      for (const u of _arr(data)) {
        const id = u.id || u.jid || u.newsletterId
        if (id) this._newsletter[id] = { ...(this._newsletter[id] || {}), participants: u }
      }
      _log('newsletter-participants.update', _arr(data).length + ' update')
    } catch (e) { console.error(e) }
  },
  'newsletter-settings.update': async function (data) {
    try {
      this._newsletter = this._newsletter || {}
      for (const u of _arr(data)) {
        const id = u.id || u.jid || u.newsletterId
        if (id) this._newsletter[id] = { ...(this._newsletter[id] || {}), settings: u }
      }
      _log('newsletter-settings.update', _arr(data).length + ' update')
    } catch (e) { console.error(e) }
  },
  'settings.update': async function (data) {
    try {
      this._waSettings = { ...(this._waSettings || {}), ...(data || {}) }
      _log('settings.update', JSON.stringify(data || {}).slice(0, 150))
    } catch (e) { console.error(e) }
  }
}

global.dfail = (type, m, conn) => {
  let msg = {
    rowner: 'This command can only be used by _*OWWNER!1!1!*_',
    owner: 'This command can only be used by _*Owner Bot*_!',
    mods: 'This command can only be used by _*Moderator*_ !',
    premium: 'This command is only for _*Premium*_ members!',
    group: 'This command can only be used in groups!',
    private: 'This command can only be used in Private Chat!',
    admin: 'Perintah ini hanya untuk *admin grup*!',
    botAdmin: 'Bot bukan admin di grup ini. Jadikan bot admin dulu untuk memakai perintah ini!',
    unreg:
      'Silahkan daftar untuk menggunakan fitur ini dengan cara mengetik:\n\n*#daftar nama.umur*\n\nContoh: *#daftar Manusia.16*',
    restrict: 'This feature is *disabled*!'
  }[type]
  if (msg)
    return conn.reply(m.chat, msg, {
      key: { participant: '0@s.whatsapp.net', remoteJid: 'status@broadcast' },
      message: { pollCreationMessage: { name: `Simple Bot WhatsApp` } }
    })
}

let file = global.__filename(import.meta.url, true)
watchFile(file, async () => {
  unwatchFile(file)
  console.log(chalk.redBright("Update 'handler.js'"))
  if (global.reloadHandler) console.log(await global.reloadHandler())
})
