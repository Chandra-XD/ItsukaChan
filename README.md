# ItsukaChan

Bot WhatsApp sederhana berbasis [Baileys itsliaaa](https://github.com/itsliaaa/baileys), fokusnya downloader dan self bot. Script lama yang sudah dirapikan dan disesuaikan supaya jalan dengan Baileys sekarang.

Kirim `.menu` ke bot buat lihat daftar perintahnya, dan `.owner` buat kontak owner.

## Fitur utama

- Downloader: Facebook (foto dan video), TikTok, Instagram, dan lainnya, lihat menu.
- Grup: antilink, welcome, pengaturan grup, AFK.
- Tools, info, game, dan RPG ringan.
- Perintah owner termasuk eval, hanya untuk nomor yang terdaftar di `config.js`.
- Pesan yang diedit jadi perintah tetap diproses bot. Contoh: kirim pesan biasa, lalu edit jadi `.menu`, bot akan membalas.

## Dukungan Baileys itsliaaa

Bot ini memakai `@whiskeysockets/baileys` yang diarahkan ke `github:itsliaaa/baileys` di `package.json`. Helper kirimnya ada di `lib/simple.js`, antara lain:

- Button, interactive message / native flow, list, dan carousel.
- Poll, lokasi, event, album foto+video, sticker pack.
- Rich response dengan footer AI (`conn.sendAI` / `conn.sendRichResponse`).
- Edit pesan, hapus pesan, reaction, pin, dan forward.
- Meta service label: kirim dengan `secureMetaServiceLabel: true`.
- Newsletter/channel, status, product, order, dan payment.
- Semua event Baileys terpasang: chats, contacts, groups, lid-mapping, presence, blocklist, labels, newsletter, settings, dan lainnya.

Contoh eval untuk owner:

```js
await conn.sendAI(m.chat, 'Halo, ini pesan dengan footer AI', m)
```

```js
let msg = await conn.reply(m.chat, 'Loading...', m)
await conn.editMessage(m.chat, msg.key, 'Selesai ✅')
```

## Syarat

- Node.js 20 ke atas (teruji di Node 26) dan npm.
- Git, buat clone repo.
- ffmpeg dan ImageMagick **opsional**. Tanpa keduanya bot tetap jalan, tapi kirim video dan stiker tertentu bisa tidak bekerja.

## Cara install

```bash
git clone https://github.com/Chandra-XD/ItsukaChan.git
cd ItsukaChan
npm install
```

## Cara ambil sesi (pairing)

Pairing hanya lewat `connect.js`. Jalankan sekali di awal:

```bash
node connect.js
```

1. Masukkan nomor WhatsApp bot saat diminta, format internasional tanpa tanda `+`, contoh `6281234567890`.
2. Terminal menampilkan pairing code.
3. Di WhatsApp nomor bot, buka **Perangkat tertaut** → **Tautkan perangkat** → **Tautkan dengan nomor telepon**, lalu masukkan pairing code itu.
4. Kalau sudah terhubung, hentikan `connect.js` dengan `Ctrl+C`. Sesi tersimpan di folder `session/`.

Jangan bagikan folder `session/` ke siapa pun, isinya sama seperti login WhatsApp kamu.

## Cara run

```bash
npm start
```

Bot langsung jalan memakai sesi yang sudah ada. Kalau sesi belum ada, bot akan memberi tahu untuk menjalankan `node connect.js` dulu.

Restart berikutnya tidak perlu pairing ulang: matikan bot, jalankan `npm start` lagi, bot langsung terhubung selama sesi di `session/` masih valid. Pairing ulang hanya perlu kalau sesi dihapus atau perangkat ditautkan dilepas dari WhatsApp.

## Tambah owner

Semua pengaturan ada di `config.js`. **Tidak perlu file `.env`**, jangan bikin `.env` untuk bot ini.

Owner diatur di `global.owner` dengan format `[nomor, nama, isCreator, lid opsional]`:

```js
global.owner = [
  ['6281234567890', 'Nama Owner', true, '123456789012345@lid'],
  // contoh owner tambahan, ganti 1/2/3 dengan nomor WhatsApp-nya
  ['1', '', true],
  ['2', '', true],
  ['3', '', true]
]
```

- Nomor ditulis format internasional tanpa `+` dan tanpa spasi.
- Baris `1`, `2`, `3` itu contoh kosong. Ganti dengan nomor owner tambahan, nama boleh dikosongkan. Owner tambahan juga dapat akses perintah owner termasuk eval.
- Baris contoh yang belum diganti otomatis diabaikan bot, tidak memberi akses ke siapa pun.
- LID opsional: WhatsApp sekarang kadang mengirim chat sebagai kode `@lid`, bukan nomor. Kalau owner tidak dikenali bot, isi LID-nya di elemen keempat seperti contoh di atas.
- Semua entri `global.owner` dicek bot, bukan cuma entri pertama.

## Struktur folder

```text
ItsukaChan/
├── config.js      # owner dan pengaturan bot
├── connect.js     # ambil sesi / pairing, jalankan sekali di awal
├── index.js       # pintu masuk npm start
├── main.js        # koneksi WhatsApp dan event
├── handler.js     # pemroses perintah
├── server.js      # server web kecil
├── lib/           # helper kirim pesan, store, converter
├── plugins/       # semua perintah bot, satu file satu fitur
├── src/           # aset menu dan gambar
├── session/       # sesi login WhatsApp, jangan dibagikan
└── database.json  # data user dan pengaturan, dibuat otomatis
```

Plugin dimuat otomatis dari folder `plugins/`. Menambah fitur cukup buat file baru di sana mengikuti pola plugin yang sudah ada.

## Peringatan banned

Mengundang atau mengirim pesan ke nomor di luar kontak, apalagi banyak dan cepat, gampang kena banned WhatsApp. Itu aturan server WhatsApp, berlaku untuk Baileys apa pun.

Biar awet:

- Layani orang yang chat duluan atau menyimpan nomor bot.
- Kasih jeda antar kiriman, jangan broadcast massal.
- Jangan undang orang asing ke grup bertubi-tubi.

Pakai bot ini dengan risiko sendiri. Nomor yang kena banned adalah tanggung jawab pemakai.

## Lisensi

GPL-3.0-or-later, lihat [LICENSE](LICENSE).
