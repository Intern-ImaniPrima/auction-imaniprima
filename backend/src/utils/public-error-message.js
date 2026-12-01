// Translate the HTTP presentation only; service exceptions, codes and audit records stay stable.
const MESSAGES = new Map([
  [
    'maxPrice must be greater than or equal to minPrice',
    'Harga maksimum tidak boleh lebih kecil dari harga minimum.'
  ],
  ['Access token is required', 'Silakan masuk untuk melanjutkan.'],
  ['Authentication is required', 'Silakan masuk untuk melanjutkan.'],
  ['Invalid or expired access token', 'Sesi Anda berakhir. Silakan masuk kembali.'],
  ['Insufficient role permission', 'Akun Anda tidak memiliki akses untuk tindakan ini.'],
  ['Request origin is not allowed', 'Akses dari situs ini tidak diizinkan.'],
  ['Idempotency-Key header is required', 'Permintaan belum lengkap. Muat ulang halaman lalu coba lagi.'],
  ['Invalid Idempotency-Key header', 'Permintaan tidak valid. Muat ulang halaman lalu coba lagi.'],
  ['Audit log not found', 'Catatan aktivitas tidak ditemukan.'],
  ['Asset not found', 'Produk tidak ditemukan atau sudah tidak tersedia.'],
  ['Availability not found', 'Jadwal tidak ditemukan atau sudah tidak tersedia.'],
  ['Category attribute not found', 'Atribut kategori tidak ditemukan.'],
  [
    'Category attribute does not belong to the selected service request category',
    'Atribut tidak sesuai dengan kategori permintaan.'
  ],
  [
    'Duplicate requested attribute filters are not allowed',
    'Gunakan setiap filter spesifikasi satu kali saja.'
  ],
  ['Booking end time must be after its start time', 'Waktu selesai sewa harus setelah waktu mulai.'],
  ['End time must be after start time', 'Waktu selesai harus setelah waktu mulai.'],
  ['Reserved or booked availability cannot be modified', 'Jadwal yang sudah dipesan tidak bisa diubah.'],
  ['Archived asset cannot receive new availability', 'Aktifkan kembali produk sebelum menambah jadwal.'],
  [
    'Listing changed while its calendar was being updated. Please retry',
    'Produk baru saja berubah. Muat ulang lalu coba lagi.'
  ],
  ['Asset availability access is not allowed', 'Anda tidak memiliki akses ke jadwal ini.'],
  ['Operating hours are invalid; contact the seller', 'Jam operasional belum sesuai. Hubungi Seller.'],
  ['Invalid operating hours', 'Periksa kembali jam operasional.'],
  ['Verification document file is required', 'Pilih dokumen verifikasi terlebih dahulu.'],
  ['Verification document must be a PDF, JPG, or PNG file', 'Gunakan dokumen PDF, JPG, atau PNG.'],
  ['Verification document exceeds the maximum file size', 'Ukuran dokumen melebihi batas yang ditentukan.'],
  [
    'Verification document content does not match the uploaded file type',
    'Isi dokumen tidak sesuai dengan jenis file. Pilih file lain.'
  ],
  ['Listing image file is required', 'Pilih foto produk terlebih dahulu.'],
  ['Listing image must be a JPG, PNG, or WebP file', 'Gunakan foto JPG, PNG, atau WebP.'],
  ['Listing image exceeds the maximum file size', 'Ukuran foto melebihi batas yang ditentukan.'],
  [
    'Listing image content does not match the uploaded file type',
    'Isi foto tidak sesuai dengan jenis file. Pilih file lain.'
  ],
  ['Fulfillment evidence file is required', 'Pilih file bukti pelaksanaan terlebih dahulu.'],
  ['Fulfillment evidence must be a PDF, JPG, PNG, or WebP file', 'Gunakan bukti PDF, JPG, PNG, atau WebP.'],
  ['Fulfillment evidence exceeds the maximum file size', 'Ukuran bukti melebihi batas yang ditentukan.'],
  [
    'Fulfillment evidence content does not match the uploaded file type',
    'Isi bukti tidak sesuai dengan jenis file. Pilih file lain.'
  ],
  [
    'Numeric validation min cannot be greater than max',
    'Nilai minimum tidak boleh lebih besar dari maksimum.'
  ],
  ['Numeric attribute value must be a valid number', 'Isi spesifikasi ini dengan angka yang valid.'],
  ['Single-select attributes require at least two options', 'Tambahkan minimal dua pilihan.'],
  [
    'Single-select options must be non-empty strings up to 120 characters',
    'Isi setiap pilihan dengan 1 sampai 120 karakter.'
  ],
  ['Single-select options must be unique', 'Setiap pilihan harus berbeda.'],
  ['Option labels must be an object', 'Periksa kembali nama tampilan pilihan.'],
  [
    'Option labels must reference configured values and contain 1 to 140 characters',
    'Nama tampilan harus sesuai pilihan dan berisi 1 sampai 140 karakter.'
  ],
  [
    'Option labels apply only to single-select attributes',
    'Nama tampilan hanya berlaku untuk atribut pilihan tunggal.'
  ],
  [
    'Address source must be PRIMARY_AREA or MANUAL on a location attribute',
    'Pilih sumber lokasi: alamat utama atau isian manual.'
  ],
  ['Unexpected field', 'File atau kolom yang dikirim tidak sesuai. Muat ulang lalu coba lagi.'],
  ...require('./public-error-messages.id')
]);

// Message-specific patterns, checked after the exact table.
const PATTERNS = [
  [
    /^Attribute "(.+)" must be at (least|most) (.+)$/,
    (m) => `${m[1]} ${m[2] === 'least' ? 'minimal' : 'maksimal'} ${m[3]}.`
  ],
  [
    /^Numeric validation (min|max) must be a finite number$/,
    () => 'Batas nilai harus berupa angka yang valid.'
  ],
  [/^Route .+ not found$/, () => 'Halaman atau data yang Anda cari tidak ditemukan.'],
  [/^Attribute "(.+)" is required$/, (m) => `${m[1]} wajib diisi.`],
  [/^Required attribute "(.+)" is missing$/, (m) => `${m[1]} wajib diisi.`],
  [
    /^Attribute value for "(.+)" is not one of the allowed options$/,
    (m) => `Pilihan untuk ${m[1]} tidak tersedia.`
  ],
  [/^Attribute "(.+)" is not filterable$/, (m) => `${m[1]} tidak dapat dipakai sebagai filter.`],
  [
    /^Filter value for "(.+)" is not one of the allowed options$/,
    (m) => `Pilihan filter ${m[1]} tidak tersedia.`
  ],
  [/^Filter value is required for "(.+)"$/, (m) => `Isi nilai filter ${m[1]}.`],
  [/^Numeric filter value is required for "(.+)"$/, (m) => `Isi filter ${m[1]} dengan angka.`],
  [/^A listing can contain at most (\d+) images$/, (m) => `Satu produk berisi maksimal ${m[1]} foto.`],
  [
    /^An order can contain at most (\d+) fulfillment evidence files$/,
    (m) => `Satu pesanan berisi maksimal ${m[1]} file bukti pelaksanaan.`
  ],
  [
    /^Auction currency must match .+ currency$/,
    () => 'Mata uang lelang harus sama dengan mata uang kebutuhan.'
  ],
  [/^Currency must match marketplace default currency (\w+)$/, (m) => `Gunakan mata uang ${m[1]}.`],
  [/^Forward bid must be at least (.+)$/, (m) => `Penawaran minimal ${m[1]}.`],
  [
    /^Listing image dimensions must be at least (\d+) x (\d+) pixels$/,
    (m) => `Ukuran foto minimal ${m[1]} × ${m[2]} piksel.`
  ],
  [
    /^Storage cleanup for .+ is already running$/,
    () => 'Pembersihan penyimpanan sedang berjalan. Coba lagi setelah selesai.'
  ],
  [/^.+ must be a finite number$/, () => 'Isi dengan angka yang valid.'],
  [
    /^.+ cannot be completed before the scheduled end time$/,
    () => 'Pesanan belum dapat diselesaikan sebelum jadwal berakhir.'
  ],
  [/^.+ not found$/, () => 'Data tidak ditemukan atau sudah tidak tersedia.']
];

// Safety net for English text added later without a translation: keep the status meaning,
// never show a developer sentence to a user.
const STATUS_FALLBACK = {
  400: 'Data yang dikirim belum sesuai. Periksa kembali isian Anda.',
  401: 'Sesi Anda berakhir. Silakan masuk kembali.',
  403: 'Akun Anda tidak memiliki akses untuk tindakan ini.',
  404: 'Data tidak ditemukan atau sudah tidak tersedia.',
  409: 'Data sudah berubah. Muat ulang halaman lalu coba lagi.',
  410: 'Fitur ini sudah tidak tersedia.',
  422: 'Data yang dikirim belum sesuai. Periksa kembali isian Anda.',
  429: 'Terlalu banyak permintaan. Tunggu sebentar lalu coba lagi.',
  503: 'Layanan sedang tidak tersedia. Coba lagi sebentar.'
};
const ENGLISH =
  /\b(the|must|is|are|not|cannot|before|after|required|invalid|only|already|allowed|found|please|try|again|has|have|can|be|while|this|of|to)\b/i;
const INDONESIAN =
  /\b(tidak|harus|belum|sudah|silakan|dan|untuk|dengan|atau|akun|pesanan|jadwal|produk|wajib|yang|di|ke|dari)\b/i;

function looksEnglish(message) {
  return /^[A-Za-z]/.test(message) && ENGLISH.test(message) && !INDONESIAN.test(message);
}

function publicErrorMessage(message, statusCode) {
  if (MESSAGES.has(message)) return MESSAGES.get(message);
  if (typeof message !== 'string') return 'Permintaan belum bisa diproses. Coba lagi.';
  for (const [pattern, render] of PATTERNS) {
    const match = pattern.exec(message);
    if (match) return render(match);
  }
  if (looksEnglish(message))
    return STATUS_FALLBACK[statusCode] || 'Permintaan belum bisa diproses. Coba lagi.';
  return message;
}

module.exports = publicErrorMessage;
