const { assess } = require('../handover/image-scan');
function report(severity) {
  return {
    SchemaVersion: 2,
    Metadata: { ImageID: 'sha256:fixture' },
    Results: [{ Vulnerabilities: severity ? [{ Severity: severity }] : [] }]
  };
}
it.each(['HIGH', 'CRITICAL', 'UNKNOWN'])(
  'blocks %s rather than hiding an unclassified vulnerability',
  (severity) => {
    expect(assess(report(severity), 'sha256:fixture').pass).toBe(false);
  }
);
it('keeps medium findings visible even when the critical/high gate passes', () => {
  expect(assess(report('MEDIUM'), 'sha256:fixture')).toMatchObject({ pass: true, vulnerabilities: 1 });
});
it('blocks secret findings and reports belonging to another image', () => {
  const input = report();
  input.Results[0].Secrets = [{ RuleID: 'fixture' }];
  expect(assess(input, 'sha256:fixture').pass).toBe(false);
  expect(() => assess(input, 'sha256:other')).toThrow('different image');
});
