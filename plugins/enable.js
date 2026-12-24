let handler = async (m, { conn, usedPrefix, command, args, isOwner, isAdmin, isROwner }) => {
    const isEnable = /^(enable|true|turnon|on|1)$/i.test(command)
    let type = (args[0] || '').toLowerCase()
    type = { privateonly: 'pconly', grouponly: 'gconly', statusonly: 'swonly', restrick: 'restrict' }[type] || type
    const options = ['welcome', 'detect', 'delete', 'antidelete', 'document', 'public', 'antilink', 'simi', 'restrict', 'nyimak', 'autoread', 'pconly', 'gconly', 'swonly']
    if (!options.includes(type)) {
        return m.reply(`Pilihan:\n${options.map(option => `${usedPrefix}${command} ${option}`).join('\n')}`)
    }

    if (!global.db.data.chats[m.chat]) global.db.data.chats[m.chat] = {}
    const chat = global.db.data.chats[m.chat]
    const botJid = conn.user?.jid || conn.user?.id
    if (!global.db.data.settings[botJid]) global.db.data.settings[botJid] = {}
    const bot = global.db.data.settings[botJid]
    let scope = 'chat ini'

    const needGroupAdmin = () => {
        if (!m.isGroup) throw 'Perintah ini hanya bisa dipakai di grup.'
        if (!(isAdmin || isOwner)) throw 'Hanya admin grup atau owner yang bisa mengubah pengaturan ini.'
    }
    const needOwner = () => {
        if (!isOwner) throw 'Hanya owner yang bisa mengubah pengaturan ini.'
    }
    const needROwner = () => {
        if (!isROwner) throw 'Hanya owner utama yang bisa mengubah pengaturan ini.'
    }

    switch (type) {
        case 'welcome':
            needGroupAdmin()
            chat.welcome = isEnable
            break
        case 'detect':
            needGroupAdmin()
            chat.detect = isEnable
            break
        case 'delete':
            if (m.isGroup) needGroupAdmin()
            chat.delete = isEnable
            break
        case 'antidelete':
            if (m.isGroup) needGroupAdmin()
            chat.delete = !isEnable
            break
        case 'document':
            if (m.isGroup) needGroupAdmin()
            chat.useDocument = isEnable
            break
        case 'antilink':
            needGroupAdmin()
            chat.antiLink = isEnable
            break
        case 'public':
            needROwner()
            global.opts.self = !isEnable
            scope = 'bot'
            break
        case 'simi':
            needROwner()
            chat.premnsfw = isEnable
            break
        case 'restrict':
            needOwner()
            bot.restrict = isEnable
            global.opts.restrict = isEnable
            scope = 'bot'
            break
        case 'nyimak':
            needROwner()
            global.opts.nyimak = isEnable
            scope = 'bot'
            break
        case 'autoread':
            needROwner()
            global.opts.autoread = isEnable
            scope = 'bot'
            break
        case 'pconly':
            needROwner()
            global.opts.pconly = isEnable
            scope = 'bot'
            break
        case 'gconly':
            needROwner()
            global.opts.gconly = isEnable
            scope = 'bot'
            break
        case 'swonly':
            needROwner()
            global.opts.swonly = isEnable
            scope = 'bot'
            break
    }

    await m.reply(`*${type}* sekarang *${isEnable ? 'aktif' : 'nonaktif'}* untuk ${scope}.`)
}
handler.help = ['enable', 'disable']
handler.tags = ['owner']
handler.command = /^((en|dis)able|(tru|fals)e|(turn)?o(n|ff)|[01])$/i
export default handler
