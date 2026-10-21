const BATCH = 'realistic-catalog-2026-10-20';
const DAY = 86400000;
const IMAGE_ROOT = '/images/marketplace/';

const areas = [
  {
    province: '31',
    city: '31.74',
    district: 'Kebayoran Baru',
    village: 'Senayan',
    label: 'Senayan, Jakarta Selatan'
  },
  {
    province: '31',
    city: '31.71',
    district: 'Tanah Abang',
    village: 'Bendungan Hilir',
    label: 'Bendungan Hilir, Jakarta Pusat'
  },
  {
    province: '31',
    city: '31.75',
    district: 'Cakung',
    village: 'Cakung Barat',
    label: 'Cakung, Jakarta Timur'
  },
  {
    province: '31',
    city: '31.73',
    district: 'Kebon Jeruk',
    village: 'Kebon Jeruk',
    label: 'Kebon Jeruk, Jakarta Barat'
  },
  {
    province: '32',
    city: '32.75',
    district: 'Bekasi Timur',
    village: 'Bekasi Jaya',
    label: 'Bekasi Timur, Kota Bekasi'
  },
  {
    province: '36',
    city: '36.74',
    district: 'Serpong',
    village: 'Rawabuntu',
    label: 'Serpong, Tangerang Selatan'
  }
];

// Original fictional inventory. Prices and specifications are demonstration inputs, not vendor quotations.
const groups = [
  {
    slug: 'venue-rental',
    name: 'Venue Rental',
    unit: 'hour',
    existing: true,
    image: 'venue-meeting-room.jpg',
    numberLabel: 'Room Capacity',
    typeLabel: 'Venue Type',
    detailLabel: 'Facilities',
    included:
      'Tarif mencakup ruangan privat, AC, Wi-Fi dan fasilitas yang tercantum. Konsumsi serta dekorasi tidak termasuk.',
    rows: [
      [
        'Ruang Rapat Angsana - 8 Orang',
        150000,
        'MEETING_ROOM',
        8,
        'Meja oval, TV 50 inci, papan tulis dan delapan kursi ergonomis. Cocok untuk pembahasan anggaran dan pertemuan tim kecil.'
      ],
      [
        'Boardroom Mahoni - 14 Orang',
        275000,
        'MEETING_ROOM',
        14,
        'Meja konferensi panjang, layar 65 inci, koneksi HDMI dan whiteboard. Tata ruang tetap untuk rapat pimpinan atau presentasi klien.'
      ],
      [
        'Ruang Pelatihan Akasia - 24 Orang',
        325000,
        'TRAINING_ROOM',
        24,
        'Susunan classroom, proyektor, layar tarik dan stopkontak di sisi meja. Sesuai untuk pelatihan aplikasi dan onboarding karyawan.',
        'venue-workshop.jpg'
      ],
      [
        'Aula Serbaguna Kenari - 60 Orang',
        650000,
        'EVENT_SPACE',
        60,
        'Aula indoor dengan kursi lepas, panggung kecil dan area registrasi. Tata kursi dapat diatur untuk seminar atau temu komunitas.',
        'venue-auditorium.jpg'
      ],
      [
        'Ruang Diskusi Sungkai - 6 Orang',
        110000,
        'MEETING_ROOM',
        6,
        'Ruang ringkas dengan meja bundar, smart TV dan lampu kerja hangat. Pilihan untuk wawancara, konsultasi atau diskusi proyek.'
      ],
      [
        'Workshop Teratai - 32 Orang',
        425000,
        'TRAINING_ROOM',
        32,
        'Meja modular, kursi kerja, proyektor dan area demonstrasi di depan. Aktivitas menggunakan bahan berbau tajam tidak diperbolehkan.',
        'venue-workshop.jpg'
      ],
      [
        'Auditorium Flamboyan - 100 Orang',
        950000,
        'EVENT_SPACE',
        100,
        'Kursi theater, panggung presentasi, layar besar dan meja penerima tamu. Akses penataan ruangan mengikuti jam sewa yang dipilih.',
        'venue-auditorium.jpg'
      ],
      [
        'Ruang Strategi Trembesi - 18 Orang',
        300000,
        'MEETING_ROOM',
        18,
        'Meja bentuk U, TV presentasi, papan tulis lebar dan area kerja kelompok. Ideal untuk perencanaan sprint atau lokakarya strategi.'
      ]
    ],
    goals: [
      'Rapat penyusunan anggaran triwulan',
      'Presentasi rencana kerja kepada pimpinan',
      'Pelatihan aplikasi untuk tim administrasi',
      'Seminar literasi digital komunitas',
      'Wawancara calon anggota tim proyek'
    ]
  },
  {
    slug: 'equipment-rental',
    name: 'Heavy Equipment Rental',
    unit: 'day',
    existing: true,
    image: 'heavy-equipment-forklift.jpg',
    numberLabel: 'Max Load (tons)',
    typeLabel: 'Equipment Type',
    detailLabel: 'Specification',
    included:
      'Tarif adalah sewa unit per 24 jam tanpa operator, BBM dan mobilisasi. Operasi wajib mengikuti kapasitas nominal, load chart dan prosedur keselamatan unit.',
    rows: [
      [
        'Forklift Diesel 2,5 Ton - Ban Pneumatik',
        900000,
        'FORKLIFT',
        2.5,
        'Angkat nominal 2,5 ton, garpu standar dan mast 3 meter untuk bongkar muat pallet di area dengan ventilasi memadai.'
      ],
      [
        'Forklift Diesel 3 Ton - Mast 4,5 Meter',
        1100000,
        'FORKLIFT',
        3,
        'Angkat nominal 3 ton dengan mast triplex 4,5 meter. Penyewa memastikan lebar lorong dan kondisi lantai sesuai dimensi unit.'
      ],
      [
        'Forklift Elektrik 2 Ton - Gudang Indoor',
        1250000,
        'FORKLIFT',
        2,
        'Unit elektrik untuk gudang indoor, mast 3 meter dan charger pendamping. Kapasitas efektif mengikuti pusat beban dan ketinggian kerja.'
      ],
      [
        'Forklift Diesel 5 Ton - Material Industri',
        1800000,
        'FORKLIFT',
        5,
        'Angkat nominal 5 ton dengan garpu industri untuk material berat. Survei jalur kerja dan titik penempatan barang dilakukan sebelum penggunaan.'
      ],
      [
        'Mobile Crane 16 Ton - Penempatan Material',
        2800000,
        'MOBILE_CRANE',
        16,
        'Crane kelas 16 ton dengan outrigger. Kapasitas angkat aktual bergantung pada radius dan panjang boom; rencana pengangkatan wajib disepakati.',
        'heavy-equipment-mobile-crane.jpg'
      ],
      [
        'Mobile Crane 25 Ton - Proyek Bangunan',
        3500000,
        'MOBILE_CRANE',
        25,
        'Crane kelas 25 ton untuk penempatan rangka dan mesin. Penyewa menyiapkan akses kendaraan, daya dukung tanah dan area steril pengangkatan.',
        'heavy-equipment-mobile-crane.jpg'
      ],
      [
        'Mobile Crane 35 Ton - Relokasi Mesin',
        4500000,
        'MOBILE_CRANE',
        35,
        'Crane kelas 35 ton untuk pekerjaan angkat terencana. Rigger, operator dan perlengkapan rigging tidak termasuk dalam tarif unit.',
        'heavy-equipment-mobile-crane.jpg'
      ],
      [
        'Mobile Crane 50 Ton - Pengangkatan Struktur',
        6000000,
        'MOBILE_CRANE',
        50,
        'Crane kelas 50 ton dengan pemeriksaan kondisi sebelum serah terima. Detail radius, berat muatan dan titik tumpu harus disampaikan terlebih dahulu.',
        'heavy-equipment-mobile-crane.jpg'
      ]
    ],
    goals: [
      'Forklift untuk penataan pallet stok akhir bulan',
      'Forklift untuk relokasi rak gudang',
      'Forklift elektrik untuk area produksi indoor',
      'Forklift untuk bongkar material kemasan',
      'Crane untuk penempatan unit pendingin atap'
    ]
  },
  {
    slug: 'logistics-transportation-services',
    name: 'Logistics & Transportation Services',
    unit: 'day',
    existing: true,
    image: 'courier-service.jpg',
    numberLabel: 'Load Capacity',
    typeLabel: 'Service Type',
    detailLabel: 'Vehicle Type',
    included:
      'Tarif mencakup penggunaan armada per 24 jam, tanpa pengemudi, BBM, tol, parkir dan tenaga bongkar. Muatan dibatasi kapasitas unit; dilarang membawa bahan berbahaya.',
    rows: [
      [
        'Cargo Van Tertutup - Kapasitas 750 Kg',
        450000,
        'CARGO_TRANSPORT',
        750,
        'Van boks tertutup untuk dokumen, paket dan peralatan acara. Ruang kargo kering dengan titik pengikat; kapasitas dinyatakan dalam kilogram.'
      ],
      [
        'Pickup Bak Terbuka - Kapasitas 1 Ton',
        400000,
        'TRUCKING',
        1000,
        'Pickup untuk material ringan dan perlengkapan usaha. Tersedia terpal pelindung; penyewa menyiapkan pengikat dan memastikan dimensi muatan aman.'
      ],
      [
        'Blind Van Distribusi - Kapasitas 600 Kg',
        375000,
        'CARGO_TRANSPORT',
        600,
        'Van ringkas untuk distribusi paket dalam kota. Kabin dan ruang barang terpisah; cocok untuk jalan lingkungan dengan akses kendaraan kecil.'
      ],
      [
        'Truk Boks CDE - Kapasitas 2 Ton',
        700000,
        'TRUCKING',
        2000,
        'Armada boks untuk barang karton, furnitur ringan dan stok toko. Pemeriksaan volume, berat dan titik bongkar dilakukan sebelum serah terima.'
      ],
      [
        'Truk Boks CDD - Kapasitas 4 Ton',
        950000,
        'TRUCKING',
        4000,
        'Boks tertutup untuk perpindahan stok gudang dan perlengkapan pameran. Lokasi bongkar harus memiliki akses kendaraan serta area parkir memadai.'
      ],
      [
        'Van Arsip Tersegel - Kapasitas 500 Kg',
        500000,
        'DOCUMENT_LOGISTICS',
        500,
        'Van untuk arsip dalam boks tertutup. Nomor segel dicatat pada serah terima; pengawalan, pengemudi dan layanan kurir bukan bagian paket unit.',
        'secure-document-courier.jpg'
      ],
      [
        'Pickup Boks UMKM - Kapasitas 900 Kg',
        475000,
        'CARGO_TRANSPORT',
        900,
        'Boks kompak untuk bahan kemasan dan stok dagangan. Lantai kargo rata, bersih dan kering; pendingin tidak tersedia.'
      ],
      [
        'Cargo Van Peralatan Pameran - Kapasitas 1,2 Ton',
        650000,
        'CARGO_TRANSPORT',
        1200,
        'Van untuk rak display modular, barang promosi dan perlengkapan booth. Daftar barang serta ukuran kemasan diperlukan sebelum penjemputan unit.'
      ]
    ],
    goals: [
      'Armada distribusi perlengkapan pelatihan',
      'Pickup untuk pemindahan perlengkapan booth',
      'Van untuk distribusi stok toko',
      'Truk boks untuk relokasi peralatan kantor',
      'Armada boks untuk pengiriman stok cabang'
    ]
  },
  {
    slug: 'proyektor-presentasi',
    name: 'Proyektor & Presentasi',
    unit: 'day',
    image: 'equipment-projector.jpg',
    numberLabel: 'Kapasitas peserta',
    typeLabel: 'Jenis perangkat',
    detailLabel: 'Kelengkapan',
    options: ['Proyektor', 'Layar proyeksi', 'Paket presentasi'],
    included:
      'Tarif sewa perangkat per 24 jam, termasuk kabel standar dan uji fungsi saat serah terima. Pengantaran, instalasi khusus dan operator tidak termasuk.',
    rows: [
      [
        'Proyektor 3.300 ANSI Lumen - Rapat Indoor',
        175000,
        'Proyektor',
        20,
        'Resolusi native XGA, masukan HDMI dan VGA, kabel HDMI 3 meter serta tas. Sesuai ruangan indoor yang pencahayaannya dapat dikendalikan.'
      ],
      [
        'Proyektor Full HD 4.000 ANSI Lumen',
        300000,
        'Proyektor',
        40,
        'Resolusi native 1920 x 1080, HDMI, remote dan kabel daya. Cocok untuk presentasi detail; laptop serta layar proyeksi disediakan terpisah.'
      ],
      [
        'Paket Presentasi 20 Peserta - Layar 70 Inci',
        250000,
        'Paket presentasi',
        20,
        'Proyektor XGA, layar tripod 70 inci dan kabel HDMI 5 meter. Paket mudah dipindahkan untuk pelatihan internal dan rapat tim.'
      ],
      [
        'Paket Seminar 60 Peserta - Layar 100 Inci',
        450000,
        'Paket presentasi',
        60,
        'Proyektor Full HD, layar tripod 100 inci dan presenter nirkabel. Kesesuaian dengan pencahayaan venue perlu diperiksa sebelum acara.'
      ],
      [
        'Proyektor Short Throw - Workshop Interaktif',
        325000,
        'Proyektor',
        30,
        'Proyektor jarak pendek, koneksi HDMI dan remote. Posisi meja serta jarak proyeksi mengikuti panduan unit; tidak termasuk papan interaktif.'
      ],
      [
        'Layar Proyeksi Tripod 100 Inci',
        100000,
        'Layar proyeksi',
        60,
        'Layar matte putih 100 inci dengan tripod dan tas. Untuk penggunaan indoor pada lantai rata; proyektor tidak termasuk.'
      ],
      [
        'Paket Presentasi Portabel - Tim Lapangan',
        225000,
        'Paket presentasi',
        15,
        'Proyektor ringkas dengan HDMI, layar lipat 60 inci dan kabel daya. Membutuhkan sumber listrik; bukan perangkat bertenaga baterai.'
      ],
      [
        'Paket Kelas Training - Proyektor dan Presenter',
        375000,
        'Paket presentasi',
        35,
        'Proyektor Full HD, layar 84 inci, presenter USB dan kabel HDMI. Pengguna membawa laptop yang kompatibel dengan HDMI.'
      ]
    ],
    goals: [
      'Proyektor untuk briefing tim penjualan',
      'Presentasi laporan tahunan dengan tampilan Full HD',
      'Paket presentasi untuk pelatihan relawan',
      'Paket layar untuk seminar kewirausahaan',
      'Proyektor jarak pendek untuk kelas desain'
    ]
  },
  {
    slug: 'audio-peralatan-acara',
    name: 'Audio & Peralatan Acara',
    unit: 'day',
    image: 'equipment-sound-system.jpg',
    numberLabel: 'Kapasitas audiens',
    typeLabel: 'Jenis perangkat',
    detailLabel: 'Kelengkapan',
    options: ['Paket speaker', 'Mikrofon', 'Mixer audio', 'Paket acara'],
    included:
      'Tarif sewa per 24 jam mencakup perangkat dan kabel pada daftar paket. Tidak termasuk operator, pengiriman atau pekerjaan instalasi permanen.',
    rows: [
      [
        'Paket Audio Rapat - 30 Peserta',
        300000,
        'Paket speaker',
        30,
        'Satu speaker aktif 10 inci, dua mikrofon kabel dan mixer kecil. Untuk sambutan dan pemutaran materi di ruang indoor.'
      ],
      [
        'Paket Seminar Indoor - 80 Peserta',
        650000,
        'Paket acara',
        80,
        'Dua speaker aktif 12 inci, mixer enam kanal, dua mikrofon nirkabel dan dua stand speaker. Bukan paket konser atau outdoor besar.'
      ],
      [
        'Mikrofon Nirkabel Dual Handheld',
        175000,
        'Mikrofon',
        40,
        'Dua mikrofon handheld, receiver dan adaptor. Mixer serta speaker tidak termasuk; koordinasi frekuensi dilakukan bersama penanggung jawab venue.'
      ],
      [
        'Mixer Audio USB 8 Kanal',
        200000,
        'Mixer audio',
        50,
        'Mixer delapan kanal dengan antarmuka USB, adaptor dan kabel USB. Mikrofon, speaker serta komputer tidak termasuk.'
      ],
      [
        'Paket Workshop Musik Akustik - 50 Peserta',
        500000,
        'Paket acara',
        50,
        'Dua speaker aktif, mixer, dua mikrofon kabel dan satu DI box. Instrumen, sound engineer dan kebutuhan panggung disediakan penyewa.'
      ],
      [
        'Speaker Portabel Meeting Komunitas',
        150000,
        'Paket speaker',
        20,
        'Satu speaker portabel, mikrofon kabel dan adaptor listrik. Sesuai ruang diskusi kecil; perlu sumber listrik yang stabil.'
      ],
      [
        'Paket Talkshow - Empat Mikrofon',
        800000,
        'Paket acara',
        100,
        'Dua speaker aktif 12 inci, mixer delapan kanal dan empat mikrofon handheld. Untuk dialog panel indoor dengan kapasitas ruangan yang sesuai.'
      ],
      [
        'Paket Audio Registrasi dan Pengumuman',
        250000,
        'Paket speaker',
        25,
        'Satu speaker aktif, stand, mikrofon kabel dan koneksi audio pemutar musik. Cocok untuk meja registrasi atau pengumuman di area terbatas.'
      ]
    ],
    goals: [
      'Audio untuk rapat koordinasi lintas divisi',
      'Sound system untuk seminar kesehatan komunitas',
      'Dua mikrofon untuk pembawa acara gathering',
      'Mixer USB untuk lokakarya produksi audio',
      'Audio untuk penampilan akustik internal'
    ]
  },
  {
    slug: 'peralatan-rapat-hybrid',
    name: 'Peralatan Rapat Hybrid',
    unit: 'day',
    image: 'equipment-hybrid-meeting.jpg',
    numberLabel: 'Kapasitas peserta',
    typeLabel: 'Jenis perangkat',
    detailLabel: 'Kelengkapan',
    options: ['Paket konferensi', 'Kamera konferensi', 'Speakerphone', 'Paket streaming'],
    included:
      'Tarif perangkat per 24 jam. Laptop, akun aplikasi berlisensi, internet dan operator disediakan penyewa; uji kompatibilitas dilakukan saat serah terima.',
    rows: [
      [
        'Paket Video Conference - Ruang 8 Orang',
        350000,
        'Paket konferensi',
        8,
        'Kamera USB Full HD, speakerphone USB dan kabel ekstensi aktif 5 meter. Kompatibel dengan komputer yang mendukung perangkat UVC.'
      ],
      [
        'Kamera Konferensi PTZ Full HD',
        450000,
        'Kamera konferensi',
        20,
        'Kamera PTZ dengan zoom optik 10x, remote, tripod dan kabel USB. Tidak termasuk switcher, komputer atau sambungan internet.'
      ],
      [
        'Speakerphone USB - Meja 6 Orang',
        150000,
        'Speakerphone',
        6,
        'Speakerphone USB dengan mikrofon omnidirectional untuk rapat meja kecil. Diletakkan di tengah meja; ruang yang bergema perlu penanganan terpisah.'
      ],
      [
        'Paket Hybrid Training - 20 Peserta',
        650000,
        'Paket konferensi',
        20,
        'Kamera PTZ, speakerphone ekstensi, tripod dan kabel USB. Penyewa melakukan tes rapat daring sebelum sesi dimulai.'
      ],
      [
        'Paket Webinar Satu Kamera',
        750000,
        'Paket streaming',
        30,
        'Kamera USB PTZ, tripod, capture interface dan mikrofon USB. Pengoperasian perangkat serta koneksi siaran ditangani tim penyewa.'
      ],
      [
        'Paket Wawancara Daring - Dua Narasumber',
        250000,
        'Paket konferensi',
        2,
        'Webcam Full HD, ring light meja dan mikrofon USB dengan stand. Untuk narasumber dari satu lokasi dengan laptop sendiri.'
      ],
      [
        'Paket Rapat Cabang - 12 Peserta',
        475000,
        'Paket konferensi',
        12,
        'Kamera wide-angle USB, speakerphone dan hub USB bertenaga. Pastikan komputer memiliki port yang sesuai sebelum waktu sewa.'
      ],
      [
        'Paket Streaming Demonstrasi Produk',
        900000,
        'Paket streaming',
        25,
        'Dua kamera USB Full HD, tripod, hub bertenaga dan mikrofon USB. Perangkat lunak produksi dan operator tidak termasuk paket.'
      ]
    ],
    goals: [
      'Rapat hybrid dengan tim cabang',
      'Kamera PTZ untuk presentasi ruang direksi',
      'Speakerphone untuk rapat kelompok kecil',
      'Pelatihan hybrid staf operasional',
      'Webinar pengenalan layanan baru'
    ]
  },
  {
    slug: 'studio-ruang-kreatif',
    name: 'Studio & Ruang Kreatif',
    unit: 'hour',
    image: 'venue-workshop.jpg',
    numberLabel: 'Kapasitas orang',
    typeLabel: 'Jenis ruang',
    detailLabel: 'Fasilitas',
    options: ['Studio foto', 'Studio podcast', 'Ruang kreatif', 'Studio latihan'],
    included:
      'Tarif ruangan per jam termasuk AC dan fasilitas yang disebutkan. Kru, kamera pribadi dan konsumsi tidak termasuk; persiapan serta berkemas masuk dalam waktu sewa.',
    rows: [
      [
        'Studio Produk Nusa - Backdrop Putih',
        175000,
        'Studio foto',
        4,
        'Area kerja 4 x 5 meter, backdrop putih, dua lampu LED kontinu dan meja produk. Cocok untuk foto katalog produk kecil tanpa properti basah.'
      ],
      [
        'Studio Konten Laras - Cahaya Alami',
        225000,
        'Studio foto',
        6,
        'Ruangan berjendela dengan tirai, backdrop netral dan meja styling. Intensitas cahaya alami berubah mengikuti cuaca; kamera disediakan penyewa.'
      ],
      [
        'Ruang Podcast Bincang - Dua Narasumber',
        200000,
        'Studio podcast',
        3,
        'Meja dua narasumber, dua mikrofon dinamis dan perekam stereo. Ruangan memakai peredam dasar, bukan ruang kedap suara tersertifikasi.'
      ],
      [
        'Studio Podcast Dialog - Empat Narasumber',
        325000,
        'Studio podcast',
        5,
        'Empat mikrofon dinamis, mixer USB dan headphone monitoring. Penyewa membawa media penyimpanan dan melakukan uji level sebelum rekaman.'
      ],
      [
        'Ruang Kreatif Reka - Workshop 10 Orang',
        180000,
        'Ruang kreatif',
        10,
        'Meja kerja bersama, papan ide dan area demonstrasi. Untuk kegiatan kertas, desain atau kerajinan kering; tidak untuk pekerjaan berdebu berat.'
      ],
      [
        'Studio Latihan Nada - Band Akustik',
        250000,
        'Studio latihan',
        5,
        'Ruang latihan dengan dua mikrofon, mixer dan speaker monitor. Instrumen pribadi dibawa penyewa; kegiatan dibatasi jam operasional studio.'
      ],
      [
        'Studio Katalog Pijar - Meja Top Shot',
        150000,
        'Studio foto',
        3,
        'Meja flat-lay, dudukan overhead dan dua lampu LED untuk fotografi makanan kemasan atau aksesori. Tidak menyediakan dapur memasak.'
      ],
      [
        'Ruang Kreasi Karsa - Kelas Privat',
        160000,
        'Ruang kreatif',
        8,
        'Meja modular, delapan kursi dan whiteboard untuk mentoring desain serta diskusi portofolio. Tata ulang sederhana diperbolehkan.'
      ]
    ],
    goals: [
      'Studio untuk foto katalog produk kerajinan',
      'Studio untuk pemotretan koleksi pakaian',
      'Rekaman podcast wawancara pelaku UMKM',
      'Rekaman diskusi panel komunitas',
      'Workshop desain kemasan kelompok kecil'
    ]
  },
  {
    slug: 'gudang-penyimpanan',
    name: 'Gudang & Penyimpanan',
    unit: 'day',
    image: 'warehouse-transit.jpg',
    numberLabel: 'Luas area (m2)',
    typeLabel: 'Jenis area',
    detailLabel: 'Fasilitas',
    options: ['Ruang penyimpanan', 'Area transit', 'Area staging', 'Gudang mini'],
    included:
      'Tarif area per 24 jam, bukan biaya per pallet. Hanya untuk barang kering nonbahaya; bongkar muat, forklift, asuransi barang dan pengangkutan tidak termasuk.',
    rows: [
      [
        'Gudang Mini 12 m2 - Stok Toko Daring',
        125000,
        'Gudang mini',
        12,
        'Ruang terkunci dengan lantai keramik dan rak ringan. Untuk stok dalam karton tertutup; akses barang mengikuti jam pengelola yang disepakati.'
      ],
      [
        'Ruang Penyimpanan 20 m2 - Arsip Kemasan',
        175000,
        'Ruang penyimpanan',
        20,
        'Area kering dengan rak logam dan pintu terkunci. Penyewa menyiapkan kotak arsip serta daftar inventaris saat masuk dan keluar.'
      ],
      [
        'Area Transit 35 m2 - Konsolidasi Karton',
        250000,
        'Area transit',
        35,
        'Lantai beton rata, akses hand pallet dan area pemeriksaan kemasan. Tidak termasuk layanan penghitungan atau pengiriman barang.'
      ],
      [
        'Gudang 50 m2 - Persiapan Promosi',
        325000,
        'Ruang penyimpanan',
        50,
        'Ruang penyimpanan barang promosi kering dengan akses kendaraan kecil. Penumpukan harus mematuhi kapasitas lantai dan jalur keselamatan.'
      ],
      [
        'Area Staging 75 m2 - Peralatan Pameran',
        450000,
        'Area staging',
        75,
        'Area untuk penyusunan booth modular dan perlengkapan acara sebelum mobilisasi. Pekerjaan potong, las dan pengecatan tidak diperbolehkan.'
      ],
      [
        'Gudang Mini 8 m2 - Dokumen Usaha',
        90000,
        'Gudang mini',
        8,
        'Ruang terkunci untuk boks dokumen dan peralatan ringan. Tidak dilengkapi pengendali kelembapan khusus atau penyimpanan barang bernilai tinggi.'
      ],
      [
        'Area Transit 100 m2 - Stok Musiman',
        600000,
        'Area transit',
        100,
        'Area kering dengan akses loading terjadwal untuk stok musiman. Penyewa mengatur tenaga bongkar dan jadwal kendaraan dengan pengelola.'
      ],
      [
        'Ruang Penyimpanan 30 m2 - Furnitur Ringan',
        225000,
        'Ruang penyimpanan',
        30,
        'Ruang untuk furnitur kemasan, rak display dan peralatan kantor. Barang diserahkan bersih serta diberi pelindung oleh penyewa.'
      ]
    ],
    goals: [
      'Gudang sementara untuk stok kampanye toko daring',
      'Ruang penyimpanan arsip setelah renovasi kantor',
      'Area transit untuk konsolidasi stok cabang',
      'Gudang persiapan perlengkapan promosi',
      'Area staging perlengkapan pameran usaha'
    ]
  }
];

function serviceDates(now, groupIndex, requestIndex, unit) {
  const local = new Date(+now + 7 * 3600000);
  const base = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  const date = new Date(base + (8 + groupIndex * 2 + requestIndex * 5) * DAY);
  while ([0, 6].includes(date.getUTCDay())) date.setUTCDate(date.getUTCDate() + 1);
  const startAt = new Date(+date + (groupIndex === 6 ? 3 : 2) * 3600000);
  const units =
    unit === 'hour'
      ? [4, 5, 3, 6, 4][requestIndex]
      : groupIndex === 7
        ? [7, 14, 10, 5, 21][requestIndex]
        : [2, 3, 1, 4, 2][requestIndex];
  return { startAt, endAt: new Date(+startAt + units * (unit === 'hour' ? 3600000 : DAY)), units };
}

function listing(group, index) {
  const [title, rate, kind, capacity, detail, image] = group.rows[index];
  const areaIndex = index % areas.length;
  return {
    key: `${group.slug}-${index + 1}`,
    group,
    index,
    areaIndex,
    rate,
    kind,
    capacity,
    detail,
    name: `${title} - ${areas[areaIndex].label.split(',')[0]}`,
    description: `${detail}\n\n${group.included}\n\nPemeriksaan kondisi dan daftar kelengkapan dilakukan bersama sebelum pemakaian. Foto katalog merupakan ilustrasi jenis layanan, bukan foto unit tertentu.`,
    imageUrl: `${IMAGE_ROOT}${image || group.image}`
  };
}

function request(group, groupIndex, index, now) {
  const offer = listing(group, index);
  const dates = serviceDates(now, groupIndex, index, group.unit);
  const kindLabel = offer.kind.replaceAll('_', ' ').toLowerCase();
  return {
    key: `${group.slug}-request-${index + 1}`,
    group,
    index,
    areaIndex: offer.areaIndex,
    title: `${group.goals[index]} - ${areas[offer.areaIndex].label.split(',')[0]}`,
    description: `Kami membutuhkan ${group.goals[index].toLowerCase()} di ${areas[offer.areaIndex].label}. Spesifikasi minimum: ${kindLabel}, ${group.numberLabel.toLowerCase()} ${offer.capacity}. ${offer.detail}\n\n${group.included}\n\nCantumkan kondisi unit atau fasilitas, kelengkapan, serta rencana serah terima dalam penawaran. Anggaran adalah batas total untuk seluruh jadwal, bukan tarif per jam atau per hari.`,
    kind: offer.kind,
    capacity: offer.capacity,
    detail: offer.detail,
    ...dates,
    budget: Math.ceil((offer.rate * dates.units * 1.15) / 25000) * 25000
  };
}

function buildCatalog(now = new Date()) {
  return {
    batch: BATCH,
    groups,
    listings: groups.flatMap((group) => group.rows.map((_, index) => listing(group, index))),
    requests: groups.flatMap((group, groupIndex) =>
      group.goals.map((_, index) => request(group, groupIndex, index, now))
    )
  };
}

function assertLocalTarget(databaseUrl, nodeEnv) {
  const url = new URL(databaseUrl);
  if (
    nodeEnv === 'production' ||
    !['localhost', '127.0.0.1'].includes(url.hostname) ||
    url.port !== '5434' ||
    url.pathname !== '/auction_imaniprima_dev'
  ) {
    throw new Error('Demo data may only be created in the local development database on port 5434');
  }
}

module.exports = { BATCH, DAY, areas, assertLocalTarget, buildCatalog };
