const {
    WAProto,
    generateWAMessage,
    areJidsSameUser
} = (await import('@whiskeysockets/baileys'))

const seen = globalThis.__templateResponseSeen || (globalThis.__templateResponseSeen = new Map())

function responseIdAndText(message) {
    const interactive = message?.interactiveResponseMessage?.nativeFlowResponseMessage
    if (interactive?.paramsJson) {
        try {
            const params = JSON.parse(interactive.paramsJson)
            return { id: params.id || params.rowId || '', text: params.description || params.title || '' }
        } catch {}
    }
    return {
        id: message?.buttonsResponseMessage?.selectedButtonId
            || message?.templateButtonReplyMessage?.selectedId
            || message?.listResponseMessage?.singleSelectReply?.selectedRowId
            || '',
        text: message?.buttonsResponseMessage?.selectedDisplayText
            || message?.templateButtonReplyMessage?.selectedDisplayText
            || message?.listResponseMessage?.title
            || ''
    }
}

export async function all(m, chatUpdate) {
    if (!m?.message || m.isBaileys || m.fromMe || m.key?.fromMe) return
    const { id, text } = responseIdAndText(m.message)
    if (!id && !text) return

    const dedupeKey = `${m.chat}|${m.key?.id || ''}|${id || text}`
    if (Date.now() - (seen.get(dedupeKey) || 0) < 30_000) return
    seen.set(dedupeKey, Date.now())
    if (seen.size > 200) seen.delete(seen.keys().next().value)

    let isIdMessage = false
    for (let name in global.plugins || {}) {
        let plugin = global.plugins[name]
        if (!plugin || plugin.disabled || typeof plugin !== 'function' || !plugin.command) continue
        if (!global.opts?.restrict && plugin.tags?.includes('admin')) continue

        const str2Regex = str => str.replace(/[|\\{}()[\]^$+*?.]/g, '\\$&')
        const _prefix = plugin.customPrefix || this.prefix || global.prefix
        const matches = _prefix instanceof RegExp
            ? [[_prefix.exec(id), _prefix]]
            : Array.isArray(_prefix)
                ? _prefix.map(p => {
                    const re = p instanceof RegExp ? p : new RegExp(str2Regex(p))
                    return [re.exec(id), re]
                })
                : typeof _prefix === 'string'
                    ? [[new RegExp(str2Regex(_prefix)).exec(id), new RegExp(str2Regex(_prefix))]]
                    : []
        const match = matches.find(p => p[0]?.[0])
        if (!match) continue

        const usedPrefix = match[0][0]
        const command = (id.replace(usedPrefix, '').trim().split(/\s+/)[0] || '').toLowerCase()
        const isId = plugin.command instanceof RegExp
            ? plugin.command.test(command)
            : Array.isArray(plugin.command)
                ? plugin.command.some(cmd => cmd instanceof RegExp ? cmd.test(command) : cmd === command)
                : typeof plugin.command === 'string'
                    ? plugin.command === command
                    : false
        if (isId) {
            isIdMessage = true
            break
        }
    }

    const messages = await generateWAMessage(m.chat, {
        text: isIdMessage ? id : text,
        mentions: m.mentionedJid || []
    }, {
        userJid: this.user?.id || this.user?.jid,
        quoted: m.quoted?.fakeObj
    })
    messages.key.fromMe = areJidsSameUser(m.sender, this.user?.id || this.user?.jid)
    messages.key.id = m.key.id
    messages.pushName = m.pushName || m.name
    if (m.isGroup) messages.key.participant = messages.participant = m.sender

    this.ev.emit('messages.upsert', {
        ...chatUpdate,
        messages: [WAProto.WebMessageInfo.fromObject(messages)].map(v => (v.conn = this, v)),
        type: 'append'
    })
}
