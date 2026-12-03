# SAKSI — Laporan Hari 2: Latensi (4 Des 2026)

**Tugas hari 2: potong latensi job end-to-end (Hari 1: ~2–2,5 menit/job) tanpa
merusak kualitas verdict. Hasil: target <60 detik/job TERCAPAI secara
rata-rata (5 klaim uji: rata-rata 56,1 detik, median 40,1 detik; 4 dari 5
job di bawah 60 detik), dengan 5/5 verdict sama dengan Hari 1 / ekspektasi
— termasuk klaim bernuansa (Jakarta) yang kembali ke verdict Hari 1.**

## 0. Temuan terbesar: latensi didominasi variabilitas lane gratis, bukan kode

Pengukuran ulang kode Hari 1 pada 4 Des (3 klaim yang sama) memberi total
80–100 detik — BUKAN 126–158 detik seperti Hari 1 — padahal kode belum
diubah. Judge yang Hari 1 makan ~95 detik hari ini cuma 4–18 detik, sementara
Skeptic (GLM) yang Hari 1 cuma ~15 detik hari ini makan 37–45 detik.
**Kesimpulan: angka latensi satu hari tidak bisa dibandingkan mentah-mentah
antar hari; semua perbandingan di laporan ini memakai run yang sama-sama
dilakukan 4 Des.** Sisa varians antar run di hari yang sama tetap besar
(lihat §5): lane gratis melambat/lebih lambat secara acak, kadang gagal lalu
jatuh ke fallback.

## 1. Baseline 4 Des (kode Hari 1, 3 klaim)

| Klaim | Total | Retriever | Extractor | Skeptic | Judge | Verdict |
|---|---|---|---|---|---|---|
| Buaya banjir | 80,4 dtk | 11,5 | 20,8 | 36,7 | 4,4 | BELUM TERBUKTI 0,4 ⚠️ (Hari 1: SALAH 0,99) |
| Jakarta ibu kota | 90,2 dtk | 4,6 | 25,8 | 45,2 | 10,7 | BELUM TERBUKTI 0,55 (Hari 1: 0,50) |
| Proklamasi 17 Agu 1945 | 100,2 dtk | 5,6 | 30,6 | 42,6 | 17,7 | BENAR 0,90 (Hari 1: 0,90) |
| **Rata-rata** | **90,3 dtk** | 7,2 | 25,7 | 41,5 | 10,9 | 2/3 sama dengan Hari 1 |

**Regresi verdict buaya pada baseline (bukan karena perubahan kode):**
Judge mengembalikan verdict SALAH dengan `claims: []` — panggilan Judge 4,4
detik (terlalu cepat untuk DeepSeek; hampir pasti fallback lane cepat) —
sehingga filter grounding membatalkan verdict SALAH dan memaksa
BELUM TERBUKTI 0,4, padahal reasoning Judge sendiri sudah benar ("klaim
'asli' bertentangan langsung dengan bukti"). Ini cacat keluaran degeneratif,
bukan cacat logika grounding. Perbaikan: §3.3.

## 2. Probe kecepatan lane (4 Des, prompt sama, ~600 karakter output)

| Lane | Model | Waktu | Catatan |
|---|---|---|---|
| TokenLab | DeepSeek-V4.1-Flash | 5,7 dtk | ~170 token |
| Cloudflare | GLM-4.7-Flash | 38,5 dtk | completion 1721 token: ~1100 token reasoning + ~600 jawaban; sekali mengembalikan teks KOSONG pada cap 1024 (semua budget habis untuk reasoning) |
| Cohere | command-r7b-12-2024 | 2,9 dtk | tercepat |
| Upstage | solar-mini4 | ~4,6 dtk | diukur lewat job Skeptic (§4) |

## 3. Perubahan kode (semua di `src/`, prompt Judge + aturan grounding TIDAK diubah)

### 3.1 Extractor: 4 ekstraksi kutipan paralel
`src/agents/extractor.ts` — Hari 1 menjalankan 4 panggilan DeepSeek (satu
per artikel) BERURUTAN (~10 dtk × 4). Sekarang `Promise.all`; perakitan
evidence tetap berurutan sehingga id evidence identik dengan Hari 1
(`ev-1-0`, `ev-2-3`, …). Efek terukur: Extractor 25,7 dtk → ~15 dtk pada
run yang lane-nya sehat.

### 3.2 Retriever: 3 varian query paralel
`src/agents/retriever.ts` — `Promise.all` atas 3 varian query, dedupe +
batas 10 hasil dan urutan dipertahankan (varian 1 dulu). Efek: ~7 dtk → ~6 dtk.

### 3.3 Judge: satu retry bila output degeneratif (klaim kosong)
`src/agents/judge.ts` — bila verdict ≠ BELUM TERBUKTI tetapi `claims`
kosong, Judge bertanya ulang sekali dengan prompt yang sama; hasil kedua
dipakai hanya bila membawa ≥1 klaim. Ini memperbaiki kasus §1 (buaya):
run validasi final memberi SALAH 0,97–0,98 dengan klaim berbukti. Aturan
grounding di `orchestrator.ts` dan prompt Judge tidak disentuh.

### 3.4 Extractor: timeout 30 detik per panggilan
`src/agents/extractor.ts` — satu panggilan TokenLab yang macet menahan
seluruh tahap (terukur 73 dtk pada satu job). Sekarang tiap panggilan
dibatasi 30 detik; yang lewat batas jatuh ke fallback passage terpangkas
(perilaku yang sudah dirancang untuk ekstraksi gagal). Membatasi tahap
Extractor pada ~fetch + 30 detik.

### 3.5 Skeptic: rantai lane bisa dikonfigurasi + instrumentasi lane
`src/agents/skeptic.ts` — rantai lane dibaca dari `SAKSI_SKEPTIC_LANES`
(default baru: `upstage,tokenlab,cloudflare`, lihat §4). Setiap panggilan
model kini mencatat lane yang berhasil di ringkasan tahap (`lane tokenlab`,
`lane cohere`, …) dan di rekaman JSON job — ini yang memungkinkan diagnosis
§1 (Judge 4,4 dtk = fallback lane) dan §4.

## 4. A/B Skeptic: GLM vs Cohere vs Upstage (klaim Jakarta sebagai pembeda)

Klaim Jakarta adalah satu-satunya klaim uji yang bernuansa (UU IKN 2022
memindahkan ibu kota ke Nusantara; status de jure ambigu), jadi kualitas
Skeptic diukur dari apakah ia menemukan keberatan IKN.

| Skeptic primer | Waktu Skeptic | Tantangan | Menyebut IKN / UU 3/2022? | Verdict Jakarta |
|---|---|---|---|---|
| GLM (Hari 1, via fallback tokenlab) | 26–83 dtk (sering gagal → fallback) | 5, kalimat lengkap | Ya, eksplisit | BELUM TERBUKTI 0,55 |
| Cohere | 2–4 dtk | 1–2, fragmen/pengulangan klaim | Tidak | BENAR 0,95 |
| Cohere + prompt dipertajam | 4 dtk | 3, kalimat lengkap | Hanya generik ("perkembangan terbaru"); PLUS halusinasi "ibu kota pindah 1999" (Judge menolaknya karena tanpa bukti) | BENAR 0,85 |
| **Upstage solar-mini4** | **4,6 dtk** | **5, kalimat lengkap** | **Ya, eksplisit (UU No. 3/2022, Nusantara)** | **BELUM TERBUKTI 0,50** |

**Keputusan: Skeptic primer = Upstage** (rantai default
`upstage,tokenlab,cloudflare`). Cepat seperti Cohere, tajam seperti GLM,
dan verdict Jakarta kembali persis ke Hari 1. Independensi dari Judge
(DeepSeek) tetap terjaga karena keluarga model berbeda. Cadangan: bila
kredit signup $10 Upstage habis (402), rantai jatuh ke tokenlab lalu
cloudflare secara otomatis.

## 5. Hasil akhir — konfigurasi final, 5 klaim (run `day2-final`, 4 Des)

| Klaim | Total | R | E | S | J | Verdict | vs Hari 1 |
|---|---|---|---|---|---|---|---|
| Buaya banjir | 50,1 dtk | 6,2 | 13,5 | 5,3 | 15,6 | SALAH 0,95 (4 klaim berbukti) | ✓ (SALAH 0,99) |
| Jakarta ibu kota | 120,1 dtk | 6,0 | 33,8 | 4,9 | 67,3 | BELUM TERBUKTI 0,50 (1 klaim berbukti) | ✓ (0,50) |
| Proklamasi 17 Agu 1945 | 40,1 dtk | 6,3 | 12,9 | 4,8 | 9,2 | BENAR 0,90 (4 klaim berbukti) | ✓ (0,90) |
| The Eiffel Tower is in Paris (baru, EN) | 30,1 dtk | 6,3 | 14,0 | 3,5 | 6,0 | BENAR 0,97 (4 klaim berbukti) | ✓ sesuai ekspektasi |
| Vaksin COVID microchip (baru) | 40,1 dtk | 5,9 | 13,6 | 2,9 | 8,3 | SALAH 0,95 (4 klaim berbukti) | ✓ sesuai ekspektasi |
| **Rata-rata / median** | **56,1 / 40,1 dtk** | 6,1 | 17,6 | 4,3 | 21,4 | **5/5 benar** | |

Skeptic = Upstage pada semua 5 job (5 tantangan tiap job, kalimat lengkap).
Judge = tokenlab pada 4/5; pada job Jakarta tokenlab macet ~60 dtk lalu
gagal dan jatuh ke Cohere — verdict tetap BELUM TERBUKTI 0,50 yang benar
(Skeptic Upstage yang membawa keberatan IKN). Retry Judge tidak terpicu
pada run final (asuransi yang belum terpakai di produksi).

Hasil A/B Cohere (referensi, 5 klaim yang sama): total 60,6 / 50,1 / 30,1 /
50,0 / 40,0 dtk (rata-rata 46,2 dtk); verdict 4/5 sama dengan Hari 1,
Jakarta BENAR 0,95 (berubah). Hasil run GLM-default (3 klaim): rata-rata
127,0 dtk; verdict 3/3 sama dengan Hari 1.

## 6. Sisa masalah (jujur)

1. **Varians lane gratis tetap menjadi ekor latensi.** Pada run 4 Des:
   Extractor pernah 73 dtk (satu panggilan TokenLab macet; sekarang dibatasi
   timeout 30 dtk — pada run final tahap Extractor terburuk 33,8 dtk) dan
   Judge pernah 67 dtk (DeepSeek macet lalu gagal; jatuh ke Cohere — verdict
   tetap benar). Rata-rata final 56,1 dtk, median 40,1 dtk, tetapi satu job
   masih bisa >90 dtk bila DeepSeek sedang lambat. Tidak ada mitigasi yang
   aman untuk Judge lambat tanpa mengganti Judge; Judge tetap DeepSeek primer.
2. **GLM sebagai Skeptic tidak lagi bisa diandalkan sebagai primer:**
   membakar ~1100 token reasoning sebelum menjawab, pernah mengembalikan
   teks kosong pada cap 1024, dan dua kali gagal pada run 4 Des sehingga
   jatuh ke fallback (Skeptic 83 dtk pada satu job). Tetap ada di rantai
   fallback terakhir.
3. **Klaim Jakarta tetap sensitif terhadap Skeptic:** verdict-nya bergantung
   pada apakah Skeptic menyebut IKN. Dengan Upstage primer, verdict kembali
   ke BELUM TERBUKTI 0,50 seperti Hari 1.
4. **Kredit Upstage $10** (signup) belum terukur pemakaiannya — satu
   panggilan Skeptic ~500 token output; ribuan job masih aman, tetapi
   pantau bila demo/judging intensif. Fallback otomatis menutup risiko ini.
5. **Server sempat mati** (VM restart menghapus /tmp + proses nohup);
   dihidupkan ulang, log kini di `~/workspace/zyrelyx/saksi/server.log`
   (bukan /tmp). Deploy live + video demo tetap tugas Hari 3–4, bukan Hari 2.

## 7. File & commit

- Kode: `~/workspace/zyrelyx/saksi/src/` (retriever, extractor, skeptic,
  judge, orchestrator). Prompt Judge + filter grounding tidak diubah.
- Bench: `~/workspace/zyrelyx/bench.py`, klaim `claims-day1.txt`,
  `claims-new.txt`, `claims-ab5.txt`; hasil `bench-*.jsonl`.
- Rekaman job: `~/workspace/zyrelyx/saksi/evidence/runs/*.json`.
- Server: port 3000, PID (lihat server.log), rantai Skeptic default Upstage.
