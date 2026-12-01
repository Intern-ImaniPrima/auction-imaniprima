const message = require('../public-error-message');

describe('public error copy', () => {
  it('translates presentation without hiding the reason or exposing a request URL', () => {
    expect(message('Invalid or expired access token')).toContain('masuk kembali');
    expect(message('Listing image must be a JPG, PNG, or WebP file')).toContain('JPG, PNG, atau WebP');
    expect(message('Route GET /example?token=private not found')).not.toContain('private');
    expect(message('Attribute "Kapasitas" must be at least 5')).toBe('Kapasitas minimal 5.');
  });
  it('preserves existing specific Indonesian business messages', () => {
    const text = 'Hanya 2 unit tersedia pada jadwal ini.';
    expect(message(text)).toBe(text);
  });

  it('translates service messages that reach users, including templated ones', () => {
    expect(message('Auction creator cannot bid on their own auction', 409)).toBe(
      'Anda tidak dapat menawar pada lelang milik sendiri.'
    );
    expect(message('Attribute "Merek" is required', 400)).toBe('Merek wajib diisi.');
    expect(message('A listing can contain at most 8 images', 409)).toBe(
      'Satu produk berisi maksimal 8 foto.'
    );
    expect(message('Too many write requests. Please try again later.', 429)).toContain('Tunggu sebentar');
  });
  it('never shows an untranslated English sentence and keeps the status meaning', () => {
    expect(message('A brand new failure happened before the commit', 409)).toBe(
      'Data sudah berubah. Muat ulang halaman lalu coba lagi.'
    );
    expect(message('Something is not allowed here', 403)).toContain('tidak memiliki akses');
    expect(message('Another English sentence that must not leak')).toBe(
      'Permintaan belum bisa diproses. Coba lagi.'
    );
  });
});
