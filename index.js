console.log('Starting...')

import os from 'os'
import chalk from 'chalk'
import yargs from 'yargs'
import cfonts from 'cfonts'
import { fileURLToPath } from 'url'
import { join, dirname } from 'path'
import { createRequire } from 'module'
import { createInterface } from 'readline'
import { setupMaster, fork } from 'cluster'
import { watchFile, unwatchFile, existsSync, readFileSync } from 'fs'

// https://stackoverflow.com/a/50052194
const { say } = cfonts
const rl = createInterface(process.stdin, process.stdout)
const __dirname = dirname(fileURLToPath(import.meta.url))
const require = createRequire(__dirname) // Bring in the ability to create the 'require' method
const { name, author } = require(join(__dirname, './package.json')) // https://www.stefanjudis.com/snippets/how-to-import-json-files-in-es-modules-node-js/

say('Lightweight\nWhatsApp Bot', {
  font: 'chrome',
  align: 'center',
  gradient: ['red', 'magenta']
})
say(`${name} By @${author.name || author}`, {
  font: 'console',
  align: 'center',
  gradient: ['red', 'magenta']
})

var isRunning = false
/**
 * Start a js file
 * @param {String} file `path/to/file`
 */
function start(file) {
  if (isRunning) return
  isRunning = true
  let args = [join(__dirname, file), ...process.argv.slice(2)]
  say([process.argv[0], ...args].join(' '), {
    font: 'console',
    align: 'center',
    gradient: ['red', 'magenta']
  })
  setupMaster({ exec: args[0], args: args.slice(1) })
  let p = fork()
  p.on('message', (data) => {
    console.log('[RECEIVED]', data)
    switch (data) {
      case 'reset':
        p.process.kill()
        isRunning = false
        start.apply(this, arguments)
        break
      case 'uptime':
        p.send(process.uptime())
        break
    }
  })
  p.on('exit', (_, code) => {
    isRunning = false
    console.error('Exited with code:', code)
    if (code !== 0) return start(file)
    watchFile(args[0], () => {
      unwatchFile(args[0])
      start(file)
    })
  })
  let opts = new Object(yargs(process.argv.slice(2)).exitProcess(false).parse())
  if (!opts['test'])
    if (!rl.listenerCount())
      rl.on('line', (line) => {
        p.emit('message', line.trim())
      })

  console.log(chalk.yellow(`${os.type()}, ${os.release()} - ${os.arch()}`))
  const ramInGB = os.totalmem() / (1024 * 1024 * 1024)
  console.log(chalk.yellow(`Total RAM: ${ramInGB.toFixed(2)} GB`))
  const freeRamInGB = os.freemem() / (1024 * 1024 * 1024)
  console.log(chalk.yellow(`Free RAM: ${freeRamInGB.toFixed(2)} GB`))
  console.log(chalk.yellow(`Script by Chandra-XD`))

  const { version, description, author } = require(
    join(__dirname, './package.json')
  )
  console.log(chalk.blue.bold(`\nPackage Information`))
  console.log(chalk.cyan(`Name: ${name}`))
  console.log(chalk.cyan(`Version: ${version}`))
  console.log(chalk.cyan(`Description: ${description}`))
  console.log(chalk.cyan(`Author: ${author.name}`))

  console.log(chalk.blue.bold(`\nCurrent Time`))
  const currentTime = new Date().toLocaleString()
  console.log(chalk.cyan(`${currentTime}`))
}

// Cek sesi: pairing hanya lewat connect.js
function sessionRegistered() {
  try {
    const credsPath = join(__dirname, 'session', 'creds.json')
    if (!existsSync(credsPath)) return false
    return !!JSON.parse(readFileSync(credsPath, 'utf8')).registered
  } catch {
    return false
  }
}

if (sessionRegistered()) {
  start('main.js')
} else {
  console.log('Session belum ada. Jalankan node connect.js dulu buat ambil sesi, lalu npm start.')
  process.exit(1)
}

process.on('unhandledRejection', () => {
  console.error(
    chalk.red(`Unhandled promise rejection. Script will restart...`)
  )
  start('main.js')
})

process.on('exit', (code) => {
  console.error(chalk.red(`Exited with code: ${code}`))
  console.error(chalk.red(`Script will restart...`))
  start('main.js')
})
