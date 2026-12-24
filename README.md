# ItsukaChan

Bot WA jadul yang dihidupin lagi, sekarang pake [Baileys itsliaaa](https://github.com/itsliaaa/baileys). Isinya downloader, stiker, fitur grup, tools, game receh, sama self bot. Fitur lengkapnya cek sendiri pake `.menu`, kontak owner pake `.owner`. Website-nya ada di https://chandra-xd.github.io/ItsukaChan/

Yang udah support dari Baileys-nya: button, interactive/native flow, list, carousel, poll, album foto+video, sticker pack, rich response, edit/hapus pesan, reaction, pin, forward, newsletter, status, product/order/payment, sama semua event-nya kepasang. Pesan yang diedit jadi command juga tetep dibales bot, misal lu kirim pesan biasa terus lu edit jadi `.menu`.

Menu-nya rapi, satu fitur cuma tampil satu command. Alias/singkatan lamanya tetep jalan, cuma nggak ditampilin dobel di menu. Jadi `.s`, `.tt`, `.ig`, `.fb`, `.pin`, `.x`, `.unblur`, `.m` dan kawan-kawannya aman dipake.

## Fitur

### Downloader

TikTok video/foto slide, Instagram foto/video/carousel, Facebook, Twitter/X, Pinterest link sama pencarian kata kunci, YouTube audio/video/pencarian, Google Drive, Mega file sama folder, SoundCloud, GitHub repo, Pixiv, Danbooru, dan downloader lain yang ada di menu. Mega sama GDrive batasnya 500 MB, mimetype-nya dibenerin biar file kebaca bener di WA.

### Stiker dan general

Stiker, smeme, ATTP/TTP, QC, bacot, menu, toimg, tomp3, tovn, wm, HD gambar, colorize, dehaze, screenshot web, translate, Wikipedia, jadwal sholat, fetch, RVO buat media sekali lihat, sendquote buat nerusin pesan yang dibalas, ping, speedtest, runtime, stats, dan lainnya. Stiker sama smeme masuk kategori general di menu.

Stiker bisa biasa, GIF, atau stiker audio. Reply media punya bot sendiri juga bisa, misal habis download gambar terus reply pake `.s`. Watermark stiker diatur sekali di `config.js` lewat `global.wm`, nggak ada credit nempel di plugin.

### Grup

Link grup, reset link, info grup, getbio, promote, demote, kick, tagall, hidetag, set nama, set deskripsi, set foto grup, group open/close, setwelcome, setbye, cekexpired, antilink, auto-detect, enable/disable, sama AFK.

Peserta grup yang keidentifikasi pake LID udah ditangani, jadi bot nggak lagi dianggap bukan admin padahal admin. Mention juga di-resolve ke nomor asli, bukan digit LID. AFK nggak ngeboom lagi, pesan bot sendiri nggak memicu peringatan AFK.

### Owner dan premium

Addprem, delprem, listpremium, backup, banchat, unbanchat, block, unblock, clearchat, cleartmp, delsesi, setppbot, setexpired, scanbot/jadibot, dan command owner lain di menu. `.backup` ngirim database langsung ke nomor owner, bukan ke chat yang manggil.

### Delay

Delay-nya per user per chat. Yang nyepam cuma dia yang ketahan, user lain di chat yang sama tetep dibalas.

- Chat pribadi: 3 detik per user
- Grup: 5 detik per user
- Premium dan owner: tanpa delay

### Jadibot

Orang lain bisa numpang jadi bot pake nomornya sendiri lewat jadibot/scanbot. Fitur bot numpangannya khusus downloader aja, batas file maksimal 25 MB per file. Bot utama nggak kena batas itu.

### Yang udah dibuang

Fmmods, tempmail, cocofun, sama dropmail udah dihapus dari bot. Sisa apivisit/kanghit juga udah bersih total, jadi nggak ada lagi error `[object Object]` dari situ.

## Baca ini dulu kalo mau pasang

Intinya cuma 3 langkah: install module, ambil session, run.

```bash
git clone https://github.com/Chandra-XD/ItsukaChan
cd ItsukaChan
npm install
```

Abis itu ambil session buat konek ke WA:

```bash
node connect.js
```

Masukin nomor bot di console pake kode negara, jangan pake `08`. Nanti muncul pairing code, masukin di WA nomor bot: Perangkat tertaut > Tautkan perangkat > Tautkan dengan nomor telepon. Kalo udah konek, stop connect-nya pake `Ctrl+C`.

Terakhir run botnya:

```bash
npm start
```

Udah, gitu doang. Restart berikutnya tinggal `npm start` lagi, nggak usah pairing ulang selama folder `session/` masih ada dan belum lu lepas dari WA. Folder `session/` jangan dibagi ke siapa-siapa, itu sama aja login WA lu.

Node yang dipake minimal versi 20.

**ffmpeg wajib dipasang**, jangan diskip. Stiker audio dari video butuh ffmpeg buat ngambil audionya, fitur audio lain kaya `.tomp3` juga butuh. ImageMagick yang opsional, nggak ada juga nggak apa-apa.

Pasang ffmpeg-nya gampang:

- VPS / Ubuntu / Debian: `apt update && apt install -y ffmpeg`
- Termux: `pkg install ffmpeg -y`
- Panel Pterodactyl: pastiin egg/image panelnya udah ada ffmpeg-nya, kalo belum ada minta admin panelnya pasangin atau ganti egg yang udah include ffmpeg.
- Windows / RDP: download ffmpeg dari web resminya, ekstrak, terus masukin folder `bin`-nya ke PATH.

Cek udah kepasang apa belum pake `ffmpeg -version`.

## Run di mana aja

### Run di VPS / SSH

```bash
apt update && apt upgrade -y
apt install -y git nodejs npm ffmpeg imagemagick
git clone https://github.com/Chandra-XD/ItsukaChan
cd ItsukaChan
npm install
node connect.js
npm start
```

Biar botnya nggak mati pas SSH ditutup, jalanin pake `screen` atau `tmux`, atau pake pm2.

### Run di RDP / Windows

Install dulu Git, NodeJS, sama ffmpeg dari web resminya, masukin folder `bin` ffmpeg ke PATH. Abis itu buka CMD/PowerShell:

```bash
git clone https://github.com/Chandra-XD/ItsukaChan
cd ItsukaChan
npm install
node connect.js
npm start
```

Jangan tutup jendela CMD-nya kalo mau botnya tetep nyala, atau pake pm2 kaya di VPS.

### Run di panel Pterodactyl

Upload/clone script ini ke panel, pastiin egg-nya NodeJS dan udah ada ffmpeg-nya. Di console panel jalanin:

```bash
npm install
node connect.js
```

Masukin nomor bot di console panel, pairing code-nya masukin di WA. Kalo udah konek, stop, terus ganti startup command panelnya jadi `npm start`. Kalo panel lu nggak bisa input di console pas `node connect.js`, ambil session-nya di tempat lain dulu, terus upload folder `session/`-nya ke panel.

### Run di Termux

```bash
pkg update && pkg upgrade
pkg install git nodejs ffmpeg imagemagick -y
git clone https://github.com/Chandra-XD/ItsukaChan
cd ItsukaChan
npm install
node connect.js
npm start
```

Kalo di Termux biasa error aneh-aneh, pake Ubuntu di Termux lewat proot-distro, urutan install-nya sama kaya VPS.

### Run lokal / laptop

Sama kaya RDP, install Git + NodeJS, clone, `npm install`, `node connect.js`, `npm start`. Beres.

## Setting owner dan watermark

Semua setting ada di `config.js`, nggak usah bikin `.env`.

Owner diatur di `global.owner`, formatnya `[nomor, nama, isCreator, lid opsional]`. Nomor pake kode negara tanpa `+`. Semua baris owner dicek, bukan cuma yang pertama. Baris placeholder yang belum diganti bakal diabaikan bot. Kalo chat owner nggak dikenali gara-gara WA ngirimnya pake `@lid`, isi LID-nya di kolom keempat.

Watermark stiker diatur di `global.wm` di `config.js`, ganti di situ aja, semua plugin ngikut.

## Struktur folder

```text
ItsukaChan/
├── config.js      # owner, watermark, setting bot
├── connect.js     # ambil session / pairing, sekali di awal doang
├── index.js       # pintu masuk npm start
├── main.js        # koneksi WA sama event
├── handler.js     # yang ngurus command masuk
├── server.js      # server web kecil
├── docs/          # website GitHub Pages
├── lib/           # helper kirim pesan, store, converter
├── plugins/       # semua command bot, satu file satu fitur
├── session/       # session login WA, jangan dibagi
└── database.json  # data user, kebikin otomatis
```

Plugin ke-load otomatis dari folder `plugins/`, mau nambah fitur tinggal bikin file baru di situ ngikutin pola yang udah ada.

## Peringatan dikit

Invite atau kirim pesan ke orang di luar kontak, apalagi banyak dan cepet, itu gampang banget kena banned WA. Baileys apa pun sama aja, yang ngatur server WA-nya. Biar awet, layani yang chat duluan atau nyimpen nomor bot, kasih jeda antar kiriman, jangan broadcast massal, jangan invite orang asing ke grup bertubi-tubi.

Pake script ini risiko sendiri ya, nomor kena banned tanggung jawab yang make.

## Donasi bang

Kalo script ini ngebantu, boleh banget traktir kopi biar semangat ngopreknya:

- [Saweria](https://saweria.co/pnggilajacn)
- [Trakteer](https://trakteer.id/pnggilajacn)

QRIS 1:

![QRIS 1](https://i.ibb.co.com/VYk0Txhk/2138d05f-d842-4eed-b7bc-7fdb61e94ae1.png)

QRIS 2:

![QRIS 2](https://i.ibb.co.com/0jTjc83P/e77374df-44b2-4d2a-8a69-660dede65764.jpg)

Nggak wajib kok, pake aja dulu, donasi belakangan juga nggak apa-apa.

## Thanks To

- Allah SWT
- Orang tua
- [itsliaaa](https://github.com/itsliaaa/baileys) buat Baileys-nya
- [Adiwajshing](https://github.com/adiwajshing)
- [Nurutomo](https://github.com/Nurutomo)
- [BochilGaming](https://github.com/BochilGaming)
- [Ariffb25](https://github.com/ariffb25)
- Semua creator bot dan yang selalu support

## Lisensi

GPL-3.0-or-later, liat [LICENSE](LICENSE).
