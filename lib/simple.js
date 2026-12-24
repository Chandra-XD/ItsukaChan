import { Jimp } from 'jimp'
import path from 'path'
import { toAudio } from './converter.js'
import chalk from 'chalk'
import fetch from 'node-fetch'
import PhoneNumber from 'awesome-phonenumber'
import fs from 'fs'
import util from 'util'
import { fileTypeFromBuffer } from 'file-type'
import { format } from 'util'
import { fileURLToPath } from 'url'
import store from './store.js'
import {
  JADIBOT_MAX_FILE_BYTES,
  jadibotFileTooBigError
} from './jadibot.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

/**
 * @type {import('@whiskeysockets/baileys')}
 */
const {
  makeWASocket: _makeWASocket,
  makeWALegacySocket,
  WAProto,
  downloadContentFromMessage,
  jidDecode,
  areJidsSameUser,
  generateForwardMessageContent,
  generateWAMessageFromContent,
  WAMessageStubType,
  getBinaryNodeChild,
  extractMessageContent,
  jidNormalizedUser
} = await import('@whiskeysockets/baileys')

import * as baileys from '@whiskeysockets/baileys'

export function makeWASocket(connectionOptions, options = {}) {
  /**
   * @type {import('@whiskeysockets/baileys').WASocket | import('@whiskeysockets/baileys').WALegacySocket}
   */
  let conn = _makeWASocket(connectionOptions)

  let sock = Object.defineProperties(conn, {
    chats: {
      value: { ...(options.chats || {}) },
      writable: true
    },
    decodeJid: {
      value(jid) {
        if (!jid || typeof jid !== 'string')
          return (!nullish(jid) && jid) || null
        return jid.decodeJid()
      }
    },
    logger: {
      get() {
        return {
          info(...args) {
            console.log(
              chalk.bold.bgRgb(51, 204, 51)('INFO '),
              `[${chalk.rgb(255, 255, 255)(new Date().toUTCString())}]:`,
              chalk.cyan(format(...args))
            )
          },
          error(...args) {
            console.log(
              chalk.bold.bgRgb(247, 38, 33)('ERROR '),
              `[${chalk.rgb(255, 255, 255)(new Date().toUTCString())}]:`,
              chalk.rgb(255, 38, 0)(format(...args))
            )
          },
          warn(...args) {
            console.log(
              chalk.bold.bgRgb(255, 153, 0)('WARNING '),
              `[${chalk.rgb(255, 255, 255)(new Date().toUTCString())}]:`,
              chalk.redBright(format(...args))
            )
          },
          trace(...args) {
            console.log(
              chalk.grey('TRACE '),
              `[${chalk.rgb(255, 255, 255)(new Date().toUTCString())}]:`,
              chalk.white(format(...args))
            )
          },
          debug(...args) {
            console.log(
              chalk.bold.bgRgb(66, 167, 245)('DEBUG '),
              `[${chalk.rgb(255, 255, 255)(new Date().toUTCString())}]:`,
              chalk.white(format(...args))
            )
          }
        }
      },
      enumerable: true
    },
    getFile: {
      /**
       * getBuffer hehe
       * @param {fs.PathLike} PATH
       * @param {Boolean} saveToFile
       */
      async value(PATH, saveToFile = false) {
        let res, filename
        const data = Buffer.isBuffer(PATH)
          ? PATH
          : PATH instanceof ArrayBuffer
            ? PATH.toBuffer()
            : /^data:.*?\/.*?;base64,/i.test(PATH)
              ? Buffer.from(PATH.split`,`[1], 'base64')
              : /^https?:\/\//.test(PATH)
                ? await (res = await fetch(PATH)).buffer()
                : fs.existsSync(PATH)
                  ? ((filename = PATH), fs.readFileSync(PATH))
                  : typeof PATH === 'string'
                    ? PATH
                    : Buffer.alloc(0)
        if (!Buffer.isBuffer(data))
          throw new TypeError('Result is not a buffer')
        const type = (await fileTypeFromBuffer(data)) || {
          mime: 'application/octet-stream',
          ext: '.bin'
        }
        if (data && saveToFile && !filename)
          ((filename = path.join(
            __dirname,
            '../tmp/' + new Date() * 1 + '.' + type.ext
          )),
            await fs.promises.writeFile(filename, data))
        return {
          res,
          filename,
          ...type,
          data,
          deleteFile() {
            return filename && fs.promises.unlink(filename)
          }
        }
      },
      enumerable: true
    },
    waitEvent: {
      /**
       * waitEvent
       * @param {String} eventName
       * @param {Boolean} is
       * @param {Number} maxTries
       */
      value(eventName, is = () => true, maxTries = 25) {
        //Idk why this exist?
        return new Promise((resolve, reject) => {
          let tries = 0
          let on = (...args) => {
            if (++tries > maxTries) reject('Max tries reached')
            else if (is()) {
              conn.ev.off(eventName, on)
              resolve(...args)
            }
          }
          conn.ev.on(eventName, on)
        })
      }
    },
    sendFile: {
      /**
       * Send Media/File with Automatic Type Specifier
       * @param {String} jid
       * @param {String|Buffer} path
       * @param {String} filename
       * @param {String} caption
       * @param {import('@whiskeysockets/baileys').WAProto.WebMessageInfo} quoted
       * @param {Boolean} ptt
       * @param {Object} options
       */
      async value(
        jid,
        path,
        filename = '',
        caption = '',
        quoted,
        ptt = false,
        options = {}
      ) {
        let type = await conn.getFile(path, true)
        let { res, data: file, filename: pathFile } = type
        if (conn.isJadibot && file.length > JADIBOT_MAX_FILE_BYTES)
          throw jadibotFileTooBigError(file.length)
        if ((res && res.status !== 200) || file.length <= 65536) {
          try {
            throw { json: JSON.parse(file.toString()) }
          } catch (e) {
            if (e.json) throw e.json
          }
        }
        const fileSize = fs.statSync(pathFile).size / 1024 / 1024
        if (fileSize >= 100) throw new Error('File size is too big!')
        let opt = {}
        if (quoted) opt.quoted = quoted
        if (!type) options.asDocument = true
        let mtype = '',
          mimetype = options.mimetype || type.mime,
          convert
        if (
          /webp/.test(type.mime) ||
          (/image/.test(type.mime) && options.asSticker)
        )
          mtype = 'sticker'
        else if (
          /image/.test(type.mime) ||
          (/webp/.test(type.mime) && options.asImage)
        )
          mtype = 'image'
        else if (/video/.test(type.mime)) mtype = 'video'
        else if (/audio/.test(type.mime))
          ((convert = await toAudio(file, type.ext)),
            (file = convert.data),
            (pathFile = convert.filename),
            (mtype = 'audio'),
            (mimetype = options.mimetype || 'audio/ogg; codecs=opus'))
        else mtype = 'document'
        if (options.asDocument) mtype = 'document'

        delete options.asSticker
        delete options.asLocation
        delete options.asVideo
        delete options.asDocument
        delete options.asImage

        let message = {
          ...options,
          caption,
          ptt,
          [mtype]: { url: pathFile },
          mimetype,
          fileName: filename || pathFile.split('/').pop()
        }
        /**
         * @type {import('@whiskeysockets/baileys').WAProto.WebMessageInfo}
         */
        let m
        try {
          m = await conn.sendMessage(jid, message, { ...opt, ...options })
        } catch (e) {
          console.error(e)
          m = null
        } finally {
          if (!m)
            m = await conn.sendMessage(
              jid,
              { ...message, [mtype]: file },
              { ...opt, ...options }
            )
          file = null // releasing the memory
          return m
        }
      },
      enumerable: true
    },
    sendContact: {
      /**
       * Send Contact
       * @param {String} jid
       * @param {String[][]|String[]} data
       * @param {import('@whiskeysockets/baileys').WAProto.WebMessageInfo} quoted
       * @param {Object} options
       */
      async value(jid, data, quoted, options) {
        if (!Array.isArray(data[0]) && typeof data[0] === 'string')
          data = [data]
        let contacts = []
        for (let [number, name] of data) {
          number = number.replace(/[^0-9]/g, '')
          let njid = number + '@s.whatsapp.net'
          let biz =
            (await conn.getBusinessProfile(njid).catch((_) => null)) || {}
          let vcard = `
BEGIN:VCARD
VERSION:3.0
N:;${name.replace(/\n/g, '\\n')};;;
FN:${name.replace(/\n/g, '\\n')}
TEL;type=CELL;type=VOICE;waid=${number}:${PhoneNumber('+' + number).getNumber('international')}${
            biz.description
              ? `
X-WA-BIZ-NAME:${(conn.chats[njid]?.vname || conn.getName(njid) || name).replace(/\n/, '\\n')}
X-WA-BIZ-DESCRIPTION:${biz.description.replace(/\n/g, '\\n')}
`.trim()
              : ''
          }
END:VCARD
        `.trim()
          contacts.push({ vcard, displayName: name })
        }
        return await conn.sendMessage(
          jid,
          {
            ...options,
            contacts: {
              ...options,
              displayName:
                (contacts.length >= 2
                  ? `${contacts.length} kontak`
                  : contacts[0].displayName) || null,
              contacts
            }
          },
          { quoted, ...options }
        )
      },
      enumerable: true
    },
    resize: {
      value(buffer, ukur1, ukur2) {
        return new Promise(async (resolve, reject) => {
          var baper = await Jimp.read(buffer)
          var ab = await baper
            .resize(ukur1, ukur2)
            .getBufferAsync(Jimp.MIME_JPEG)
          resolve(ab)
        })
      }
    },
    reply: {
      /**
       * Reply to a message
       * @param {String} jid
       * @param {String|Buffer} text
       * @param {import('@whiskeysockets/baileys').WAProto.WebMessageInfo} quoted
       * @param {Object} options
       */
      value(jid, text = '', quoted, options) {
        return Buffer.isBuffer(text)
          ? conn.sendFile(jid, text, 'file', '', quoted, false, options)
          : conn.sendMessage(jid, { ...options, text }, { quoted, ...options })
      }
    },

    // ===== Helper tambahan sesuai README itsliaaa/baileys =====
    baileys: { value: baileys, enumerable: true },
    tokenizeCode: { value: baileys.tokenizeCode, enumerable: true },
    getImageProcessingLibrary: { value: baileys.getImageProcessingLibrary, enumerable: true },
    prepareWAMessageMedia: { value: baileys.prepareWAMessageMedia, enumerable: true },
    downloadMediaMessage: { value: baileys.downloadMediaMessage, enumerable: true },
    getAggregateVotesInPollMessage: { value: baileys.getAggregateVotesInPollMessage, enumerable: true },
    getAggregateResponsesInEventMessage: { value: baileys.getAggregateResponsesInEventMessage, enumerable: true },
    makeInMemoryStore: { value: baileys.makeInMemoryStore, enumerable: true },
    sendText: {
      // text + mentions/mentionAll/linkPreview/favicon/externalAdReply/ai/secureMetaServiceLabel
      async value(jid, text = '', quoted, options = {}) {
        return conn.sendMessage(jid, { text, ...options }, { quoted })
      },
      enumerable: true
    },
    sendMentionAll: {
      async value(jid, text = '', quoted, options = {}) {
        return conn.sendMessage(jid, { text, mentionAll: true, ...options }, { quoted })
      },
      enumerable: true
    },
    sendInvoice: {
      // README: invoice belum didukung penuh, content diteruskan apa adanya
      async value(jid, content = {}, quoted, options = {}) {
        return conn.sendMessage(jid, { ...content }, { quoted, ...options })
      },
      enumerable: true
    },
    sendPollUpdate: {
      async value(jid, key, vote, quoted, options = {}) {
        return conn.sendMessage(jid, { pollUpdate: { metadata: options.metadata || {}, key: key?.key || key, vote } }, { quoted })
      },
      enumerable: true
    },
    sendStatusMention: {
      async value(jids, content = {}, quoted, options = {}) {
        const message = typeof content === 'string' ? { text: content } : { ...content }
        return conn.sendMessage([].concat(jids), message, { quoted, ...options })
      },
      enumerable: true
    },
    sendRaw: {
      async value(jid, content = {}, quoted, options = {}) {
        return conn.sendMessage(jid, { ...content, raw: true }, { quoted, ...options })
      },
      enumerable: true
    },
    sendWithFlag: {
      // flag wrapper README: ai, ephemeral, groupStatus, isLottie, spoiler,
      // viewOnce, viewOnceV2, viewOnceV2Extension, secureMetaServiceLabel, interactiveAsTemplate
      async value(jid, content = {}, flag, quoted, options = {}) {
        const message = typeof content === 'string' ? { text: content } : { ...content }
        return conn.sendMessage(jid, { ...message, [flag]: true }, { quoted, ...options })
      },
      enumerable: true
    },
    sendEphemeral: { async value(jid, content, quoted, options) { return conn.sendWithFlag(jid, content, 'ephemeral', quoted, options) }, enumerable: true },
    sendSpoiler: { async value(jid, content, quoted, options) { return conn.sendWithFlag(jid, content, 'spoiler', quoted, options) }, enumerable: true },
    sendViewOnce: { async value(jid, content, quoted, options) { return conn.sendWithFlag(jid, content, 'viewOnce', quoted, options) }, enumerable: true },
    sendViewOnceV2: { async value(jid, content, quoted, options) { return conn.sendWithFlag(jid, content, 'viewOnceV2', quoted, options) }, enumerable: true },
    sendViewOnceV2Extension: { async value(jid, content, quoted, options) { return conn.sendWithFlag(jid, content, 'viewOnceV2Extension', quoted, options) }, enumerable: true },
    sendLottieSticker: { async value(jid, sticker, quoted, options = {}) { return conn.sendMessage(jid, { sticker, isLottie: true, ...options }, { quoted }) }, enumerable: true },
    sendAI: { async value(jid, text, quoted, options = {}) { return conn.sendRichResponse(jid, [{ type: 'text', text }], options.disclaimerText || 'ItsukaChan AI', quoted, options) }, enumerable: true },
    editMessage: { value(jid, key, text = "", quoted, options = {}) { const content = options.caption !== undefined ? { caption: options.caption, edit: key?.key || key } : { text, edit: key?.key || key }; return conn.sendMessage(jid, content, { quoted, ...options }) }, enumerable: true },
    sendButton: {
      /**
       * send Button
       * @param {String} jid
       * @param {String} text
       * @param {String} footer
       * @param {Buffer} buffer
       * @param {String[] | String[][]} buttons
       * @param {import('@whiskeysockets/baileys').WAProto.WebMessageInfo} quoted
       * @param {Object} options
       */
      async value(
        jid,
        text = '',
        footer = '',
        buffer,
        buttons,
        quoted,
        options
      ) {
        let type
        if (Array.isArray(buffer))
          ((options = quoted),
            (quoted = buttons),
            (buttons = buffer),
            (buffer = null))
        else if (buffer)
          try {
            ;((type = await conn.getFile(buffer)), (buffer = type.data))
          } catch {
            buffer = null
          }
        if (!Array.isArray(buttons[0]) && typeof buttons[0] === 'string')
          buttons = [buttons]
        if (!options) options = {}
        let message = {
          ...options,
          [buffer ? 'caption' : 'text']: text || '',
          footer,
          buttons: buttons.map((btn) => Array.isArray(btn) ? { text: btn[0] || btn[1] || "", id: btn[1] || btn[0] || "" } : btn.sections ? btn : { text: btn.text || btn.buttonText?.displayText || btn.id || btn.buttonId || "", id: btn.id || btn.buttonId || btn.text || "" }),
          ...(buffer
            ? options.asLocation && /image/.test(type.mime)
              ? {
                  location: {
                    ...options,
                    jpegThumbnail: buffer
                  }
                }
              : {
                  [/video/.test(type.mime)
                    ? 'video'
                    : /image/.test(type.mime)
                      ? 'image'
                      : 'document']: buffer
                }
            : {})
        }

        return await conn.sendMessage(jid, message, {
          quoted,
          upload: conn.waUploadToServer,
          ...options
        })
      },
      enumerable: true
    },
    sendHydrated: {
      /**
       *
       * @param {String} jid
       * @param {String} text
       * @param {String} footer
       * @param {fs.PathLike} buffer
       * @param {String|string[]} url
       * @param {String|string[]} urlText
       * @param {String|string[]} call
       * @param {String|string[]} callText
       * @param {String[][]} buttons
       * @param {import('@whiskeysockets/baileys').WAProto.WebMessageInfo} quoted
       * @param {Object} options
       */
      async value(
        jid,
        text = '',
        footer = '',
        buffer,
        url,
        urlText,
        call,
        callText,
        buttons,
        quoted,
        options
      ) {
        let type
        if (buffer)
          try {
            ;((type = await conn.getFile(buffer)), (buffer = type.data))
          } catch {
            buffer = buffer
          }
        if (
          buffer &&
          !Buffer.isBuffer(buffer) &&
          (typeof buffer === 'string' || Array.isArray(buffer))
        )
          ((options = quoted),
            (quoted = buttons),
            (buttons = callText),
            (callText = call),
            (call = urlText),
            (urlText = url),
            (url = buffer),
            (buffer = null))
        if (!options) options = {}
        let templateButtons = []
        if (url || urlText) {
          if (!Array.isArray(url)) url = [url]
          if (!Array.isArray(urlText)) urlText = [urlText]
          templateButtons.push(
            ...(url
              .map((v, i) => [v, urlText[i]])
              .map(([url, urlText], i) => ({
                text: (!nullish(urlText) && urlText) || (!nullish(url) && url) || "", url: (!nullish(url) && url) || (!nullish(urlText) && urlText) || "" })) || [])
          )
        }
        if (call || callText) {
          if (!Array.isArray(call)) call = [call]
          if (!Array.isArray(callText)) callText = [callText]
          templateButtons.push(
            ...(call
              .map((v, i) => [v, callText[i]])
              .map(([call, callText], i) => ({
                text: (!nullish(callText) && callText) || (!nullish(call) && call) || "", call: (!nullish(call) && call) || (!nullish(callText) && callText) || "" })) || [])
          )
        }
        if (buttons.length) {
          if (!Array.isArray(buttons[0])) buttons = [buttons]
          templateButtons.push(
            ...(buttons.map(([text, id], index) => ({
              text: (!nullish(text) && text) || (!nullish(id) && id) || "", id: (!nullish(id) && id) || (!nullish(text) && text) || "" })) || [])
          )
        }
        let message = {
          ...options,
          [buffer ? 'caption' : 'text']: text || '',
          footer,
          templateButtons,
          ...(buffer
            ? options.asLocation && /image/.test(type.mime)
              ? {
                  location: {
                    ...options,
                    jpegThumbnail: buffer
                  }
                }
              : {
                  [/video/.test(type.mime)
                    ? 'video'
                    : /image/.test(type.mime)
                      ? 'image'
                      : 'document']: buffer
                }
            : {})
        }
        return await conn.sendMessage(jid, message, {
          quoted,
          upload: conn.waUploadToServer,
          ...options
        })
      },
      enumerable: true
    },
    // --- Helper kirim itsliaaa/baileys (interactive, album, poll, dll) ---
    sendList: {
      async value(jid, text = '', footer = '', buttonText = 'Pilih', title = '', sections = [], quoted, options = {}) {
        // List hanya jalan di chat privat (@s.whatsapp.net)
        sections = (sections || []).map((s) => ({
          ...s,
          rows: (s.rows || []).map((r) => ({
            title: r.title || '',
            description: r.description || '',
            rowId: r.rowId || r.id || r.title || ''
          }))
        }))
        return conn.sendMessage(jid, { ...options, text, footer, buttonText, title, sections }, { quoted, ...options })
      },
      enumerable: true
    },
    sendInteractive: {
      // content: { text/caption, footer, image/video/document, nativeFlow, cards,
      //   optionText, optionTitle, offerText, offerCode, offerUrl, offerExpiration,
      //   audioFooter, interactiveAsTemplate, ... }
      // nativeFlow item: { text, id, icon } | { text, url, useWebview } |
      //   { text, call } | { text, copy } | { text, sections, icon }
      async value(jid, content = {}, quoted, options = {}) {
        return conn.sendMessage(jid, { ...content }, { quoted, upload: conn.waUploadToServer, ...options })
      },
      enumerable: true
    },
    sendCarousel: {
      async value(jid, text = '', footer = '', cards = [], quoted, options = {}) {
        return conn.sendMessage(jid, { ...options, text, footer, cards }, { quoted, upload: conn.waUploadToServer, ...options })
      },
      enumerable: true
    },
    sendPoll: {
      async value(jid, name = '', values = [], quoted, options = {}) {
        const { selectableCount = 1, toAnnouncementGroup = false, ...rest } = options || {}
        return conn.sendMessage(jid, { poll: { name, values, selectableCount, toAnnouncementGroup, ...rest } }, { quoted })
      },
      enumerable: true
    },
    sendPollResult: {
      async value(jid, name = '', votes = [], quoted, options = {}) {
        return conn.sendMessage(jid, { pollResult: { name, votes, pollType: options.pollType || 0 } }, { quoted })
      },
      enumerable: true
    },
    sendLocation: {
      async value(jid, latitude, longitude, name = '', quoted, options = {}) {
        const location = typeof latitude === 'object' && latitude !== null
          ? latitude
          : { degreesLatitude: latitude, degreesLongitude: longitude, name }
        return conn.sendMessage(jid, { ...options, location }, { quoted, ...options })
      },
      enumerable: true
    },
    sendEvent: {
      async value(jid, event = {}, quoted, options = {}) {
        return conn.sendMessage(jid, { ...options, event }, { quoted, ...options })
      },
      enumerable: true
    },
    sendAlbum: {
      // items: [{ image: {url}|Buffer, caption }, { video: {url}|Buffer, caption }]
      async value(jid, items = [], quoted, options = {}) {
        const album = (items || []).map((it) => {
          if (it.image || it.video) return it
          const type = it.type === 'video' ? 'video' : 'image'
          const media = Buffer.isBuffer(it.data || it.buffer) ? (it.data || it.buffer) : { url: it.url || it.path }
          return { [type]: media, caption: it.caption || '' }
        })
        return conn.sendMessage(jid, { ...options, album }, { quoted, upload: conn.waUploadToServer, ...options })
      },
      enumerable: true
    },
    sendStickerPack: {
      async value(jid, cover, stickers = [], name = '', publisher = '', description = '', quoted, options = {}) {
        const norm = (s) => (s && s.data ? s : { data: Buffer.isBuffer(s) ? s : { url: s?.url || s } })
        return conn.sendMessage(jid, {
          ...options,
          cover: Buffer.isBuffer(cover) ? cover : { url: cover?.url || cover },
          stickers: (stickers || []).map(norm),
          name, publisher, description
        }, { quoted, upload: conn.waUploadToServer, ...options })
      },
      enumerable: true
    },
    sendReaction: {
      async value(jid, key, emoji = '') {
        return conn.sendMessage(jid, { react: { key: key?.key || key, text: emoji } })
      },
      enumerable: true
    },
    sendPin: {
      async value(jid, key, time = 86400, type = 1) {
        return conn.sendMessage(jid, { pin: key?.key || key, time, type })
      },
      enumerable: true
    },
    sendKeep: {
      async value(jid, key, type = 1) {
        return conn.sendMessage(jid, { keep: key?.key || key, type })
      },
      enumerable: true
    },
    deleteMessage: {
      async value(jid, key) {
        return conn.sendMessage(jid, { delete: key?.key || key })
      },
      enumerable: true
    },
    forwardMessage: {
      async value(jid, message, force = true, quoted, options = {}) {
        return conn.sendMessage(jid, { forward: message, force }, { quoted, ...options })
      },
      enumerable: true
    },
    sendProduct: {
      async value(jid, product = {}, quoted, options = {}) {
        const { image, body = '', footer = '', businessOwnerJid = '0@s.whatsapp.net', ...rest } = options || {}
        return conn.sendMessage(jid, {
          ...(image ? { image: Buffer.isBuffer(image) ? image : { url: image?.url || image } } : {}),
          body, footer, product, businessOwnerJid, ...rest
        }, { quoted, upload: conn.waUploadToServer })
      },
      enumerable: true
    },
    sendOrder: {
      async value(jid, orderText = '', thumbnail, quoted, options = {}) {
        return conn.sendMessage(jid, { ...options, orderText, thumbnail }, { quoted, ...options })
      },
      enumerable: true
    },
    requestPayment: {
      async value(jid, text = '', requestPaymentFrom = '0@s.whatsapp.net', quoted, options = {}) {
        return conn.sendMessage(jid, { ...options, text, requestPaymentFrom }, { quoted, ...options })
      },
      enumerable: true
    },
    sendPaymentInvite: {
      async value(jid, paymentInviteServiceType = 3, quoted, options = {}) {
        return conn.sendMessage(jid, { ...options, paymentInviteServiceType }, { quoted, ...options })
      },
      enumerable: true
    },
    sendRichResponse: {
      async value(jid, richResponse = [], disclaimerText = '', quoted, options = {}) {
        return conn.sendMessage(jid, { ...options, disclaimerText, richResponse }, { quoted, ...options })
      },
      enumerable: true
    },
    sendCodeBlock: {
      async value(jid, code = '', language = 'javascript', quoted, options = {}) {
        const { disclaimerText = 'Code Block', headerText = '', contentText = '', footerText = '' } = options || {}
        return conn.sendMessage(jid, { disclaimerText, headerText, contentText, code, language, footerText }, { quoted })
      },
      enumerable: true
    },
    sendTable: {
      async value(jid, table = [], title = '', quoted, options = {}) {
        const { disclaimerText = 'Table', headerText = '', contentText = '', footerText = '', noHeading = false } = options || {}
        return conn.sendMessage(jid, { disclaimerText, headerText, contentText, title, table, noHeading, footerText }, { quoted })
      },
      enumerable: true
    },
    sendLinks: {
      // links: [{ text, title, url }]
      async value(jid, links = [], quoted, options = {}) {
        const { disclaimerText = '', headerText = '', contentText = '', footerText = '' } = options || {}
        return conn.sendMessage(jid, { disclaimerText, headerText, contentText, links, footerText }, { quoted })
      },
      enumerable: true
    },
    sendButtonReply: {
      async value(jid, id = '', displayText = '', quoted, options = {}) {
        const type = options.type || 'plain'
        const buttonReply = type === 'template'
          ? { id, displayText, index: options.index || 1 }
          : { id, displayText }
        return conn.sendMessage(jid, { type, buttonReply }, { quoted })
      },
      enumerable: true
    },
    sendFlowReply: {
      async value(jid, text = '', id = '', description = '', quoted, options = {}) {
        return conn.sendMessage(jid, {
          flowReply: {
            format: options.format || 0,
            text,
            name: options.name || 'menu_options',
            paramsJson: JSON.stringify({ id, description })
          }
        }, { quoted })
      },
      enumerable: true
    },
    sendListReply: {
      async value(jid, title = '', description = '', id = '', quoted, options = {}) {
        return conn.sendMessage(jid, { listReply: { title, description, id } }, { quoted })
      },
      enumerable: true
    },
    sendGroupInvite: {
      async value(jid, inviteCode, groupJid, subject = '', text = '', quoted, options = {}) {
        return conn.sendMessage(jid, {
          groupInvite: {
            inviteCode: String(inviteCode).split('chat.whatsapp.com/')[1]?.split('?')[0] || inviteCode,
            inviteExpiration: options.inviteExpiration || Date.now() + 86400000,
            text, jid: groupJid, subject
          }
        }, { quoted })
      },
      enumerable: true
    },
    sendNewsletter: {
      // content sama seperti sendMessage biasa; media ke newsletter sudah diperbaiki fork ini,
      // quote di dalam channel juga didukung.
      async value(newsletterJid, content = {}, quoted, options = {}) {
        return conn.sendMessage(newsletterJid, { ...content }, { quoted, upload: conn.waUploadToServer, ...options })
      },
      enumerable: true
    },
    sendStatus: {
      // Status mention: kirim ke banyak jid sekaligus, atau content ke status@broadcast
      async value(jids, content = {}, quoted, options = {}) {
        const target = Array.isArray(jids) ? jids : (jids || 'status@broadcast')
        const message = typeof content === 'string' ? { text: content } : { ...content }
        return conn.sendMessage(target, message, { quoted, upload: conn.waUploadToServer, ...options })
      },
      enumerable: true
    },
    sendGroupStatus: {
      async value(jid, content = {}, quoted, options = {}) {
        const message = typeof content === 'string' ? { text: content } : { ...content }
        return conn.sendMessage(jid, { ...message, groupStatus: true }, { quoted, upload: conn.waUploadToServer, ...options })
      },
      enumerable: true
    },
    cMod: {
      /**
       * cMod
       * @param {String} jid
       * @param {import('@whiskeysockets/baileys').WAProto.WebMessageInfo} message
       * @param {String} text
       * @param {String} sender
       * @param {*} options
       * @returns
       */
      value(jid, message, text = '', sender = conn.user.jid, options = {}) {
        if (options.mentions && !Array.isArray(options.mentions))
          options.mentions = [options.mentions]
        let copy = message.toJSON()
        delete copy.message.messageContextInfo
        delete copy.message.senderKeyDistributionMessage
        let mtype = Object.keys(copy.message)[0]
        let msg = copy.message
        let content = msg[mtype]
        if (typeof content === 'string') msg[mtype] = text || content
        else if (content.caption) content.caption = text || content.caption
        else if (content.text) content.text = text || content.text
        if (typeof content !== 'string') {
          msg[mtype] = { ...content, ...options }
          msg[mtype].contextInfo = {
            ...(content.contextInfo || {}),
            mentionedJid:
              options.mentions || content.contextInfo?.mentionedJid || []
          }
        }
        if (copy.participant)
          sender = copy.participant = sender || copy.participant
        else if (copy.key.participant)
          sender = copy.key.participant = sender || copy.key.participant
        if (copy.key.remoteJid.includes('@s.whatsapp.net'))
          sender = sender || copy.key.remoteJid
        else if (copy.key.remoteJid.includes('@broadcast'))
          sender = sender || copy.key.remoteJid
        copy.key.remoteJid = jid
        copy.key.fromMe = areJidsSameUser(sender, conn.user.id) || false
        return WAProto.WebMessageInfo.fromObject(copy)
      },
      enumerable: true
    },
    copyNForward: {
      /**
       * Exact Copy Forward
       * @param {String} jid
       * @param {import('@whiskeysockets/baileys').WAProto.WebMessageInfo} message
       * @param {Boolean|Number} forwardingScore
       * @param {Object} options
       */
      async value(jid, message, forwardingScore = true, options = {}) {
        let vtype
        if (options.readViewOnce && message.message.viewOnceMessage?.message) {
          vtype = Object.keys(message.message.viewOnceMessage.message)[0]
          delete message.message.viewOnceMessage.message[vtype].viewOnce
          message.message = WAProto.Message.fromObject(
            JSON.parse(JSON.stringify(message.message.viewOnceMessage.message))
          )
          message.message[vtype].contextInfo =
            message.message.viewOnceMessage.contextInfo
        }
        let mtype = Object.keys(message.message)[0]
        let m = generateForwardMessageContent(message, !!forwardingScore)
        let ctype = Object.keys(m)[0]
        if (
          forwardingScore &&
          typeof forwardingScore === 'number' &&
          forwardingScore > 1
        )
          m[ctype].contextInfo.forwardingScore += forwardingScore
        m[ctype].contextInfo = {
          ...(message.message[mtype].contextInfo || {}),
          ...(m[ctype].contextInfo || {})
        }
        m = generateWAMessageFromContent(jid, m, {
          ...options,
          userJid: conn.user.jid
        })
        await conn.relayMessage(jid, m.message, {
          messageId: m.key.id,
          additionalAttributes: { ...options }
        })
        return m
      },
      enumerable: true
    },
    fakeReply: {
      /**
       * Fake Replies
       * @param {String} jid
       * @param {String|Object} text
       * @param {String} fakeJid
       * @param {String} fakeText
       * @param {String} fakeGroupJid
       * @param {String} options
       */
      value(
        jid,
        text = '',
        fakeJid = this.user.jid,
        fakeText = '',
        fakeGroupJid,
        options
      ) {
        return conn.reply(jid, text, {
          key: {
            fromMe: areJidsSameUser(fakeJid, conn.user.id),
            participant: fakeJid,
            ...(fakeGroupJid ? { remoteJid: fakeGroupJid } : {})
          },
          message: { conversation: fakeText },
          ...options
        })
      }
    },
    downloadM: {
      /**
       * Download media message
       * @param {Object} m
       * @param {String} type
       * @param {fs.PathLike | fs.promises.FileHandle} saveToFile
       * @returns {Promise<fs.PathLike | fs.promises.FileHandle | Buffer>}
       */
      async value(m, type, saveToFile) {
        let filename
        if (!m || !(m.url || m.directPath)) return Buffer.alloc(0)
        const stream = await downloadContentFromMessage(m, type)
        let buffer = Buffer.from([])
        for await (const chunk of stream) {
          buffer = Buffer.concat([buffer, chunk])
        }
        if (saveToFile) ({ filename } = await conn.getFile(buffer, true))
        return saveToFile && fs.existsSync(filename) ? filename : buffer
      },
      enumerable: true
    },
    parseMention: {
      /**
       * Parses string into mentionedJid(s)
       * @param {String} text
       * @returns {Array<String>}
       */
      value(text = '') {
        return [...text.matchAll(/@([0-9]{5,16}|0)/g)].map(
          (v) => v[1] + '@s.whatsapp.net'
        )
      },
      enumerable: true
    },
    getName: {
      /**
       * Get name from jid
       * @param {String} jid
       * @param {Boolean} withoutContact
       */
      value(jid = '', withoutContact = false) {
        jid = conn.decodeJid(jid)
        withoutContact = conn.withoutContact || withoutContact
        let v
        if (jid.endsWith('@g.us'))
          return new Promise(async (resolve) => {
            v = conn.chats[jid] || {}
            if (!(v.name || v.subject))
              v = (await conn.groupMetadata(jid)) || {}
            resolve(
              v.name ||
                v.subject ||
                PhoneNumber('+' + jid.replace('@s.whatsapp.net', '')).getNumber(
                  'international'
                )
            )
          })
        else
          v =
            jid === '0@s.whatsapp.net'
              ? {
                  jid,
                  vname: 'WhatsApp'
                }
              : areJidsSameUser(jid, conn.user.id)
                ? conn.user
                : conn.chats[jid] || {}
        return (
          (withoutContact ? '' : v.name) ||
          v.subject ||
          v.vname ||
          v.notify ||
          v.verifiedName ||
          PhoneNumber('+' + jid.replace('@s.whatsapp.net', '')).getNumber(
            'international'
          )
        )
      },
      enumerable: true
    },
    loadMessage: {
      /**
       *
       * @param {String} messageID
       * @returns {import('@whiskeysockets/baileys').WAProto.WebMessageInfo}
       */
      value(messageID) {
        return Object.entries(conn.chats)
          .filter(([_, { messages }]) => typeof messages === 'object')
          .find(([_, { messages }]) =>
            Object.entries(messages).find(
              ([k, v]) => k === messageID || v.key?.id === messageID
            )
          )?.[1].messages?.[messageID]
      },
      enumerable: true
    },
    sendGroupV4Invite: {
      /**
       * sendGroupV4Invite
       * @param {String} jid
       * @param {*} participant
       * @param {String} inviteCode
       * @param {Number} inviteExpiration
       * @param {String} groupName
       * @param {String} caption
       * @param {Buffer} jpegThumbnail
       * @param {*} options
       */
      async value(
        jid,
        participant,
        inviteCode,
        inviteExpiration,
        groupName = 'unknown subject',
        caption = 'Invitation to join my WhatsApp group',
        jpegThumbnail,
        options = {}
      ) {
        const msg = WAProto.Message.fromObject({
          groupInviteMessage: WAProto.GroupInviteMessage.fromObject({
            inviteCode,
            inviteExpiration:
              parseInt(inviteExpiration) ||
              +new Date(new Date() + 3 * 86400000),
            groupJid: jid,
            groupName:
              (groupName ? groupName : await conn.getName(jid)) || null,
            jpegThumbnail: Buffer.isBuffer(jpegThumbnail)
              ? jpegThumbnail
              : null,
            caption
          })
        })
        const message = generateWAMessageFromContent(participant, msg, options)
        await conn.relayMessage(participant, message.message, {
          messageId: message.key.id,
          additionalAttributes: { ...options }
        })
        return message
      },
      enumerable: true
    },
    processMessageStubType: {
      /**
       * to process MessageStubType
       * @param {import('@whiskeysockets/baileys').WAProto.WebMessageInfo} m
       */
      async value(m) {
        if (!m.messageStubType) return
        const chat = conn.decodeJid(
          m.key.remoteJid ||
            m.message?.senderKeyDistributionMessage?.groupId ||
            ''
        )
        if (!chat || chat === 'status@broadcast') return
        const emitGroupUpdate = (update) => {
          conn.ev.emit('groups.update', [{ id: chat, ...update }])
        }
        switch (m.messageStubType) {
          case WAMessageStubType.REVOKE:
          case WAMessageStubType.GROUP_CHANGE_INVITE_LINK:
            emitGroupUpdate({ revoke: m.messageStubParameters[0] })
            break
          case WAMessageStubType.GROUP_CHANGE_ICON:
            emitGroupUpdate({ icon: m.messageStubParameters[0] })
            break
          default: {
            console.log({
              messageStubType: m.messageStubType,
              messageStubParameters: m.messageStubParameters,
              type: WAMessageStubType[m.messageStubType]
            })
            break
          }
        }
        const isGroup = chat.endsWith('@g.us')
        if (!isGroup) return
        let chats = conn.chats[chat]
        if (!chats) chats = conn.chats[chat] = { id: chat }
        chats.isChats = true
        const metadata = await conn.groupMetadata(chat).catch((_) => null)
        if (!metadata) return
        chats.subject = metadata.subject
        chats.metadata = metadata
      }
    },
    insertAllGroup: {
      async value() {
        const groups =
          (await conn.groupFetchAllParticipating().catch((_) => null)) || {}
        for (const group in groups)
          conn.chats[group] = {
            ...(conn.chats[group] || {}),
            id: group,
            subject: groups[group].subject,
            isChats: true,
            metadata: groups[group]
          }
        return conn.chats
      }
    },
    pushMessage: {
      /**
       * pushMessage
       * @param {import('@whiskeysockets/baileys').WAProto.WebMessageInfo[]} m
       */
      async value(m) {
        if (!m) return
        if (!Array.isArray(m)) m = [m]
        for (const message of m) {
          try {
            if (!message) continue
            if (
              message.messageStubType &&
              message.messageStubType != WAMessageStubType.CIPHERTEXT
            )
              conn.processMessageStubType(message).catch(console.error)
            const _mtype = Object.keys(message.message || {})
            const mtype =
              (!['senderKeyDistributionMessage', 'messageContextInfo'].includes(
                _mtype[0]
              ) &&
                _mtype[0]) ||
              (_mtype.length >= 3 &&
                _mtype[1] !== 'messageContextInfo' &&
                _mtype[1]) ||
              _mtype[_mtype.length - 1]
            const chat = conn.decodeJid(
              message.key.remoteJid ||
                message.message?.senderKeyDistributionMessage?.groupId ||
                ''
            )
            if (message.message?.[mtype]?.contextInfo?.quotedMessage) {
              /**
               * @type {import('@whiskeysockets/baileys').WAProto.IContextInfo}
               */
              let context = message.message[mtype].contextInfo
              let participant = conn.decodeJid(context.participant)
              const remoteJid = conn.decodeJid(context.remoteJid || participant)
              /**
               * @type {import('@whiskeysockets/baileys').WAProto.IMessage}
               *
               */
              let quoted = message.message[mtype].contextInfo.quotedMessage
              if (remoteJid && remoteJid !== 'status@broadcast' && quoted) {
                let qMtype = Object.keys(quoted)[0]
                if (qMtype == 'conversation') {
                  quoted.extendedTextMessage = { text: quoted[qMtype] }
                  delete quoted.conversation
                  qMtype = 'extendedTextMessage'
                }
                if (!quoted[qMtype].contextInfo) quoted[qMtype].contextInfo = {}
                quoted[qMtype].contextInfo.mentionedJid =
                  context.mentionedJid ||
                  quoted[qMtype].contextInfo.mentionedJid ||
                  []
                const isGroup = remoteJid.endsWith('g.us')
                if (isGroup && !participant) participant = remoteJid
                const qM = {
                  key: {
                    remoteJid,
                    fromMe: areJidsSameUser(conn.user.jid, remoteJid),
                    id: context.stanzaId,
                    participant
                  },
                  message: JSON.parse(JSON.stringify(quoted)),
                  ...(isGroup ? { participant } : {})
                }
                let qChats = conn.chats[participant]
                if (!qChats)
                  qChats = conn.chats[participant] = {
                    id: participant,
                    isChats: !isGroup
                  }
                if (!qChats.messages) qChats.messages = {}
                if (!qChats.messages[context.stanzaId] && !qM.key.fromMe)
                  qChats.messages[context.stanzaId] = qM
                let qChatsMessages
                if (
                  (qChatsMessages = Object.entries(qChats.messages)).length > 40
                )
                  qChats.messages = Object.fromEntries(
                    qChatsMessages.slice(30, qChatsMessages.length)
                  ) // maybe avoid memory leak
              }
            }
            if (!chat || chat === 'status@broadcast') continue
            const isGroup = chat.endsWith('@g.us')
            let chats = conn.chats[chat]
            if (!chats) {
              if (isGroup) await conn.insertAllGroup().catch(console.error)
              chats = conn.chats[chat] = {
                id: chat,
                isChats: true,
                ...(conn.chats[chat] || {})
              }
            }
            let metadata, sender
            if (isGroup) {
              if (!chats.subject || !chats.metadata) {
                metadata =
                  (await conn.groupMetadata(chat).catch((_) => ({}))) || {}
                if (!chats.subject) chats.subject = metadata.subject || ''
                if (!chats.metadata) chats.metadata = metadata
              }
              sender = conn.decodeJid(
                (message.key?.fromMe && conn.user.id) ||
                  message.participant ||
                  message.key?.participant ||
                  chat ||
                  ''
              )
              if (sender !== chat) {
                let chats = conn.chats[sender]
                if (!chats) chats = conn.chats[sender] = { id: sender }
                if (!chats.name)
                  chats.name = message.pushName || chats.name || ''
              }
            } else if (!chats.name)
              chats.name = message.pushName || chats.name || ''
            if (
              ['senderKeyDistributionMessage', 'messageContextInfo'].includes(
                mtype
              )
            )
              continue
            chats.isChats = true
            if (!chats.messages) chats.messages = {}
            const fromMe =
              message.key.fromMe ||
              areJidsSameUser(sender || chat, conn.user.id)
            if (
              !['protocolMessage'].includes(mtype) &&
              !fromMe &&
              message.messageStubType != WAMessageStubType.CIPHERTEXT &&
              message.message
            ) {
              // JANGAN hapus messageContextInfo dari pesan asli: isinya
              // messageSecret yang dibutuhkan Baileys untuk mendekripsi
              // edit SecretEncrypted (MESSAGE_EDIT). Simpan salinan dangkal
              // supaya Buffer tetap utuh dan objek asli tidak termutasi.
              const storedMessage = { ...message.message }
              delete storedMessage.senderKeyDistributionMessage
              chats.messages[message.key.id] = {
                ...message,
                message: storedMessage
              }
              let chatsMessages
              if ((chatsMessages = Object.entries(chats.messages)).length > 40)
                chats.messages = Object.fromEntries(
                  chatsMessages.slice(30, chatsMessages.length)
                )
            }
          } catch (e) {
            console.error(e)
          }
        }
      }
    },
    serializeM: {
      /**
       * Serialize Message, so it easier to manipulate
       * @param {import('@whiskeysockets/baileys').WAProto.WebMessageInfo} m
       */
      value(m) {
        return smsg(conn, m)
      }
    },
    profilePictureUrl: {
      async value(jid, type = 'preview', opts = {}) {
        const result = await conn.query(
          {
            tag: 'iq',
            attrs: {
              target: jidNormalizedUser(jid),
              to: 's.whatsapp.net',
              xmlns: 'w:profile:picture',
              type: 'get'
            },
            content: [{ tag: 'picture', attrs: { type, query: 'url' } }]
          },
          opts.timeoutMs
        )
        const child = getBinaryNodeChild(result, 'picture')
        return opts.raw ? child : child?.attrs?.url
      }
    },
    updateProfilePicture: {
      async value(jid, content) {
        const { img } = await generateProfilePicture(content)
        return conn.query({
          tag: 'iq',
          attrs: {
            to: jidNormalizedUser(jid),
            type: 'set',
            xmlns: 'w:profile:picture'
          },
          content: [{ tag: 'picture', attrs: { type: 'image' }, content: img }]
        })
      },
      enumerable: true
    },
    ...(typeof conn.chatRead !== 'function'
      ? {
          chatRead: {
            /**
             * Read message
             * @param {String} jid
             * @param {String|undefined|null} participant
             * @param {String} messageID
             */
            value(jid, participant = conn.user.jid, messageID) {
              return conn.sendReadReceipt(jid, participant, [messageID])
            },
            enumerable: true
          }
        }
      : {}),
    ...(typeof conn.setStatus !== 'function'
      ? {
          setStatus: {
            /**
             * setStatus bot
             * @param {String} status
             */
            value(status) {
              return conn.query({
                tag: 'iq',
                attrs: {
                  to: '@s.whatsapp.net',
                  type: 'set',
                  xmlns: 'status'
                },
                content: [
                  {
                    tag: 'status',
                    attrs: {},
                    content: Buffer.from(status, 'utf-8')
                  }
                ]
              })
            },
            enumerable: true
          }
        }
      : {})
  })
  if (sock.user?.id) sock.user.jid = sock.decodeJid(sock.user.id)
  store.bind(sock)
  return sock
}
/**
 * Serialize Message
 * @param {ReturnType<typeof makeWASocket>} conn
 * @param {import('@whiskeysockets/baileys').WAProto.WebMessageInfo} m
 * @param {Boolean} hasParent
 */
export function smsg(conn, m, hasParent) {
  if (!m) return m
  /**
   * @type {import('@whiskeysockets/baileys').WAProto.WebMessageInfo}
   */
  let M = WAProto.WebMessageInfo
  m = M.fromObject(m)
  m.conn = conn
  let protocolMessageKey
  if (m.message) {
    if (m.mtype == 'protocolMessage' && m.msg.key) {
      protocolMessageKey = m.msg.key
      if (protocolMessageKey == 'status@broadcast')
        protocolMessageKey.remoteJid = m.chat
      if (
        !protocolMessageKey.participant ||
        protocolMessageKey.participant == 'status_me'
      )
        protocolMessageKey.participant = m.sender
      protocolMessageKey.fromMe =
        conn.decodeJid(protocolMessageKey.participant) ===
        conn.decodeJid(conn.user.id)
      if (
        !protocolMessageKey.fromMe &&
        protocolMessageKey.remoteJid === conn.decodeJid(conn.user.id)
      )
        protocolMessageKey.remoteJid = m.sender
    }
    if (m.quoted) if (!m.quoted.mediaMessage) delete m.quoted.download
  }
  if (!m.mediaMessage) delete m.download

  try {
    if (protocolMessageKey && m.mtype == 'protocolMessage')
      conn.ev.emit('message.delete', protocolMessageKey)
  } catch (e) {
    console.error(e)
  }
  return m
}

// https://github.com/Nurutomo/wabot-aq/issues/490
export function serialize() {
  const MediaType = [
    'imageMessage',
    'videoMessage',
    'audioMessage',
    'stickerMessage',
    'documentMessage'
  ]
  return Object.defineProperties(WAProto.WebMessageInfo.prototype, {
    conn: {
      value: undefined,
      enumerable: false,
      writable: true
    },
    id: {
      get() {
        return this.key?.id
      }
    },
    isBaileys: {
      get() {
        return (
          this.id?.length === 16 ||
          (this.id?.startsWith('3EB0') && this.id?.length === 12) ||
          false
        )
      }
    },
    chat: {
      get() {
        const senderKeyDistributionMessage =
          this.message?.senderKeyDistributionMessage?.groupId
        return (
          this.key?.remoteJid ||
          (senderKeyDistributionMessage &&
            senderKeyDistributionMessage !== 'status@broadcast') ||
          ''
        ).decodeJid()
      }
    },
    isGroup: {
      get() {
        return this.chat.endsWith('@g.us')
      },
      enumerable: true
    },
    sender: {
      get() {
        return this.conn?.decodeJid(
          (this.key?.fromMe && this.conn?.user.id) ||
            this.participant ||
            this.key.participant ||
            this.chat ||
            ''
        )
      },
      enumerable: true
    },
    fromMe: {
      get() {
        return (
          this.key?.fromMe ||
          areJidsSameUser(this.conn?.user.id, this.sender) ||
          false
        )
      }
    },
    mtype: {
      get() {
        if (!this.message) return ''
        const type = Object.keys(this.message)
        return (
          (!['senderKeyDistributionMessage', 'messageContextInfo'].includes(
            type[0]
          ) &&
            type[0]) || // Sometimes message in the front
          (type.length >= 3 && type[1] !== 'messageContextInfo' && type[1]) || // Sometimes message in midle if mtype length is greater than or equal to 3
          type[type.length - 1]
        ) // common case
      },
      enumerable: true
    },
    msg: {
      get() {
        if (!this.message) return null
        return this.message[this.mtype]
      }
    },
    mediaMessage: {
      get() {
        if (!this.message) return null
        const Message =
          (this.msg?.url || this.msg?.directPath
            ? { ...this.message }
            : extractMessageContent(this.message)) || null
        if (!Message) return null
        const mtype = Object.keys(Message)[0]
        return MediaType.includes(mtype) ? Message : null
      },
      enumerable: true
    },
    mediaType: {
      get() {
        let message
        if (!(message = this.mediaMessage)) return null
        return Object.keys(message)[0]
      },
      enumerable: true
    },
    quoted: {
      get() {
        /**
         * @type {ReturnType<typeof makeWASocket>}
         */
        const self = this
        const msg = self.msg
        const contextInfo = msg?.contextInfo
        const quoted = contextInfo?.quotedMessage
        if (!msg || !contextInfo || !quoted) return null
        const type = Object.keys(quoted)[0]
        let q = quoted[type]
        const text = typeof q === 'string' ? q : q.text
        return Object.defineProperties(
          JSON.parse(JSON.stringify(typeof q === 'string' ? { text: q } : q)),
          {
            mtype: {
              get() {
                return type
              },
              enumerable: true
            },
            mediaMessage: {
              get() {
                const Message =
                  (q.url || q.directPath
                    ? { ...quoted }
                    : extractMessageContent(quoted)) || null
                if (!Message) return null
                const mtype = Object.keys(Message)[0]
                return MediaType.includes(mtype) ? Message : null
              },
              enumerable: true
            },
            mediaType: {
              get() {
                let message
                if (!(message = this.mediaMessage)) return null
                return Object.keys(message)[0]
              },
              enumerable: true
            },
            id: {
              get() {
                return contextInfo.stanzaId
              },
              enumerable: true
            },
            chat: {
              get() {
                return contextInfo.remoteJid || self.chat
              },
              enumerable: true
            },
            isBaileys: {
              get() {
                return (
                  this.id?.length === 16 ||
                  (this.id?.startsWith('3EB0') && this.id.length === 12) ||
                  false
                )
              },
              enumerable: true
            },
            sender: {
              get() {
                return (contextInfo.participant || this.chat || '').decodeJid()
              },
              enumerable: true
            },
            fromMe: {
              get() {
                return areJidsSameUser(this.sender, self.conn?.user.jid)
              },
              enumerable: true
            },
            text: {
              get() {
                return (
                  text ||
                  this.caption ||
                  this.contentText ||
                  this.selectedDisplayText ||
                  ''
                )
              },
              enumerable: true
            },
            mentionedJid: {
              get() {
                return (
                  q.contextInfo?.mentionedJid ||
                  self.getQuotedObj()?.mentionedJid ||
                  []
                )
              },
              enumerable: true
            },
            name: {
              get() {
                const sender = this.sender
                return sender ? self.conn?.getName(sender) : null
              },
              enumerable: true
            },
            vM: {
              get() {
                return WAProto.WebMessageInfo.fromObject({
                  key: {
                    fromMe: this.fromMe,
                    remoteJid: this.chat,
                    id: this.id
                  },
                  message: quoted,
                  ...(self.isGroup ? { participant: this.sender } : {})
                })
              }
            },
            fakeObj: {
              get() {
                return this.vM
              }
            },
            download: {
              // WhatsApp sering mengutip media (terutama pesan bot sendiri)
              // tanpa url/directPath/mediaKey, jadi download dari quoted
              // saja balik buffer kosong. Kalau itu terjadi, ambil media
              // dari pesan aslinya di store bot pakai id quoted.
              async value(saveToFile = false) {
                const conn = self.conn
                const mtype = this.mediaType
                const deepFind = (obj, key, depth = 0) => {
                  if (!obj || typeof obj !== 'object' || depth > 8) return null
                  if (Buffer.isBuffer(obj) || obj instanceof Uint8Array) return null
                  if (obj[key] && typeof obj[key] === 'object') return obj[key]
                  for (const [k, v] of Object.entries(obj)) {
                    if (k === 'contextInfo' || !v || typeof v !== 'object') continue
                    const found = deepFind(v, key, depth + 1)
                    if (found) return found
                  }
                  return null
                }
                const candidates = []
                const own = mtype ? this.mediaMessage?.[mtype] : null
                if (own) candidates.push(own)
                const originals = []
                try {
                  const mem = conn?.inMemoryStore
                  if (mem?.messages) {
                    for (const list of Object.values(mem.messages)) {
                      const found = list?.get?.(this.id)
                      if (found) originals.push(found)
                    }
                  }
                } catch {}
                try {
                  for (const chat of Object.values(conn?.chats || {})) {
                    const found = chat?.messages?.[this.id]
                    if (found) originals.push(found)
                  }
                } catch {}
                try {
                  const found = conn?.loadMessage?.(this.id)
                  if (found) originals.push(found)
                } catch {}
                const mediaKeys = mtype
                  ? [mtype]
                  : ['imageMessage', 'videoMessage', 'audioMessage', 'stickerMessage', 'documentMessage']
                for (const original of originals) {
                  for (const key of mediaKeys) {
                    const media = deepFind(original?.message || original, key)
                    if (media && (media.url || media.directPath)) candidates.push(media)
                  }
                }
                let result = null
                for (const media of candidates) {
                  if (!media?.url && !media?.directPath) continue
                  try {
                    const type = (mtype || 'imageMessage').replace(/message/i, '')
                    const buf = await conn?.downloadM(media, type, saveToFile)
                    if (buf && (typeof buf === 'string' || buf.length > 0)) {
                      result = buf
                      break
                    }
                  } catch {}
                }
                console.log(
                  '[quoted] download id=', this.id,
                  'mtype=', mtype,
                  'fromMe=', this.fromMe,
                  'sender=', this.sender,
                  'quotedUrl=', !!(own?.url || own?.directPath),
                  'kandidat=', candidates.length,
                  'hasil=', result ? (typeof result === 'string' ? result : result.length) : null
                )
                return result
              },
              enumerable: true,
              configurable: true
            },
            reply: {
              /**
               * Reply to quoted message
               * @param {String|Object} text
               * @param {String|false} chatId
               * @param {Object} options
               */
              value(text, chatId, options) {
                return self.conn?.reply(
                  chatId ? chatId : this.chat,
                  text,
                  this.vM,
                  options
                )
              },
              enumerable: true
            },
            copy: {
              /**
               * Copy quoted message
               */
              value() {
                const M = WAProto.WebMessageInfo
                return smsg(conn, M.fromObject(M.toObject(this.vM)))
              },
              enumerable: true
            },
            forward: {
              /**
               * Forward quoted message
               * @param {String} jid
               *  @param {Boolean} forceForward
               */
              value(jid, force = false, options) {
                return self.conn?.sendMessage(
                  jid,
                  {
                    forward: this.vM,
                    force,
                    ...options
                  },
                  { ...options }
                )
              },
              enumerable: true
            },
            copyNForward: {
              /**
               * Exact Forward quoted message
               * @param {String} jid
               * @param {Boolean|Number} forceForward
               * @param {Object} options
               */
              value(jid, forceForward = false, options) {
                return self.conn?.copyNForward(
                  jid,
                  this.vM,
                  forceForward,
                  options
                )
              },
              enumerable: true
            },
            cMod: {
              /**
               * Modify quoted Message
               * @param {String} jid
               * @param {String} text
               * @param {String} sender
               * @param {Object} options
               */
              value(jid, text = '', sender = this.sender, options = {}) {
                return self.conn?.cMod(jid, this.vM, text, sender, options)
              },
              enumerable: true
            },
            delete: {
              /**
               * Delete quoted message
               */
              value() {
                return self.conn?.sendMessage(this.chat, {
                  delete: this.vM.key
                })
              },
              enumerable: true
            }
          }
        )
      },
      enumerable: true
    },
    _text: {
      value: null,
      writable: true
    },
    text: {
      get() {
        const msg = this.msg
        const text =
          (typeof msg === 'string' ? msg : msg?.text) ||
          msg?.caption ||
          msg?.contentText ||
          ''
        return typeof this._text === 'string'
          ? this._text
          : '' ||
              (typeof text === 'string'
                ? text
                : text?.selectedDisplayText ||
                  text?.hydratedTemplate?.hydratedContentText ||
                  text) ||
              ''
      },
      set(str) {
        return (this._text = str)
      },
      enumerable: true
    },
    mentionedJid: {
      get() {
        return (
          (this.msg?.contextInfo?.mentionedJid?.length &&
            this.msg.contextInfo.mentionedJid) ||
          []
        )
      },
      enumerable: true
    },
    name: {
      get() {
        return (
          (!nullish(this.pushName) && this.pushName) ||
          this.conn?.getName(this.sender)
        )
      },
      enumerable: true
    },
    download: {
      value(saveToFile = false) {
        const mtype = this.mediaType
        return this.conn?.downloadM(
          this.mediaMessage[mtype],
          mtype.replace(/message/i, ''),
          saveToFile
        )
      },
      enumerable: true,
      configurable: true
    },
    reply: {
      value(text, chatId, options) {
        return this.conn?.reply(
          chatId ? chatId : this.chat,
          text,
          this,
          options
        )
      }
    },
    copy: {
      value() {
        const M = WAProto.WebMessageInfo
        return smsg(this.conn, M.fromObject(M.toObject(this)))
      },
      enumerable: true
    },
    forward: {
      value(jid, force = false, options = {}) {
        return this.conn?.sendMessage(
          jid,
          {
            forward: this,
            force,
            ...options
          },
          { ...options }
        )
      },
      enumerable: true
    },
    copyNForward: {
      value(jid, forceForward = false, options = {}) {
        return this.conn?.copyNForward(jid, this, forceForward, options)
      },
      enumerable: true
    },
    cMod: {
      value(jid, text = '', sender = this.sender, options = {}) {
        return this.conn?.cMod(jid, this, text, sender, options)
      },
      enumerable: true
    },
    getQuotedObj: {
      value() {
        if (!this.quoted.id) return null
        const q = WAProto.WebMessageInfo.fromObject(
          this.conn?.loadMessage(this.quoted.id) || this.quoted.vM
        )
        return smsg(this.conn, q)
      },
      enumerable: true
    },
    getQuotedMessage: {
      get() {
        return this.getQuotedObj
      }
    },
    delete: {
      value() {
        return this.conn?.sendMessage(this.chat, { delete: this.key })
      },
      enumerable: true
    }
  })
}

export function logic(check, inp, out) {
  if (inp.length !== out.length)
    throw new Error('Input and Output must have same length')
  for (let i in inp) if (util.isDeepStrictEqual(check, inp[i])) return out[i]
  return null
}

export function protoType() {
  Buffer.prototype.toArrayBuffer = function toArrayBufferV2() {
    const ab = new ArrayBuffer(this.length)
    const view = new Uint8Array(ab)
    for (let i = 0; i < this.length; ++i) {
      view[i] = this[i]
    }
    return ab
  }
  /**
   * @returns {ArrayBuffer}
   */
  Buffer.prototype.toArrayBufferV2 = function toArrayBuffer() {
    return this.buffer.slice(this.byteOffset, this.byteOffset + this.byteLength)
  }
  /**
   * @returns {Buffer}
   */
  ArrayBuffer.prototype.toBuffer = function toBuffer() {
    return Buffer.from(new Uint8Array(this))
  }
  // /**
  //  * @returns {String}
  //  */
  // Buffer.prototype.toUtilFormat = ArrayBuffer.prototype.toUtilFormat = Object.prototype.toUtilFormat = Array.prototype.toUtilFormat = function toUtilFormat() {
  // }
  Uint8Array.prototype.getFileType =
    ArrayBuffer.prototype.getFileType =
    Buffer.prototype.getFileType =
      async function getFileType() {
        return await fileTypeFromBuffer(this)
      }
  /**
   * @returns {Boolean}
   */
  String.prototype.isNumber = Number.prototype.isNumber = isNumber
  /**
   *
   * @returns {String}
   */
  String.prototype.capitalize = function capitalize() {
    return this.charAt(0).toUpperCase() + this.slice(1, this.length)
  }
  /**
   * @returns {String}
   */
  String.prototype.capitalizeV2 = function capitalizeV2() {
    const str = this.split(' ')
    return str.map((v) => v.capitalize()).join(' ')
  }
  String.prototype.decodeJid = function decodeJid() {
    if (/:\d+@/gi.test(this)) {
      const decode = jidDecode(this) || {}
      return (
        (decode.user && decode.server && decode.user + '@' + decode.server) ||
        this
      ).trim()
    } else return this.trim()
  }
  /**
   * number must be milliseconds
   * @returns {string}
   */
  Number.prototype.toTimeString = function toTimeString() {
    const seconds = Math.floor((this / 1000) % 60)
    const minutes = Math.floor((this / (60 * 1000)) % 60)
    const hours = Math.floor((this / (60 * 60 * 1000)) % 24)
    const days = Math.floor(this / (24 * 60 * 60 * 1000))
    return (
      (days ? `${days} day(s) ` : '') +
      (hours ? `${hours} hour(s) ` : '') +
      (minutes ? `${minutes} minute(s) ` : '') +
      (seconds ? `${seconds} second(s)` : '')
    ).trim()
  }
  Number.prototype.getRandom =
    String.prototype.getRandom =
    Array.prototype.getRandom =
      getRandom
}

function isNumber() {
  const int = parseInt(this)
  return typeof int === 'number' && !isNaN(int)
}

function getRandom() {
  if (Array.isArray(this) || this instanceof String)
    return this[Math.floor(Math.random() * this.length)]
  return Math.floor(Math.random() * this)
}

/**
 * ??
 * @link https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Operators/Nullish_coalescing_operator
 * @returns {boolean}
 */
function nullish(args) {
  return !(args !== null && args !== undefined)
}

async function generateProfilePicture(mediaUpload) {
  let bufferOrFilePath
  if (Buffer.isBuffer(mediaUpload)) bufferOrFilePath = mediaUpload
  else if ('url' in mediaUpload) bufferOrFilePath = mediaUpload.url.toString()
  else bufferOrFilePath = await Baileys.toBuffer(mediaUpload.stream)
  const { read, MIME_JPEG, AUTO } = await Promise.resolve().then(
    async () => (await import('jimp')).default
  )
  const jimp = await read(bufferOrFilePath)
  const min = jimp.getWidth()
  const max = jimp.getHeight()
  const cropped = jimp.crop(0, 0, min, max)
  return {
    img: await cropped
      .quality(100)
      .scaleToFit(720, 720, AUTO)
      .getBufferAsync(MIME_JPEG)
  }
}

// TypeError: Cannot read properties of null (reading 'user')
//     at WebMessageInfo.get (file:///home/container/lib/simple.js:888:70)
//     at Object.value (file:///home/container/lib/simple.js:731:61)
//     at Object.handler (file:///home/container/handler.js?update=1646537086773:18:10)
//     at EventEmitter.emit (node:events:532:35)
//     at Object.all (file:///home/container/plugins/_templateResponse.js?update=1646538543307:79:13)
//     at async Object.handler (file:///home/container/handler.js?update=1646537086773:346:21)
