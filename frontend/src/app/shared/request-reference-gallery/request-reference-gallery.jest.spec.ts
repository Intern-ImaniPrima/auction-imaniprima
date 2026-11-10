import { describe, expect, it, afterEach } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { RequestReferenceGallery } from './request-reference-gallery';
import { requestReferenceImages } from '../../core/request-reference-images';

const images = [1, 2, 3].map((index) => ({
  url: `/images/curated/truck-0${index}.jpg`,
  alt: `Truk ilustrasi ${index}`,
}));

describe('request reference images', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('ignores absent/malformed metadata and unsafe URLs', () => {
    expect(requestReferenceImages(null)).toEqual([]);
    expect(requestReferenceImages({ referenceImages: 'not-an-array' })).toEqual([]);
    expect(
      requestReferenceImages({
        referenceImages: [
          null,
          { url: '//evil.test/a.jpg', alt: 'Unsafe' },
          { url: 'javascript:alert(1)', alt: 'Unsafe' },
          { url: '/images/curated/../private.jpg', alt: 'Unsafe' },
          ...images,
        ],
      }),
    ).toEqual(images);
  });

  it('renders nothing for legacy requests with no gallery', () => {
    const fixture = TestBed.createComponent(RequestReferenceGallery);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('section')).toBeNull();
  });

  it('renders real references and accessible thumbnail/arrow navigation', () => {
    const fixture = TestBed.createComponent(RequestReferenceGallery);
    fixture.componentRef.setInput('metadata', { referenceImages: images });
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.visual img')?.getAttribute('alt')).toBe(images[0].alt);
    (root.querySelector('[aria-label="Foto berikutnya"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(root.querySelector('.visual img')?.getAttribute('src')).toBe(images[1].url);
    (root.querySelector('[aria-label="Tampilkan foto referensi 3"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(root.querySelector('[aria-pressed="true"]')?.getAttribute('aria-label')).toBe(
      'Tampilkan foto referensi 3',
    );
    fixture.componentInstance.move(1);
    fixture.detectChanges();
    expect(fixture.componentInstance.selected()).toBe(0);
  });

  it('drops broken references without leaving an invalid selected index', () => {
    const fixture = TestBed.createComponent(RequestReferenceGallery);
    fixture.componentRef.setInput('metadata', { referenceImages: images });
    fixture.detectChanges();
    fixture.componentInstance.selected.set(2);
    fixture.componentInstance.markFailed(images[2].url);
    fixture.detectChanges();
    expect(fixture.componentInstance.images()).toHaveLength(2);
    expect(fixture.componentInstance.selected()).toBe(0);
  });
});
