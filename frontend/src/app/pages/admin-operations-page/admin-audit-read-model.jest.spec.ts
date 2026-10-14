import { describe, expect, it } from '@jest/globals';
import { AuditLog } from '../../core/models';
import {
  auditActivitySummary,
  auditActivityTitle,
  auditActorLabel,
  auditCodeLabel,
  auditEntityLabel,
  auditLogOptions,
  auditMetadataValue,
  auditResultLabel,
  auditRoleLabel,
  auditStatusClass,
  formatAuditMetadata,
} from './admin-audit-read-model';

function log(overrides: Partial<AuditLog> = {}): AuditLog {
  return {
    id: 'audit-1',
    action: 'ORDER_COMPLETE',
    entityType: 'ORDER',
    statusCode: 200,
    createdAt: '2026-10-12T00:00:00Z',
    ...overrides,
  };
}

describe('Admin Audit read model', () => {
  it('uses actor name, email, identifier and system fallback in order', () => {
    const actor = {
      id: 'actor-1',
      name: 'Admin',
      email: 'admin@example.test',
      verificationStatus: 'VERIFIED' as const,
    };
    expect(auditActorLabel(log({ actor, actorId: 'actor-1' }))).toBe('Admin');
    expect(auditActorLabel(log({ actor: { ...actor, name: '' } }))).toBe('admin@example.test');
    expect(auditActorLabel(log({ actorId: 'actor-1' }))).toBe('actor-1');
    expect(auditActorLabel(log())).toBe('Sistem');
  });
  it('preserves product role labels and humanizes unknown codes', () => {
    expect(auditRoleLabel('VENDOR')).toBe('Seller');
    expect(auditRoleLabel('BUYER')).toBe('Buyer');
    expect(auditRoleLabel('ADMIN')).toBe('Administrator');
    expect(auditRoleLabel(null)).toBe('Sistem');
    expect(auditRoleLabel('CUSTOM_ROLE')).toBe('Custom Role');
    expect(auditCodeLabel('_CUSTOM__EVENT_')).toBe('Custom Event');
  });
  it('distinguishes replays without changing known or fallback action labels', () => {
    expect(auditActivityTitle('PAYMENT_MARKED_AS_PAID')).toBe('Pembayaran ditandai lunas');
    expect(auditActivityTitle('ORDER_COMPLETE_REPLAYED')).toBe(
      'Pesanan ditandai selesai (diproses ulang)',
    );
    expect(auditActivityTitle('CUSTOM_EVENT_REPLAYED')).toBe('Custom Event (diproses ulang)');
    expect(auditEntityLabel('RENTAL_ORDER')).toBe('Pesanan sewa');
    expect(auditEntityLabel('CUSTOM_ENTITY')).toBe('Custom Entity');
  });
  for (const [code, label, css] of [
    [199, 'Dicatat', 'wait'],
    [200, 'Berhasil', 'ok'],
    [299, 'Berhasil', 'ok'],
    [300, 'Dialihkan', 'wait'],
    [399, 'Dialihkan', 'wait'],
    [400, 'Ditolak', 'stop'],
    [499, 'Ditolak', 'stop'],
    [500, 'Gagal', 'stop'],
  ] as const) {
    it(`preserves audit classification for HTTP ${code}`, () => {
      expect(auditResultLabel(code)).toBe(label);
      expect(auditStatusClass(code)).toBe(css);
    });
  }
  it('provides success, redirect, denial and failure activity explanations', () => {
    expect(auditActivitySummary(log({ statusCode: 200 }))).toContain('Tindakan diproses');
    expect(auditActivitySummary(log({ statusCode: 302 }))).toContain('dialihkan');
    expect(auditActivitySummary(log({ statusCode: 403 }))).toContain('ditolak');
    expect(auditActivitySummary(log({ statusCode: 503 }))).toContain('gagal');
  });
  it('preserves meaningful zero/false metadata and displays missing values as a dash', () => {
    const item = log({
      metadata: { zero: 0, flag: false, blank: '', nil: null, data: { count: 1 } },
    });
    expect(auditMetadataValue(item, 'zero')).toBe('0');
    expect(auditMetadataValue(item, 'flag')).toBe('false');
    for (const key of ['blank', 'nil', 'missing']) expect(auditMetadataValue(item, key)).toBe('-');
    expect(auditMetadataValue(item, 'data')).toBe('{"count":1}');
    expect(formatAuditMetadata(null)).toBe('{}');
    expect(formatAuditMetadata({ count: 1 })).toBe('{\n  "count": 1\n}');
  });
  it('omits empty filters while retaining the explicit page and limit', () => {
    expect(
      auditLogOptions({
        action: ' ',
        entityType: ' ',
        actorId: ' ',
        entityId: ' ',
        from: '',
        to: '',
        page: 3,
        limit: 20,
      }),
    ).toEqual({
      action: undefined,
      entityType: undefined,
      actorId: undefined,
      entityId: undefined,
      from: undefined,
      to: undefined,
      page: 3,
      limit: 20,
    });
  });
  it('normalizes filter text and preserves local day boundaries, including leap day', () => {
    const from = new Date('2024-02-29T00:00:00');
    const to = new Date('2024-02-29T00:00:00');
    to.setHours(23, 59, 59, 999);
    expect(
      auditLogOptions({
        action: '  order_complete ',
        entityType: ' ORDER ',
        actorId: ' actor ',
        entityId: ' id ',
        from: '2024-02-29',
        to: '2024-02-29',
        page: 1,
        limit: 20,
      }),
    ).toEqual({
      action: 'ORDER_COMPLETE',
      entityType: 'ORDER',
      actorId: 'actor',
      entityId: 'id',
      from: from.toISOString(),
      to: to.toISOString(),
      page: 1,
      limit: 20,
    });
  });
});
