<p align="center">
<img src="https://raw.githubusercontent.com/Chandra-XD/cn-grabbed-result/main/media/gif/itsuka%20kotori%20on%20Tumblr.gif" />
</p>

<a href="https://github.com/Chandra-XD/ItsukaChan/network/members"><img title="Forks" src="https://img.shields.io/github/forks/Chandra-XD/ItsukaChan?label=Forks&color=blue&style=flat-square"></a>
<a href="https://github.com/Chandra-XD/ItsukaChan/watchers"><img title="Watchers" src="https://img.shields.io/github/watchers/Chandra-XD/ItsukaChan?label=Watchers&color=green&style=flat-square"></a>
<a href="https://github.com/Chandra-XD/ItsukaChan/stargazers"><img title="Stars" src="https://img.shields.io/github/stars/Chandra-XD/ItsukaChan?label=Stars&color=yellow&style=flat-square"></a>
<a href="https://github.com/Chandra-XD/ItsukaChan/issues"><img title="Issues" src="https://img.shields.io/github/issues/Chandra-XD/ItsukaChan?label=Issues&color=success&style=flat-square"></a>

# ItsukaChan

Bot WA jadul yang dihidupin lagi, sekarang pake [Baileys itsliaaa](https://github.com/itsliaaa/baileys). Isinya ya gitu-gitu aja, downloader, menu grup, tools, game receh, sama self bot. Fitur lengkapnya cek sendiri pake `.menu`, kontak owner pake `.owner`.

Yang udah support dari Baileys-nya: button, interactive/native flow, list, carousel, poll, album foto+video, sticker pack, rich response, edit/hapus pesan, reaction, pin, forward, newsletter, status, product/order/payment, sama semua event-nya kepasang. Pesan yang diedit jadi command juga tetep dibales bot, misal lu kirim pesan biasa terus lu edit jadi `.menu`.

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

Masukin nomor bot di console, pake kode negara, contoh `6281234567890`, jangan pake `08`. Nanti muncul pairing code, masukin di WA nomor bot: Perangkat tertaut > Tautkan perangkat > Tautkan dengan nomor telepon. Kalo udah konek, stop connect-nya pake `Ctrl+C`.

Terakhir run botnya:

```bash
npm start
```

Udah, gitu doang. Restart berikutnya tinggal `npm start` lagi, nggak usah pairing ulang selama folder `session/` masih ada dan belum lu lepas dari WA. Folder `session/` jangan dibagi ke siapa-siapa, itu sama aja login WA lu.

Node yang dipake minimal versi 20, di Node 26 aman.

**ffmpeg wajib dipasang**, jangan diskip. Stiker audio dari video butuh ffmpeg buat ngambil audionya, fitur audio lain kaya `.tomp3` juga butuh. Kalo ffmpeg nggak ada, bot emang tetep jalan, tapi stiker audio dari video bakal gagal atau audionya nggak bunyi. ImageMagick yang opsional, nggak ada juga nggak apa-apa.

Pasang ffmpeg-nya gampang:

- VPS / Ubuntu / Debian: `apt update && apt install -y ffmpeg`
- Termux: `pkg install ffmpeg -y`
- Panel Pterodactyl: pastiin egg/image panelnya udah ada ffmpeg-nya, kalo belum ada minta admin panelnya pasangin atau ganti egg yang udah include ffmpeg, soalnya di panel biasanya lu nggak bisa `apt install` sendiri.
- Windows / RDP: download ffmpeg dari web resminya, ekstrak, terus masukin folder `bin`-nya ke PATH.

Cek udah kepasang apa belum pake `ffmpeg -version`. Kalo keluar versinya, aman.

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

Biar botnya nggak mati pas SSH ditutup, jalanin pake `screen` atau `tmux`, atau pake pm2:

```bash
npm install -g pm2
pm2 start npm --name itsukachan -- start
pm2 save
```

### Run di RDP / Windows

Install dulu Git, NodeJS, sama ffmpeg dari web resminya, ffmpeg-nya wajib ya, masukin folder `bin` ffmpeg ke PATH. ImageMagick kalo mau aja. Abis itu buka CMD/PowerShell:

```bash
git clone https://github.com/Chandra-XD/ItsukaChan
cd ItsukaChan
npm install
node connect.js
npm start
```

Jangan tutup jendela CMD-nya kalo mau botnya tetep nyala, atau pake pm2 kaya di VPS.

### Run di panel Pterodactyl

Upload/clone script ini ke panel, pastiin egg-nya NodeJS dan udah ada ffmpeg-nya, soalnya stiker audio dari video butuh ffmpeg dan di panel lu biasanya nggak bisa pasang sendiri. Kalo egg-nya belum ada ffmpeg, minta admin panelnya pasangin dulu. Di console panel jalanin urutannya sama:

```bash
npm install
node connect.js
```

Masukin nomor bot di console panel, pairing code-nya masukin di WA. Kalo udah konek, stop, terus ganti startup command panelnya jadi:

```bash
npm start
```

Abis itu tinggal pencet Start di panel. Kalo panel lu nggak bisa input di console pas `node connect.js`, ambil session-nya di tempat lain dulu, terus upload folder `session/`-nya ke panel.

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

Kalo di Termux biasa error aneh-aneh, pake Ubuntu di Termux:

```bash
apt update && apt full-upgrade
apt install wget curl git proot-distro
proot-distro install ubuntu
proot-distro login ubuntu
apt update && apt install -y git nodejs npm ffmpeg imagemagick
git clone https://github.com/Chandra-XD/ItsukaChan
cd ItsukaChan
npm install
node connect.js
npm start
```

### Run lokal / laptop

Sama kaya RDP, install Git + NodeJS, clone, `npm install`, `node connect.js`, `npm start`. Beres.

## Ganti owner

Semua setting ada di `config.js`, nggak usah bikin `.env`, emang nggak ada isinya buat bot ini.

Owner diatur di `global.owner`, formatnya `[nomor, nama, isCreator, lid opsional]`:

```js
global.owner = [
  ['6281234567890', 'Nama Owner', true],
  // owner tambahan tinggal ganti 1/2/3 pake nomor WA-nya, nama kosong juga bisa
  ['1', '', true],
  ['2', '', true],
  ['3', '', true]
]
```

Nomor pake kode negara tanpa `+`. Baris 1/2/3 yang belum diganti bakal diabaikan bot, nggak ngasih akses ke siapa-siapa. Semua baris owner dicek, bukan cuma yang pertama, jadi owner tambahan juga bisa pake command owner.

Kalo chat owner nggak dikenali bot gara-gara WA ngirimnya pake kode `@lid`, isi LID-nya di kolom keempat:

```js
['6281234567890', 'Nama Owner', true, '123456789012345@lid']
```

## Struktur folder

```text
ItsukaChan/
├── config.js      # owner sama setting bot
├── connect.js     # ambil session / pairing, sekali di awal doang
├── index.js       # pintu masuk npm start
├── main.js        # koneksi WA sama event
├── handler.js     # yang ngurus command masuk
├── server.js      # server web kecil
├── lib/           # helper kirim pesan, store, converter
├── plugins/       # semua command bot, satu file satu fitur
├── src/           # aset menu sama gambar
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
