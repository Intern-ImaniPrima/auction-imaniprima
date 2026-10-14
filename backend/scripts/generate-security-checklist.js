const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

const SOURCE =
  'https://github.com/OWASP/ASVS/releases/download/v5.0.0_release/OWASP_Application_Security_Verification_Standard_5.0.0_en.flat.json';
const output = path.resolve(__dirname, '../../docs/qa/asvs-5.0.0-checklist.json');

async function main() {
  const response = await fetch(SOURCE, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error('Cannot obtain the pinned official ASVS release');
  const bytes = await response.text();
  const { requirements } = JSON.parse(bytes);
  if (!Array.isArray(requirements) || requirements.length !== 345)
    throw new Error('Unexpected ASVS release structure');
  const ids = new Set();
  const rows = requirements.map((requirement) => {
    if (
      !/^V\d+\.\d+\.\d+$/.test(requirement.req_id) ||
      ids.has(requirement.req_id) ||
      !['1', '2', '3'].includes(requirement.L)
    )
      throw new Error('Invalid or duplicate requirement');
    ids.add(requirement.req_id);
    return {
      id: requirement.req_id,
      chapter: requirement.chapter_name,
      section: requirement.section_name,
      level: Number(requirement.L),
      targetLevel2: Number(requirement.L) <= 2,
      applicability: 'needs_review',
      status: 'unverified',
      evidence: [],
      reviewer: null,
      checkedAt: null
    };
  });
  // Never overwrite a completed review or turn a passing scanner into blanket compliance.
  try {
    const existing = JSON.parse(await fs.readFile(output, 'utf8'));
    if (
      existing.source !== SOURCE ||
      existing.sourceSha256 !== crypto.createHash('sha256').update(bytes).digest('hex')
    ) {
      throw new Error('Existing checklist source differs; review manually before replacing');
    }
    const previous = new Map(existing.requirements.map((requirement) => [requirement.id, requirement]));
    for (const row of rows) {
      const old = previous.get(row.id);
      if (!old) throw new Error('Existing checklist omits a requirement');
      for (const key of ['applicability', 'status', 'evidence', 'reviewer', 'checkedAt']) row[key] = old[key];
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const report = {
    standard: 'OWASP ASVS',
    version: '5.0.0',
    targetLevel: 2,
    targetStatus: 'proposed; company approval required',
    source: SOURCE,
    sourceSha256: crypto.createHash('sha256').update(bytes).digest('hex'),
    updatedAt: new Date().toISOString(),
    note: 'Requirement IDs and headings only. Read normative text in the linked official release. No certification or pass is inferred.',
    requirements: rows
  };
  await fs.mkdir(path.dirname(output), { recursive: true });
  await fs.writeFile(output, `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(
    `ASVS_CHECKLIST=${rows.length} requirements; ${rows.filter((row) => row.targetLevel2).length} in proposed L1/L2 scope\n`
  );
  process.stdout.write(
    'No requirement was marked passed automatically. Preserve and review evidence individually.\n'
  );
}
main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
