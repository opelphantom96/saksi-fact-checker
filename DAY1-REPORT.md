# SAKSI — Laporan Hari 1 (3 Des 2026)

**Keputusan pivot: LANJUT OPSI A (SAKSI).** Retrieval stabil sepanjang hari:
search selalu mengembalikan 10 hasil untuk query Indonesia, fetch berhasil di
sebagian besar sumber (Kompas, AFP, Wikipedia). Tidak ada alasan pivot ke BERKAS.

## Yang dibangun hari ini

Proyek baru di `~/workspace/zyrelyx/saksi/` — Node.js 24 + TypeScript 5.9,
tanpa framework agent, tanpa dependensi runtime (hanya `typescript` +
`@types/node` sebagai devDependency). Semua kode ditulis 3 Des 2026 dari nol.

```
saksi/
├── src/
│   ├── server.ts          HTTP server + SSE (GET /, POST /api/jobs, GET /api/jobs/:id/events)
│   ├── orchestrator.ts    state machine per job: retrieve → extract → attack → judge
│   ├── jobstore.ts        job store JSON (data/jobs.json)
│   ├── retrieval.ts       TinyFish search/fetch via helper CLI (call-tool, tanpa potongan)
│   ├── models.ts          model lanes gratis + fallback chain
│   ├── types.ts           Evidence, Job, Verdict, dsb.
│   └── agents/
│       ├── retriever.ts   3 varian query (klaim, "cek fakta …", "hoaks …"), dedupe URL
│       ├── extractor.ts   fetch 4 URL teratas, kutip verbatim via DeepSeek;
│       │                  fetch diblokir → fallback cuplikan pencarian (via:"snippet")
│       ├── skeptic.ts     menyerang klaim via Cloudflare GLM (model berbeda dari Judge)
│       └── judge.ts       verdict BENAR/SALAH/BELUM TERBUKTI + keyakinan + klaim berbukti
├── public/index.html      UI minimal: form klaim, progres 4 agent live (SSE), verdict + bukti klik
├── evidence/runs/         rekaman JSON tiap job yang selesai
├── README.md, LICENSE (MIT), .gitignore, package.json, tsconfig.json
└── DAY1-REPORT.md         (file ini)
```

**Aturan grounding** ditegakkan dua lapis: prompt Judge melarang klaim tanpa
bukti, DAN filter kode di `orchestrator.ts` memindahkan klaim yang
`evidenceIds`-nya tidak merujuk bukti nyata ke `droppedClaims`. Verdict tanpa
klaim berbukti sama sekali dipaksa menjadi BELUM TERBUKTI.

## Cara menjalankan

```bash
cd ~/workspace/zyrelyx/saksi
npm install
npm run dev        # tsc + node dist/server.js → http://localhost:3000
```

Server sedang berjalan di VM ini (port 3000, `nohup`, log `/tmp/saksi-server2.log`).
Buka http://localhost:3000, tempel klaim, saksikan 4 agent bekerja live.

## Hasil uji — 3 klaim nyata (semua end-to-end, 4 agent jalan)

### 1. Hoaks buaya banjir → SALAH ✅ (job `71387497…`)
- **Klaim:** "Foto buaya berenang di dekat toko kelontong saat banjir adalah asli"
- **Verdict: SALAH, keyakinan 99%** — 1 klaim berbukti, 0 dibuang
- **Bukti (8):** Kompas Cek Fakta 2 Des 2026 (fetch, 3 kutipan verbatim:
  "konten tersebut hoaks dan merupakan hasil rekayasa AI", "Penanda SynthID
  ditemukan", "Hive Moderation … 99% AI"), AFP Fact Check (snippet),
  Instagram Cek Fakta Kompas (fetch). 3 fetch OK, 1 diblokir → fallback snippet.
- **Skeptic:** 2 serangan, 1 penjelasan alternatif ("hasil rekayasa AI").
- **Latency total: 157,5 detik** (Retriever 3,3 dtk · Extractor ~40 dtk ·
  Skeptic ~15 dtk · Judge ~95 dtk — decode DeepSeek lambat, sesuai ekspektasi).

### 2. Jakarta ibu kota → BELUM TERBUKTI (job `f5b150d2…`)
- **Klaim:** "Jakarta adalah ibu kota Indonesia"
- **Verdict: BELUM TERBUKTI, keyakinan 50%** — 1 klaim berbukti, 1 dibuang
  otomatis oleh filter grounding.
- **Alasan Judge (masuk akal):** bukti menyebut Jakarta hanya "de facto"
  pusat pemerintahan dan UU IKN (UU No. 3/2022) memindahkan ibu kota ke
  Nusantara — status de jure memang ambigu. Ini verdict yang bisa
  dipertahankan, bukan kesalahan sistem. Untuk demo "klaim benar", pakai klaim
  yang tidak ambigu (lihat uji 3).
- **Latency total: 125,8 detik.** Catatan: job ini masih memakai deteksi
  bahasa lama (terdeteksi "en") — sudah diperbaiki (lihat bawah).

### 3. Proklamasi kemerdekaan → BENAR ✅ (job `9368a2aa…`)
- **Klaim:** "Indonesia merdeka pada 17 Agustus 1945"
- **Verdict: BENAR, keyakinan 90%** — 1 klaim berbukti (6 kutipan), 1 dibuang.
- **Bahasa terdeteksi "id"** (setelah perbaikan). Skeptic: 8 serangan,
  3 penjelasan alternatif (Judge menjawabnya dengan benar: klaim ini soal
  tanggal proklamasi, bukan pengakuan de jure).
- **Latency total: 150,5 detik.**

## Status tiap model lane (diuji langsung hari ini, 3 Des)

| Lane | Model | Status | Bukti |
|---|---|---|---|
| TokenLab (Judge+Extractor) | DeepSeek-V4.1-Flash | **HIDUP** | 3 job penuh selesai; smoke test "apel" → "Buah" |
| Cloudflare (Skeptic) | GLM-4.7-Flash | **HIDUP** | Skeptic jalan di 3 job; smoke test → "apel" (max-tokens 1024, wajib ≥1024 karena reasoning) |
| Cohere (cadangan) | command-r7b-12-2024 | **HIDUP** | smoke test → "Makanan" |
| Upstage (cadangan) | solar-mini4 | **HIDUP** | smoke test → "Apel" |
| Z.ai | GLM-4.7-Flash | **TIDAK DIUJI** | darurat saja; terakhir mati 27 Nov (1305) |
| Samp / FreeModel / GitHub Models / SambaNova | — | **MATI — tidak dipakai** | sesuai rencana |

Fallback chain di `models.ts`: Judge/Extractor `tokenlab → cohere → upstage`;
Skeptic `cloudflare → tokenlab → cohere`. Selama hari 1, lane primer tidak
pernah gagal sehingga fallback belum terpicu di job nyata.

## Status retrieval (TinyFish)

- **Search: STABIL.** 3 job × 3 varian query = 9 search, semua mengembalikan
  10 hasil. Segar (Kompas Cek Fakta 2–3 Des 2026).
- **Fetch: STABIL dengan catatan.** 11 dari 12 fetch berhasil (Kompas, AFP,
  Instagram, Facebook). 1 diblokir (`bot_blocked`) → fallback snippet bekerja.
- **Bug yang ditemukan & diperbaiki hari ini:** subcommand `search`/`fetch`
  helper memotong output di 8000 karakter sehingga JSON terpotong di tengah
  string → job pertama gagal (`Bad control character in string literal`).
  Perbaikan: `retrieval.ts` kini memakai `call-tool` (hasil MCP penuh tanpa
  potongan) dan mem-parse JSON bersarang di `content[0].text`. Job 1 diulang
  dan lolos penuh setelah perbaikan.

## Bug lain yang diperbaiki hari ini

1. **Deteksi bahasa:** klaim pendek Indonesia ("Jakarta adalah ibu kota
   Indonesia") terdeteksi "en" karena heuristik butuh ≥2 kata penanda.
   Perbaikan: satu kata penanda kuat (`adalah`, `merdeka`, `hoaks`, …) sudah
   cukup → klaim 3 terdeteksi "id" dengan benar.
2. **Restart server:** restart pertama gagal karena server lama (PID 9716)
   masih memegang port 3000 → server baru mati `EADDRINUSE` dan job
   `de64d113…` (klaim 17 Agustus, percobaan pertama) terbunuh di tengah jalan.
   Perbaikan: matikan berdasarkan port (`ss -ltnp`), lalu start ulang;
   job diulang sebagai `9368a2aa…` dan selesai BENAR. Job terbunuh ditandai
   `failed` di job store (rekaman mentahnya di `evidence/runs/` tetap
   menunjukkan status saat terbunuh).

## Git & repo publik

- **Git lokal: init + commit `592a759`** ("SAKSI day 1: orchestrator + 4 agents
  end-to-end"), 22 file. Semua kode ditulis 3 Des 2026.
- **BLOCKER — repo GitHub publik BELUM dibuat:** `gh auth status` →
  "You are not logged into any GitHub hosts". Koordinator perlu login `gh`
  dari sisi yang bisa (atau beri instruksi) — builder tidak membuat akun dan
  tidak meminta kredensial. Setelah login: `gh repo create saksi-fact-checker
  --public --source=. --push` dari `~/workspace/zyrelyx/saksi/`.
- **Tidak ada rahasia di repo:** kredensial hanya di-resolve helper CLI dari
  Secure Vault; grep `hsurr` di seluruh repo = kosong.

## Yang belum / kerja Hari 2 (4 Des)

1. **Repo publik** — butuh `gh` login (blocker di atas).
2. **Deploy live** — Cloudflare Workers / Vercel free (rencana hari 2–3).
3. **Kualitas Extractor:** 1 dari 8 bukti job 1 tidak relevan (video Facebook
   soal ijazah Jokowi terseret karena judul/snippet cocok sebagian) — Judge
   tidak mengutipnya, tapi Extractor sebaiknya menolak kutipan yang tidak
   menyebut entitas kunci klaim.
4. **Latency:** ~2–2,5 menit/job, didominasi decode DeepSeek (Judge ~95 dtk).
   Untuk demo, pertimbangkan: kurangi `max-tokens` Judge, atau tampilkan
   progres per agent dengan jelas (sudah ada via SSE) supaya penantian terasa
   hidup. Jangan ganti Judge ke model lain tanpa uji.
5. **Uji 5–10 klaim** (ID + EN, benar + hoaks) + README submission + video demo
   (rencana hari 4).
6. **Tidak ada submit apa pun hari ini** — sesuai aturan (submit butuh yes user
   + maximality statement + jeda 5 menit).
