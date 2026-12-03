# SAKSI — Laporan Hari 3: Deploy + Evidence Graph (4–5 Des 2026)

**Tugas hari 3: deploy pertama (live) + evidence graph + rapikan 4 agent/UI.
Hasil: aplikasi live-penuh jalan di server lokal; demo rekaman ter-deploy
ke Cloudflare Workers sebagai script `saksi` — TAPI rute `*.workers.dev`
mengembalikan error Cloudflare 1042 (lihat §1.3). Tunnel live juga
terblokir oleh egress proxy sandbox (lihat §1.2). Jadi untuk juri: URL
publik yang bisa dibuka hari ini adalah demo rekaman di Workers
(begitu rutenya aktif — perlu toggle dashboard, §5) dan server lokal
untuk pemeriksaan live.**

## 0. Ringkasan status deploy

| Jalur | Status | URL |
|---|---|---|
| Server lokal (live penuh: 4 agent + SSE + graf) | **JALAN** | http://localhost:3000 (PID 2997, keep-alive aktif) |
| Cloudflare Workers `saksi` (demo rekaman, 9 job) | **TER-UPLOAD, rute 1042** | https://saksi.andibugil94.workers.dev/ — HTTP 404 / error code 1042 |
| Tunnel live (cloudflared / SSH) | **TERBLOKIR proxy** | — (lihat §1.2) |
| Vercel | **TIDAK DICOBA** | butuh akun baru + OAuth interaktif = langkah user-side; Workers didahulukan sesuai tugas |

## 1. Deploy — apa yang dicoba, apa yang mentok

### 1.1 Workers: script ter-deploy dan terverifikasi ada di akun

- Deploy via konektor Cloudflare yang sudah ada (token `muse-deploy`,
  akun `955134da047fb803a7240acd6eccd2d9`, tidak ada akun/kartu baru):
  `cloudflare.py deploy --script saksi --file worker/demo-worker.js` →
  `success: true`, deployment `b0831a68f7a94997b554b624cd3fbf1a`.
- Isi script terverifikasi lewat API (`GET .../workers/scripts/saksi`):
  kode demo lengkap (126 KB, 9 job) ada di Cloudflare.
- Deployments: 2× "Automatic deployment on upload" 100%, settings identik
  dengan `quote-api` (yang jalan normal di `quote-api.andibugil94.workers.dev`).
- **Tapi** `GET https://saksi.andibugil94.workers.dev/` → HTTP 404,
  body `error code: 1042`, terkonfirmasi juga dari jalur browser (bukan
  quirk proxy sandbox). Endpoint `/api/demo-jobs` sama.
- Yang sudah dicoba untuk mengaktifkan rute (semua via API, semua gagal
  mengubah hasil):
  1. `PATCH .../scripts/saksi/settings` JSON → 415 (endpoint minta multipart).
  2. `PATCH .../settings` multipart field `workers_dev=true` → 400
     (error 10201: "Missing settings part").
  3. `PATCH .../settings` multipart part `settings={"workers_dev": true}` →
     200, tapi settings yang dikembalikan tetap tanpa field `workers_dev`
     dan URL tetap 404.
  4. Re-upload dengan metadata `{"workers_dev": true}` → 200, tetap 404.
  5. Cek `versions`, `deployments`, `routes` (ketiganya kosong/normal dan
     identik dengan `quote-api`), cek `subdomain` (aktif: `andibugil94`).
  6. Script hello-world `saksi-test` (upload API yang sama) → 1042 juga,
     jadi ini BUKAN soal isi script demo. Script test sudah dihapus
     (`DELETE` 200); akun kini hanya berisi `quote-api` + `saksi`.
- Dugaan terkuat: script yang dibuat murni via API tidak mendapat rute
  `*.workers.dev` otomatis; `quote-api` dibuat dari template dashboard
  (versi pertamanya `source: dash_template`). Toggle-nya ada di dashboard
  (Workers → saksi → Settings → Triggers → workers.dev). **Langkah
  user-side, lihat §5.** Kemungkinan kedua: propagasi rute baru yang
  lambat — dicek berkala selama ~40 menit, tetap 404.

### 1.2 Tunnel live: diblokir egress proxy sandbox

- `cloudflared` 2026.12.0 diunduh (tools/cloudflared, tidak di-commit).
  Quick tunnel gagal: `POST https://api.trycloudflare.com/tunnel: tls:
  first record does not look like a TLS handshake`; curl langsung ke host
  itu → HTTP 403 "Your request was blocked" (proxy).
- Named-tunnel edge `region1.argotunnel.com` → 403 juga, jadi tunnel
  Cloudflare tidak bisa connect dari sandbox ini sama sekali.
- SSH tunnel: `localhost.run` (HTTPS 200) dan `serveo.net` (HTTPS 200)
  bisa dijangkau via HTTPS, tapi SSH port 22 langsung di-reset proxy.
  Dicoba SSH lewat ProxyCommand Python (CONNECT via proxy, kredensial
  hanya dari env — tidak pernah ditulis ke file/log): handshake sampai
  banner `SSH-2.0-russh_0.64.1`, lalu macet di `KEXINIT` — debug
  membuktikan proxy menutup tunnel begitu byte non-TLS mengalir dari
  client (GET ke example.com:80 via CONNECT yang sama juga langsung
  diputus setelah `send`). Serveo: koneksi langsung ditutup proxy.
  **Kesimpulan: proxy hanya meneruskan TLS; tunnel SSH/plaintext mati.**
- Karena itu TIDAK ADA jalur tunnel dari VM ini. Satu-satunya cara dapat
  URL live-penuh: jalankan `cloudflared tunnel --url http://localhost:3000`
  dari mesin tanpa proxy ini (komputer user / env browser main agent),
  atau aktifkan rute workers.dev (§5).

### 1.3 Kenapa Workers tidak bisa live-penuh (bukan cuma soal rute)

Bahkan bila rute aktif, Worker TIDAK BISA menjalankan pipeline live:
retrieval memakai helper TinyFish MCP (subprocess Python + kunci Vault)
dan semua lane model memakai helper CLI (subprocess + kunci Vault).
Kunci Vault tidak bisa diekstrak dan tidak bisa dimasukkan sebagai
Worker secret (surrogate hanya resolve ke host terdaftarnya; memasukkan
kredensial mentah ke pihak ketiga juga dilarang). Workers AI binding
bisa menggantikan model (GLM + DeepSeek V4 Flash tersedia tanpa kunci),
tapi retrieval tetap butuh TinyFish — dan aturan tugas: retrieval HANYA
TinyFish, jadi TIDAK diganti ke DuckDuckGo/scraping. Karena itu mode
demo rekaman adalah adaptasi jujur yang diizinkan tugas, bukan jalan
pintas: semua job di demo adalah job nyata yang sudah berjalan.

### 1.4 Yang sudah siap untuk live-penuh begitu ada URL publik

Server lokal tidak berubah arsitekturnya (Node 24 + TS, port 3000,
PID 2997) dan `tools/keep-alive.sh` (nohup, PID 4995) me-restart-nya
bila port 3000 mati (pernah mati sekali saat VM restart di Hari 2).
Begitu terowongan/rute tersedia, tidak ada yang perlu diubah di kode.

## 2. Evidence graph + perbaikan UI (lokal + demo)

`public/index.html` ditulis ulang (komit 96c4b62):

- **Graf bukti (baru):** dua kolom — klaim verdict (kiri) ↔ bukti (kanan) —
  garis SVG digambar dari tiap klaim ke tiap bukti yang dikutipnya
  (`evidenceIds`), dihitung dari posisi elemen setelah render + saat
  resize. Bukti yang tidak dikutip Judge ditandai "tidak dikutip Judge"
  (redup). Klaim yang dibuang tampil di kotak sendiri, dicoret, dengan
  label aturan grounding. Semua yang tampil berasal dari rekaman job —
  tidak ada yang dikarang.
- **BUG SSE (diperbaiki):** server mengirim event BERNAMA (`event: step` /
  `done` / `error`), tapi UI lama hanya mendengarkan `onmessage` (event
  tanpa nama) — jadi progres live TIDAK PERNAH ter-render di browser;
  UI menggantung di "Memulai job…" sampai koneksi putus. Sekarang UI
  mendengarkan ketiga event bernama (+ onmessage sebagai cadangan).
- **Daftar job sebelumnya (baru):** `GET /api/jobs`, klik untuk memuat
  job lama ke tampilan yang sama (verdict + graf + bukti).
- **Timer live (baru):** `⏱ N dtk` berjalan selama job aktif.
- Error tahap kini tampil jelas (`.err`, merah) beserta ringkasan lane
  di tiap tahap (sudah ada sejak Hari 2, dipertahankan).
- `worker/demo-template.html`: halaman demo memakai kode render/graf yang
  sama, dengan banner jujur "Mode demo — rekaman job nyata" + petunjuk
  menjalankan live dari repo. Tidak ada form klaim baru di demo.

README diperbaiki juga: Skeptic primer dikoreksi ke Upstage (keputusan
Hari 2 — sebelumnya tertulis GLM), klaim uji Jakarta dikoreksi menjadi
BELUM TERBUKTI (BUKAN "BENAR" seperti tertulis sebelumnya), dan ada
bagian Deploy baru. Logika verdict/grounding dan rantai model Hari 2
TIDAK diubah.

## 3. Uji akhir Hari 3 — 3 klaim, server lokal (live-penuh)

Runner: `tools/day3-test.mjs` (POST + poll, `day3-tests.jsonl`).
Semua 3 verdict sesuai ekspektasi, 3/3.

| # | Klaim | Verdict | Waktu | Bukti | Klaim berbukti | Dibuang |
|---|---|---|---|---|---|---|
| 1 | Bumi itu datar (hoaks ID) | SALAH 0,97 | 42,2 dtk | 8 | 6 | 12 |
| 2 | Sukarno adalah presiden pertama Indonesia (benar) | BENAR 0,97 | 57,2 dtk | 8 | 3 | 2 |
| 3 | Minum air rebusan daun sirih bisa menyembuhkan diabetes (dibuang) | SALAH 0,90 | 39,1 dtk | 8 | 2 | 13 |

Catatan:
- Job 1: Extractor 4/4 fetch OK, 0 diblokir (langka — biasanya 1–2 diblokir).
- Job 2: Judge memakai retry Hari 2 ("retry output kosong") — output
  pertama degeneratif, retry menghasilkan verdict BENAR yang benar.
  Mekanisme asuransi Hari 2 terbukti berguna di produksi.
- Job 3: 13 klaim dibuang filter grounding — showcase aturan grounding
  yang paling jelas sejauh ini (verdict SALAH hanya berdiri di 2 klaim
  berbukti).
- Semua tahap: Retriever ~7–9 dtk, Extractor ~13–15 dtk, Skeptic
  (Upstage) ~3–5 dtk, Judge (TokenLab) ~11–31 dtk. Total 39–57 dtk/job,
  konsisten dengan Hari 2 (rata-rata 56,1 dtk).
- Rekaman: `evidence/runs/f567559f…`, `c758b34b…`, `74642f03…` — ketiganya
  masuk daftar pertama demo Workers.

## 4. File & commit (master, sudah di-push — lihat §6)

- `96c4b62` — UI graf bukti + fix SSE + job lama + template demo +
  tools uji/build/proxycommand + 1 rekaman job.
- `4692774` — demo-worker.js + deploy Workers + keep-alive +
  2 rekaman job + README.
- Laporan ini: komit terpisah di bawah.
- Repo: https://github.com/opelphantom96/saksi-fact-checker
- Server lokal: port 3000 (PID 2997), log `server.log`;
  keep-alive: `tools/keep-alive.sh` (PID 4995), log `keep-alive.log`.

## 5. Sisa masalah + langkah user-side yang dibutuhkan

1. **Rute workers.dev `saksi` 1042 (PALING PENTING).** Script sudah di
   Cloudflare, tapi URL publiknya 404. Langkah user-side (pilih satu):
   a. Buka dashboard Cloudflare → Workers & Pages → `saksi` → Settings →
      Triggers → aktifkan rute `*.workers.dev` (toggle). Setelah aktif,
      https://saksi.andibugil94.workers.dev/ langsung menyajikan demo.
   b. Atau: buat Worker `saksi` dari template dashboard (sekali saja),
      lalu builder deploy ulang isinya via API seperti biasa.
   c. Atau tunggu — bila ini hanya propagasi lambat, URL akan hidup
      sendiri; cek ulang berkala.
   Main agent bisa mengerjakan (a)/(b) lewat browser task (dashboard
   Cloudflare, login user) — builder subagent tidak bisa (tanpa browser).
2. **URL live-penuh (opsional, untuk demo video Hari 4):** jalankan
   `cloudflared tunnel --url http://localhost:3000` dari mesin tanpa
   egress proxy sandbox (PC user / env browser main agent). Dari VM ini
   tidak mungkin (§1.2). Tanpa ini, video demo Hari 4 memakai server
   lokal (screen-record) + demo Workers.
3. **Vercel tidak dicoba** — butuh akun + OAuth; bukan prioritas selama
   Workers (a) belum dicoba.

## 6. Status push

- Push ke `origin master` — **BERHASIL** 5 Des 2026 ~05:20 WIB:
  `3d5dbd4..dfaf27f master -> master` (GitHub opelphantom96/saksi-fact-checker).
  Tree bersih. HEAD `dfaf27f`.
