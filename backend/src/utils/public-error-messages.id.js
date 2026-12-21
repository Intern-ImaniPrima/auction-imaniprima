// Indonesian presentation of service errors (exact English message -> user copy).
// Services keep their English messages and codes; only the HTTP response is translated.
module.exports = [
  // Rate limits
  [
    'Too many authentication requests. Please try again later.',
    'Terlalu banyak percobaan masuk. Tunggu sebentar lalu coba lagi.'
  ],
  [
    'Too many session recovery requests. Please try again later.',
    'Terlalu banyak permintaan sesi. Tunggu sebentar lalu coba lagi.'
  ],
  [
    'Too many write requests. Please try again later.',
    'Terlalu banyak permintaan dalam waktu singkat. Tunggu sebentar lalu coba lagi.'
  ],
  [
    'Too many authentication attempts. Try again later',
    'Terlalu banyak percobaan kode. Tunggu sebentar lalu coba lagi.'
  ],

  // Auth and session
  ['Access session is expired or revoked', 'Sesi Anda berakhir. Silakan masuk kembali.'],
  ['Authentication is being processed. Please retry', 'Proses masuk sedang berjalan. Coba lagi sebentar.'],
  ['Invalid access token', 'Sesi Anda berakhir. Silakan masuk kembali.'],
  ['User account is not active', 'Akun ini tidak aktif. Hubungi Admin bila perlu bantuan.'],
  ['Browser session is not available', 'Sesi Anda berakhir. Silakan masuk kembali.'],
  ['Browser session payload must be empty', 'Permintaan tidak valid. Muat ulang halaman lalu coba lagi.'],
  ['Browser session is expired or revoked', 'Sesi Anda berakhir. Silakan masuk kembali.'],
  ['Browser session origin or transport is not allowed', 'Akses dari situs ini tidak diizinkan.'],
  ['Email is already registered', 'Email ini sudah terdaftar. Masuk atau gunakan email lain.'],
  ['Invalid browser session', 'Sesi Anda berakhir. Silakan masuk kembali.'],
  ['Invalid email or password', 'Email atau password salah.'],
  [
    'Invalid or expired email verification token',
    'Tautan verifikasi tidak berlaku atau sudah kedaluwarsa. Minta tautan baru.'
  ],
  [
    'Invalid or expired password reset token',
    'Tautan atur ulang password tidak berlaku atau sudah kedaluwarsa. Minta tautan baru.'
  ],
  ['Invalid refresh token', 'Sesi Anda berakhir. Silakan masuk kembali.'],
  ['Refresh token is expired or revoked', 'Sesi Anda berakhir. Silakan masuk kembali.'],
  [
    'Activate multi-factor authentication before accessing this resource',
    'Aktifkan autentikasi dua langkah sebelum membuka halaman ini.'
  ],
  [
    'Sign in again with your second authentication factor',
    'Masuk kembali dengan kode autentikasi dua langkah.'
  ],
  [
    'Admin multi-factor authentication cannot be disabled',
    'Autentikasi dua langkah Admin tidak dapat dimatikan.'
  ],
  [
    'Authentication setup has expired. Start again',
    'Pengaturan autentikasi kedaluwarsa. Mulai lagi dari awal.'
  ],
  ['Invalid or already used authentication code', 'Kode autentikasi salah atau sudah dipakai.'],
  ['Multi-factor authentication is already enabled', 'Autentikasi dua langkah sudah aktif.'],
  ['Multi-factor authentication is not enabled', 'Autentikasi dua langkah belum aktif.'],
  ['User account is not available', 'Akun tidak tersedia.'],
  [
    'Choose a password that is not common or previously compromised',
    'Pilih password lain. Password ini terlalu umum atau pernah bocor.'
  ],
  [
    'Password security checking is unavailable. Please try again later',
    'Pemeriksaan keamanan password sedang tidak tersedia. Coba lagi sebentar.'
  ],

  // Products, media and categories
  ['Archived listing media cannot be changed', 'Foto produk yang diarsipkan tidak dapat diubah.'],
  [
    'Internal inventory does not support public listing photos',
    'Inventaris internal tidak memakai foto produk publik.'
  ],
  [
    'Listing media cannot be changed while approval is pending',
    'Foto tidak dapat diubah selama produk sedang ditinjau.'
  ],
  ['Listing media not found', 'Foto produk tidak ditemukan.'],
  [
    'Media order must include every listing image exactly once',
    'Urutan foto belum lengkap. Muat ulang lalu coba lagi.'
  ],
  ['Only the listing owner can manage listing media', 'Hanya pemilik produk yang dapat mengelola foto.'],
  ['Admin role is required to review listings', 'Anda tidak memiliki izin untuk melakukan tindakan ini.'],
  ['Archived asset cannot be updated', 'Produk yang diarsipkan tidak dapat diubah.'],
  ['Asset access is not allowed', 'Anda tidak memiliki akses ke produk ini.'],
  [
    'Category attribute does not belong to the selected category',
    'Spesifikasi tidak sesuai dengan kategori yang dipilih.'
  ],
  ['Category not found', 'Kategori tidak ditemukan.'],
  ['Duplicate category attribute value is not allowed', 'Setiap spesifikasi cukup diisi satu kali.'],
  ['Listing cannot be submitted from its current status', 'Produk tidak dapat dikirim dari status saat ini.'],
  ['Listing has already been reviewed', 'Produk ini sudah ditinjau.'],
  [
    'Listing status changed before it could be deactivated',
    'Status produk baru saja berubah. Muat ulang lalu coba lagi.'
  ],
  [
    'Listing status changed before it could be submitted',
    'Status produk baru saja berubah. Muat ulang lalu coba lagi.'
  ],
  ['Listing under review cannot be updated', 'Produk yang sedang ditinjau tidak dapat diubah.'],
  ['Only active categories can be used for assets', 'Pilih kategori yang aktif.'],
  ['Only active listings can be deactivated', 'Hanya produk aktif yang dapat dinonaktifkan.'],
  [
    'Only pending approval listings can be reviewed',
    'Hanya produk yang menunggu tinjauan yang dapat ditinjau.'
  ],
  [
    'Only the listing owner can submit it for approval',
    'Hanya pemilik produk yang dapat mengirimnya untuk ditinjau.'
  ],
  ['categoryId is required when attributeValues are provided', 'Pilih kategori sebelum mengisi spesifikasi.'],
  [
    'Duplicate category attribute filters are not allowed',
    'Gunakan setiap filter spesifikasi satu kali saja.'
  ],
  [
    'categoryId is required when filtering by category attributes',
    'Pilih kategori sebelum memakai filter spesifikasi.'
  ],
  [
    'serviceRequestCategoryId is required when filtering by requested attributes',
    'Pilih kategori sebelum memakai filter spesifikasi.'
  ],
  ['Active attribute type not found', 'Jenis atribut tidak ditemukan atau tidak aktif.'],
  [
    'Archived category cannot receive new attributes',
    'Kategori yang diarsipkan tidak dapat menerima atribut baru.'
  ],
  [
    'Attributes under an archived category cannot be activated',
    'Atribut di kategori yang diarsipkan tidak dapat diaktifkan.'
  ],
  ['Category access is not allowed', 'Anda tidak memiliki akses ke kategori ini.'],
  [
    'Category attribute is already in use and must be deactivated instead',
    'Atribut ini sudah dipakai. Nonaktifkan atribut, jangan dihapus.'
  ],
  ['Category attribute label already exists', 'Nama atribut ini sudah ada di kategori.'],
  ['Category slug already exists', 'Slug kategori sudah dipakai. Gunakan slug lain.'],
  ['Animated listing images are not supported', 'Foto bergerak (animasi) tidak didukung.'],
  [
    'Listing image could not be decoded or exceeds processing limits',
    'Foto tidak dapat dibaca atau terlalu besar untuk diproses.'
  ],
  ['Listing image dimensions could not be read', 'Ukuran foto tidak dapat dibaca. Pilih foto lain.'],
  ['Listing image file is empty', 'File foto kosong. Pilih foto lain.'],
  ['Stored file is not public listing media', 'File ini bukan foto produk publik.'],

  // Reverse auctions, bids and service requests
  ['An active auction already exists for this availability', 'Jadwal ini sudah punya lelang aktif.'],
  ['An active auction already exists for this service request', 'Kebutuhan ini sudah punya lelang aktif.'],
  ['Asset must be active before creating an auction', 'Produk harus aktif sebelum dibuat lelang.'],
  ['Asset must be active before publishing an auction', 'Produk harus aktif sebelum lelang diterbitkan.'],
  ['Auction access is not allowed', 'Anda tidak memiliki akses ke lelang ini.'],
  [
    'Auction cannot be cancelled from its current status',
    'Lelang tidak dapat dibatalkan dari status saat ini.'
  ],
  [
    'Auction cannot be closed before end time',
    'Lelang belum dapat ditutup sebelum periode penawaran berakhir.'
  ],
  ['Auction cannot be closed from its current status', 'Lelang tidak dapat ditutup dari status saat ini.'],
  ['Auction changed while publishing. Please retry', 'Lelang baru saja berubah. Muat ulang lalu coba lagi.'],
  ['Auction management is not allowed', 'Anda tidak memiliki akses untuk mengelola lelang ini.'],
  ['Auction order schedule is unavailable', 'Jadwal pesanan lelang tidak lagi tersedia.'],
  ['Auction window has already ended', 'Periode penawaran sudah berakhir.'],
  [
    'Auction winner cannot be selected from its current status',
    'Pemenang tidak dapat dipilih dari status lelang saat ini.'
  ],
  ['Auction winner has already been selected', 'Pemenang lelang sudah dipilih.'],
  [
    'Availability must be available before creating an auction',
    'Jadwal harus tersedia sebelum dibuat lelang.'
  ],
  [
    'Availability must be available before publishing an auction',
    'Jadwal harus tersedia sebelum lelang diterbitkan.'
  ],
  ['Bid not found for this auction', 'Penawaran tidak ditemukan pada lelang ini.'],
  [
    'Explicit winner selection is only available for reverse auction',
    'Pemilihan pemenang hanya tersedia pada lelang balik.'
  ],
  ['Only an active bid can be selected as winner', 'Hanya penawaran aktif yang dapat dipilih.'],
  ['Only draft auctions can be published', 'Hanya lelang berstatus draf yang dapat diterbitkan.'],
  ['Only draft auctions can be updated', 'Hanya lelang berstatus draf yang dapat diubah.'],
  [
    'Reverse auction must end on or before the service request starts',
    'Periode penawaran harus selesai sebelum layanan dimulai.'
  ],
  ['Reverse auction winner must be selected explicitly', 'Pemenang lelang balik dipilih oleh Buyer.'],
  [
    'Service request is no longer available for winner selection',
    'Kebutuhan ini tidak lagi dapat memilih pemenang.'
  ],
  ['Service request management is not allowed', 'Anda tidak memiliki akses untuk mengelola kebutuhan ini.'],
  [
    'Service request must be on auction before closing the auction',
    'Kebutuhan harus sedang dilelang sebelum lelang ditutup.'
  ],
  [
    'Service request must be open before creating a reverse auction',
    'Buka kebutuhan ke Seller sebelum membuat lelang.'
  ],
  [
    'Service request must be open before publishing a reverse auction',
    'Buka kebutuhan ke Seller sebelum menerbitkan lelang.'
  ],
  ['Service request not found', 'Kebutuhan tidak ditemukan.'],
  ['Auction not found', 'Lelang tidak ditemukan.'],
  ['Auction creator cannot bid on their own auction', 'Anda tidak dapat menawar pada lelang milik sendiri.'],
  ['Auction has not started yet', 'Periode penawaran belum dimulai.'],
  ['Auction must be open before accepting bids', 'Lelang belum menerima penawaran.'],
  ['Bid access is not allowed', 'Anda tidak memiliki akses ke penawaran ini.'],
  [
    'Bid asset category must match service request category',
    'Produk yang ditawarkan harus berada di kategori kebutuhan.'
  ],
  ['Bid asset is only allowed for reverse auction', 'Produk penawaran hanya dipakai pada lelang balik.'],
  ['Bid asset must be active or internal inventory', 'Produk yang ditawarkan harus aktif.'],
  ['Bid asset must belong to the bidding vendor', 'Produk yang ditawarkan harus milik Anda.'],
  ['Bid currency must match auction currency', 'Mata uang penawaran harus sama dengan mata uang lelang.'],
  ['Bid not found', 'Penawaran tidak ditemukan.'],
  ['Bid withdrawal is not allowed', 'Penawaran ini tidak dapat ditarik.'],
  ['Only active bids can be withdrawn', 'Hanya penawaran aktif yang dapat ditarik.'],
  [
    'Alternative schedule is only allowed for reverse auction',
    'Jadwal alternatif hanya tersedia pada lelang balik.'
  ],
  ['Proposed end must be after start', 'Waktu selesai yang ditawarkan harus setelah waktu mulai.'],
  [
    'Proposed service must start at or after the bidding deadline and in the future',
    'Jadwal yang ditawarkan harus dimulai setelah periode penawaran berakhir.'
  ],
  [
    'Active reverse auction is no longer available for cancellation',
    'Lelang aktif ini tidak lagi dapat dibatalkan.'
  ],
  ['Only draft service requests can be opened', 'Hanya kebutuhan berstatus draf yang dapat dibuka.'],
  ['Service request access is not allowed', 'Anda tidak memiliki akses ke kebutuhan ini.'],
  [
    'Service request cannot be cancelled from its current status',
    'Kebutuhan tidak dapat dibatalkan dari status saat ini.'
  ],
  [
    'Service request cannot be updated from its current status',
    'Kebutuhan tidak dapat diubah dari status saat ini.'
  ],
  [
    'Service request schedule must start in the future before opening',
    'Jadwal layanan harus di masa depan sebelum kebutuhan dibuka.'
  ],
  [
    'categoryId is required when requestedAttributeValues are provided',
    'Pilih kategori sebelum mengisi spesifikasi.'
  ],

  // Orders, rentals, evidence
  ['Fulfillment evidence access is not allowed', 'Anda tidak memiliki akses ke bukti pelaksanaan ini.'],
  [
    'Fulfillment evidence can only be changed on confirmed orders',
    'Bukti pelaksanaan hanya dapat diubah pada pesanan yang sudah dikonfirmasi.'
  ],
  ['Fulfillment evidence not found', 'Bukti pelaksanaan tidak ditemukan.'],
  [
    'Only the evidence uploader or admin can remove fulfillment evidence',
    'Anda tidak memiliki izin untuk menghapus bukti ini.'
  ],
  [
    'Only the selected seller or admin can upload fulfillment evidence',
    'Anda tidak memiliki izin untuk mengunggah bukti pada pesanan ini.'
  ],
  ['Fulfillment evidence file is empty', 'File bukti kosong. Pilih file lain.'],
  ['Cancellation reason is required for admin actions', 'Tulis alasan pembatalan.'],
  [
    'Completion note must be between 10 and 1000 characters',
    'Catatan penyelesaian berisi 10 sampai 1000 karakter.'
  ],
  [
    'Only confirmed orders can be completed',
    'Hanya pesanan yang sudah dikonfirmasi yang dapat diselesaikan.'
  ],
  [
    'Only paid and confirmed reverse orders can be acknowledged',
    'Kesiapan hanya dapat dikonfirmasi untuk pesanan yang sudah dibayar.'
  ],
  [
    'Only the assigned seller can confirm readiness',
    'Hanya Seller terpilih yang dapat mengonfirmasi kesiapan.'
  ],
  [
    'Only the seller or admin can complete an order',
    'Anda tidak memiliki izin untuk menyelesaikan pesanan ini.'
  ],
  ['Order access is not allowed', 'Anda tidak memiliki akses ke pesanan ini.'],
  ['Order availability could not be released', 'Jadwal pesanan belum dapat dilepas. Coba lagi.'],
  ['Order is no longer available', 'Pesanan ini tidak lagi tersedia.'],
  ['Order not found', 'Pesanan tidak ditemukan.'],
  ['Order status has changed; reload the order', 'Status pesanan baru saja berubah. Muat ulang halaman.'],
  ['Readiness note must not exceed 500 characters', 'Catatan kesiapan maksimal 500 karakter.'],
  [
    'Asset category must use hour, day, night, or week pricing',
    'Kategori produk harus memakai tarif per jam, hari, malam, atau minggu.'
  ],
  ['Availability price must be greater than zero before rental', 'Tarif jadwal harus lebih dari nol.'],
  ['Booking dates must be valid', 'Periksa kembali tanggal sewa.'],
  ['Buyer cannot rent their own asset', 'Anda tidak dapat menyewa produk milik sendiri.'],
  ['Only confirmed rentals can be completed', 'Hanya sewa yang sudah dikonfirmasi yang dapat diselesaikan.'],
  [
    'Only paid and confirmed rentals can be acknowledged',
    'Kesiapan hanya dapat dikonfirmasi untuk sewa yang sudah dibayar.'
  ],
  ['Rental access is not allowed', 'Anda tidak memiliki akses ke pesanan sewa ini.'],
  ['Rental availability could not be released', 'Jadwal sewa belum dapat dilepas. Coba lagi.'],
  ['Rental is no longer available', 'Pesanan sewa ini tidak lagi tersedia.'],
  ['Rental management is not allowed', 'Anda tidak memiliki akses untuk mengelola pesanan sewa ini.'],
  ['Rental not found', 'Pesanan sewa tidak ditemukan.'],
  ['Rental status has changed; reload the order', 'Status pesanan baru saja berubah. Muat ulang halaman.'],

  // Payments and wallet
  [
    'Mark-as-paid is disabled while payment simulation mode is WALLET',
    'Tandai dibayar tidak aktif karena pembayaran memakai wallet.'
  ],
  ['Only admin can mark a payment as paid', 'Anda tidak memiliki izin untuk melakukan tindakan ini.'],
  ['Only pending payment target can be paid', 'Tagihan ini tidak lagi menunggu pembayaran.'],
  ['Only the buyer can pay this target', 'Hanya Buyer pemesan yang dapat membayar tagihan ini.'],
  ['Payment access is not allowed', 'Anda tidak memiliki akses ke pembayaran ini.'],
  ['Payment already exists for this target', 'Tagihan ini sudah dibayar.'],
  ['Payment deadline has expired', 'Batas waktu pembayaran sudah lewat.'],
  ['Payment not found', 'Pembayaran tidak ditemukan.'],
  ['Payment receipt access is not allowed', 'Anda tidak memiliki akses ke bukti transaksi ini.'],
  ['Payment receipt is not available', 'Bukti transaksi belum tersedia.'],
  ['Payment receipt not found', 'Bukti transaksi tidak ditemukan.'],
  ['Payment target buyer account is unavailable', 'Akun Buyer untuk tagihan ini tidak tersedia.'],
  ['Payment target is no longer pending', 'Tagihan ini tidak lagi menunggu pembayaran.'],
  ['Payment target is unavailable', 'Tagihan ini tidak tersedia.'],
  ['Payment target seller account is unavailable', 'Akun Seller untuk tagihan ini tidak tersedia.'],
  ['Rental order not found', 'Pesanan sewa tidak ditemukan.'],
  ['Top up wallet before making payment', 'Isi saldo wallet sebelum membayar.'],
  ['Wallet currency must match payment currency', 'Mata uang wallet harus sama dengan mata uang tagihan.'],
  ['Wallet is unavailable', 'Wallet tidak tersedia.'],
  [
    'Wallet payment is disabled while payment simulation mode is MARK_AS_PAID',
    'Pembayaran wallet tidak aktif. Admin akan menandai pembayaran.'
  ],
  [
    'Wallet currency must match transaction currency',
    'Mata uang wallet harus sama dengan mata uang transaksi.'
  ],
  [
    'Idempotency key was already used with a different request',
    'Permintaan ganda terdeteksi. Muat ulang halaman lalu coba lagi.'
  ],
  [
    'The original idempotent request is still processing',
    'Permintaan sebelumnya masih diproses. Tunggu sebentar.'
  ],

  // Accounts, verification, notifications, configuration
  ['Buyer role is required', 'Tindakan ini hanya untuk akun Buyer.'],
  ['Seller role is required', 'Tindakan ini hanya untuk akun Seller.'],
  [
    'Default currency cannot be changed after currency-bound marketplace data exists',
    'Mata uang default tidak dapat diubah setelah ada data bernilai uang.'
  ],
  ['Notification access is not allowed', 'Anda tidak memiliki akses ke notifikasi ini.'],
  ['Notification not found', 'Notifikasi tidak ditemukan.'],
  ['Notification outbox event is no longer available', 'Notifikasi ini tidak lagi tersedia.'],
  ['Notification outbox event is no longer failed', 'Notifikasi ini sudah tidak berstatus gagal.'],
  ['Notification outbox event not found', 'Notifikasi tidak ditemukan.'],
  [
    'Only failed notification outbox events can be retried',
    'Hanya notifikasi yang gagal yang dapat dikirim ulang.'
  ],
  ['Admin cannot deactivate their own account', 'Admin tidak dapat menonaktifkan akunnya sendiri.'],
  ['Admin cannot update their own roles', 'Admin tidak dapat mengubah perannya sendiri.'],
  ['One or more roles are not configured', 'Peran yang dipilih tidak tersedia.'],
  ['User not found', 'Pengguna tidak ditemukan.'],
  ['A pending verification request already exists', 'Pengajuan verifikasi Anda masih ditinjau.'],
  ['User is already verified', 'Akun sudah terverifikasi.'],
  [
    'Verification by document URL is disabled. Upload the document instead',
    'Unggah dokumen verifikasi secara langsung.'
  ],
  ['Verification document access is not allowed', 'Anda tidak memiliki akses ke dokumen ini.'],
  ['Verification request has already been reviewed', 'Pengajuan ini sudah ditinjau.'],
  ['Verification request not found', 'Pengajuan verifikasi tidak ditemukan.'],
  ['Verification document file is empty', 'File dokumen kosong. Pilih file lain.'],
  [
    'Manual cleanup batch size is outside the allowed range',
    'Jumlah per batch pembersihan di luar batas yang diizinkan.'
  ],
  [
    'Manual cleanup minimum age is outside the allowed range',
    'Umur minimum pembersihan di luar batas yang diizinkan.'
  ],
  [
    'File is not stored by the configured object storage',
    'File tidak tersimpan di penyimpanan yang dikonfigurasi.'
  ],
  ['Stored file path is invalid', 'Lokasi file tidak valid.'],
  [
    'File security scanning is unavailable. Please try again later',
    'Pemeriksaan keamanan file sedang tidak tersedia. Coba lagi sebentar.'
  ],
  ['Uploaded file did not pass security scanning', 'File tidak lolos pemeriksaan keamanan. Pilih file lain.'],
  ['Uploaded file is empty', 'File kosong. Pilih file lain.']
];
