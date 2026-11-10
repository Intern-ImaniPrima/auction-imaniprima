const { reconcileRows, SOURCE, PINNED_SHA256 } = require('../generate-security-checklist');
const requirements = () =>
  Array.from({ length: 345 }, (_, index) => ({
    req_id: `V1.1.${index + 1}`,
    req_description: 'Normative fixture text',
    chapter_name: 'Fixture chapter',
    section_name: 'Fixture section',
    L: '2'
  }));
function existing() {
  return { source: SOURCE, sourceSha256: PINNED_SHA256, requirements: reconcileRows(requirements()) };
}
it('includes normative text without promoting unverified requirements to a pass', () => {
  const rows = reconcileRows(requirements());
  expect(rows).toHaveLength(345);
  expect(
    rows.every((row) => row.status === 'unverified' && row.description === 'Normative fixture text')
  ).toBe(true);
});
it('preserves review notes, evidence, applicability, reviewer, dates and future metadata on regeneration', () => {
  const old = existing();
  Object.assign(old.requirements[0], {
    status: 'partial',
    applicability: 'applicable',
    evidence: ['src/example.js'],
    reviewNote: 'Remaining condition must not disappear',
    reviewer: 'Independent reviewer',
    checkedAt: '2026-11-10',
    riskOwner: 'Company'
  });
  const before = JSON.stringify(old);
  expect(reconcileRows(requirements(), old)[0]).toEqual(old.requirements[0]);
  expect(JSON.stringify(old)).toBe(before);
});
it('takes requirement identity, level and description only from the pinned normative data', () => {
  const old = existing();
  Object.assign(old.requirements[0], { level: 1, description: 'Overwritten locally' });
  expect(reconcileRows(requirements(), old)[0]).toMatchObject({
    level: 2,
    description: 'Normative fixture text'
  });
});
it('refuses a different source hash, missing rows or duplicate IDs rather than replacing a review', () => {
  const old = existing();
  expect(() => reconcileRows(requirements(), { ...old, sourceSha256: 'different' })).toThrow(
    'source differs'
  );
  expect(() => reconcileRows(requirements(), { ...old, requirements: old.requirements.slice(1) })).toThrow(
    'missing or duplicate'
  );
  old.requirements[1] = old.requirements[0];
  expect(() => reconcileRows(requirements(), old)).toThrow('missing or duplicate');
});
it('rejects duplicate normative IDs and missing descriptions', () => {
  const rows = requirements();
  rows[1] = rows[0];
  expect(() => reconcileRows(rows)).toThrow('duplicate');
  const other = requirements();
  other[0].req_description = '';
  expect(() => reconcileRows(other)).toThrow('Invalid');
});
