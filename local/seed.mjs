const projects = [
  [
    "game",
    "langit",
    "Langit Nusantara",
    "games",
    "Dimas Arya",
    84,
    2,
    "Petualangan pixel art melintasi sawah dan pura di Bali. Pemain mencari kepingan peta sambil mengikuti perubahan cuaca.",
    "Codex membantuku menyusun gerak karakter, menguji tabrakan di tepi sawah, dan membuat transisi siang ke malam.",
    "Godot, Aseprite",
  ],
  [
    "film",
    "pulang",
    "Pulang",
    "video",
    "Nadia Putri",
    56,
    5,
    "Film pendek tentang perjalanan terakhir seorang pekerja di tengah gerimis Jakarta.",
    "Aku pakai Codex untuk menyusun potongan gambar dari penanda waktu dan menyelaraskan suara hujan dengan pergantian adegan.",
    "FFmpeg, DaVinci Resolve",
  ],
  [
    "site",
    "ruang",
    "Ruang Studio",
    "sites",
    "Arif Pratama",
    73,
    3,
    "Portofolio studio arsitektur yang memberi ruang untuk foto, denah, dan cerita di balik setiap bangunan.",
    "Codex membantu membuat galeri responsif, menyusun urutan fokus keyboard, dan memilih ukuran gambar yang pas untuk setiap layar.",
    "Astro, TypeScript",
  ],
  [
    "app",
    "saku",
    "Saku",
    "apps",
    "Citra Lestari",
    112,
    6,
    "Aplikasi untuk membagi anggaran bulanan ke dalam amplop digital.",
    "Codex membuat skenario uji untuk transaksi berulang dan pembulatan rupiah.",
    "Flutter",
  ],
  [
    "motion",
    "gema",
    "Gema",
    "video",
    "Raka Aditya",
    39,
    1,
    "Eksperimen tipografi bergerak yang mengikuti ketukan musik.",
    "Dengan Codex aku memetakan amplitudo audio ke lebar huruf dan ritme animasi.",
    "Canvas, Web Audio",
  ],
  [
    "art",
    "bakmi",
    "Bakmi Keliling",
    "other",
    "Maya Sari",
    56,
    4,
    "Ilustrasi isometrik gerobak bakmi di sudut kota.",
    "Codex membantu menulis skrip untuk menyusun objek kecil di atas kisi isometrik.",
    "Blender, Python",
  ],
];
export async function seed(db) {
  await db.exec(
    "CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, account TEXT, expires INTEGER)",
  );
  if (await db.prepare("SELECT id FROM projects WHERE id='demo-game'").first())
    return groupSamples(db);
  const statements = [];
  for (const [
    slug,
    art,
    name,
    category,
    maker,
    count,
    created,
    built,
    codex,
    tools,
  ] of projects) {
    const id = "demo-" + slug;
    statements.push(
      db
        .prepare(
          "INSERT INTO projects VALUES (?,?, '', '',?,?,?,?,?,?,?,'','',?,?)",
        )
        .bind(
          id,
          id,
          maker,
          name,
          category,
          "/art/" + art + ".webp",
          built,
          codex,
          tools,
          created,
          100 - statements.length,
        ),
    );
    statements.push(
      db
        .prepare(
          "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<?) INSERT INTO votes SELECT ?, printf('sample-%d',i) FROM n",
        )
        .bind(count, id),
    );
  }
  await db.batch(statements);
  await groupSamples(db);
}

// Upgrade only original demo rows. Each moved work needs its own replay key.
async function groupSamples(db) {
  await db.batch(
    projects
      .filter(([slug]) => slug === "site" || slug === "motion")
      .map(([slug, art, name, , maker]) =>
        db
          .prepare(
            "UPDATE projects SET owner='demo-game', requestKey=id, maker='Dimas Arya' WHERE id=? AND owner=id AND requestKey='' AND payload='' AND name=? AND maker=? AND cover=?",
          )
          .bind("demo-" + slug, name, maker, "/art/" + art + ".webp"),
      ),
  );
}
