# RangkaKampus

**Simulator rangkaian kampus dalam pelayar.** Lukis topologi, rancang VLAN dan subnet dengan VLSM, semak alamat secara automatik, dan surih satu ping dari PC ke PC, langkah demi langkah.

Live demo: https://akmalz07.github.io/rangkakampus/

Sebelum peralatan dipasang, jurutera rangkaian melukis topologi, membahagi rangkaian kepada VLAN dan merancang alamat. Kesilapan kecil seperti IP bertindih atau gateway salah biasanya hanya dijumpai selepas pengguna mengadu tiada internet. RangkaKampus membolehkan reka bentuk itu diuji dahulu.

## Apa yang ia buat

| Halaman | Fungsi |
|---|---|
| Dashboard | Bilangan peranti dan VLAN, penggunaan alamat setiap VLAN, ruang alamat, status reka bentuk, isu utama dan capaian ping antara VLAN |
| Topologi | Seret router, switch, access point, PC, laptop dan server; sambung dengan kabel; tetapkan VLAN, IP, mask dan gateway |
| Pelan VLAN & subnet | VLSM daripada blok asas dan bilangan host setiap jabatan, dengan penerangan setiap langkah dalam Bahasa Melayu |
| Semakan | IP bertindih, alamat rangkaian/broadcast sebagai host, IP di luar subnet VLAN, mask tidak sama, gateway salah atau tiada, VLAN AP tidak sepadan, subnet bertindih di router, VLAN penuh, gelung switch, peranti tidak bersambung; dan matriks ping semua host |
| Laluan paket | Animasi ping: keputusan subnet, ARP, gateway, jadual laluan router, tag VLAN, dan balasan menggunakan tetapan destinasi sendiri |
| Konfigurasi | Konfigurasi gaya Cisco IOS untuk router (router-on-a-stick, DHCP pilihan), switch (access/trunk) dan host |

## Model rangkaian

- Link switch ke PC, server atau AP ialah port access dalam VLAN peranti itu. Link switch ke switch atau ke router ialah trunk 802.1Q.
- Satu router dengan subinterface bagi setiap VLAN. Gateway ialah alamat boleh guna pertama setiap subnet.
- VLSM: host + 1 gateway + 2 (rangkaian dan broadcast), dibundarkan ke kuasa dua; VLAN terbesar diagih dahulu.
- Had: laluan antara router (static/OSPF), ACL, NAT, DHCP sebenar dan STP tidak disimulasi. IPv4 sahaja.

## Data

Tiada pangkalan data. Reka bentuk disimpan dalam `localStorage` pelayar dan boleh dieksport atau diimport sebagai JSON. Senario contoh (kampus betul dan kampus dengan 4 ralat) ditulis tangan dalam [`js/presets.js`](js/presets.js).

## Jalankan

```bash
npm install
npm run css     # bina css/app.css dengan Tailwind v4
npm test        # uji logik VLSM, semakan dan ping
npm start       # http://localhost:8000
```

Logik rangkaian ada dalam [`js/net.js`](js/net.js) tanpa DOM, jadi ia boleh diuji dalam Node.

## Kredit

UI dibina atas template TailwindAdmin (MIT, lihat `tailwind/LICENSE-tailwindadmin.txt`). Ikon: Solar (CC BY 4.0) dan Material Design Icons (Apache 2.0), disimpan dalam repo melalui `npm run icons`.

Lesen MIT.
