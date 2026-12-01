import { describe, expect, it } from '@jest/globals';
import { UnsavedChangesService } from './unsaved-changes.service';

describe('UnsavedChangesService', () => {
  it('keeps edits when the user declines leaving and can ask again', async () => {
    const state = new UnsavedChangesService();
    const pending = state.confirm();
    expect(state.requested()).toBe(true);
    state.answer(false);
    expect(await pending).toBe(false);
    expect(state.requested()).toBe(false);
    const next = state.confirm();
    state.answer(true);
    expect(await next).toBe(true);
  });
  it('deduplicates simultaneous navigation attempts instead of losing a resolver', async () => {
    const state = new UnsavedChangesService();
    const first = state.confirm();
    const second = state.confirm();
    expect(first).toBe(second);
    state.answer(true);
    expect(await first).toBe(true);
    expect(await second).toBe(true);
    state.answer(false);
    expect(state.requested()).toBe(false);
  });
});
