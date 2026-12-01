import { afterEach, describe, expect, it, jest } from '@jest/globals';
import {
  clearFormDraft,
  draftAddress,
  draftMapPoint,
  draftFormValues,
  readFormDraft,
  saveFormDraft,
} from './form-draft';

describe('Account-scoped session drafts', () => {
  afterEach(() => {
    sessionStorage.clear();
    jest.restoreAllMocks();
  });
  it('restores only the selected account draft and clears it after saving', () => {
    saveFormDraft('buyer-a', { form: { title: 'Kebutuhan acara' } });
    expect(readFormDraft('buyer-b')).toBeNull();
    expect(readFormDraft('buyer-a')).toEqual({ form: { title: 'Kebutuhan acara' } });
    clearFormDraft('buyer-a');
    expect(readFormDraft('buyer-a')).toBeNull();
  });
  it('expires old drafts and tolerates malformed storage', () => {
    jest.spyOn(Date, 'now').mockReturnValue(100);
    saveFormDraft('buyer-a', { form: {} });
    jest.spyOn(Date, 'now').mockReturnValue(100 + 24 * 60 * 60 * 1000);
    expect(readFormDraft('buyer-a')).toBeNull();
    sessionStorage.setItem('buyer-a', 'not-json');
    expect(readFormDraft('buyer-a')).toBeNull();
  });
  it('restores known primitive form fields only', () => {
    expect(
      draftFormValues(
        { title: '', count: 1, amount: null },
        { title: 'Truk', count: '7', amount: 700, accessToken: 'private' },
      ),
    ).toEqual({ title: 'Truk', amount: 700 });
    expect(draftFormValues({ title: '', count: 1 }, { title: {}, count: Infinity })).toEqual({});
  });
  it('rejects corrupt address and coordinate objects instead of passing them to form controls', () => {
    expect(draftAddress({ provinceCode: 31, street: 'Jalan acara' })).toBeNull();
    expect(draftMapPoint({ latitude: 100, longitude: 106 })).toBeNull();
    expect(draftMapPoint({ latitude: '-6', longitude: 106 })).toBeNull();
    expect(draftMapPoint({ latitude: -6.2, longitude: 106.8 })).toEqual({
      latitude: -6.2,
      longitude: 106.8,
    });
  });
});
