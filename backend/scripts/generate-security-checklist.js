const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

const SOURCE =
  'https://github.com/OWASP/ASVS/releases/download/v5.0.0_release/OWASP_Application_Security_Verification_Standard_5.0.0_en.flat.json';
const DEFAULT_OUTPUT = path.resolve(__dirname, '../../docs/qa/asvs-5.0.0-checklist.json');
const PINNED_SHA256 = '8201b20eec2908c3380ac600c91c8ba746346fbb808859366abb232027532311';

function reconcileRows(requirements, existing = null) {
  if (!Array.isArray(requirements) || requirements.length !== 345)
    throw new Error('Unexpected ASVS release structure');
  if (existing && (existing.source !== SOURCE || existing.sourceSha256 !== PINNED_SHA256))
    throw new Error('Existing checklist source differs; review manually before replacing');
  const previous = new Map((existing?.requirements || []).map((row) => [row.id, row]));
  if (existing && (existing.requirements.length !== 345 || previous.size !== 345))
    throw new Error('Existing checklist has missing or duplicate requirements');
  const ids = new Set();
  const rows = requirements.map((requirement) => {
    if (
      !/^V\d+\.\d+\.\d+$/.test(requirement.req_id) ||
      ids.has(requirement.req_id) ||
      !['1', '2', '3'].includes(requirement.L) ||
      typeof requirement.req_description !== 'string' ||
      !requirement.req_description.trim()
    )
      throw new Error('Invalid or duplicate requirement');
    ids.add(requirement.req_id);
    const old = previous.get(requirement.req_id);
    if (existing && !old) throw new Error('Existing checklist omits a requirement');
    return {
      applicability: 'needs_review',
      status: 'unverified',
      evidence: [],
      reviewer: null,
      checkedAt: null,
      ...old,
      id: requirement.req_id,
      description: requirement.req_description,
      chapter: requirement.chapter_name,
      section: requirement.section_name,
      level: Number(requirement.L),
      targetLevel2: Number(requirement.L) <= 2
    };
  });
  return rows;
}

async function main({ output = DEFAULT_OUTPUT } = {}) {
  const response = await fetch(SOURCE, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error('Cannot obtain the pinned official ASVS release');
  const bytes = await response.text();
  if (crypto.createHash('sha256').update(bytes).digest('hex') !== PINNED_SHA256)
    throw new Error('Official ASVS bytes differ from the pinned release');
  const { requirements } = JSON.parse(bytes);
  let existing = null;
  // Never overwrite a completed review or turn a passing scanner into blanket compliance.
  try {
    existing = JSON.parse(await fs.readFile(output, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const rows = reconcileRows(requirements, existing);
  const report = {
    ...existing,
    standard: 'OWASP ASVS',
    version: '5.0.0',
    targetLevel: existing?.targetLevel ?? 2,
    targetStatus: existing?.targetStatus || 'proposed; company approval required',
    source: SOURCE,
    sourceSha256: PINNED_SHA256,
    standardAttribution:
      'OWASP ASVS 5.0.0, OWASP Foundation; normative descriptions reproduced unchanged under CC BY-SA 4.0. Local review metadata is not an OWASP certification.',
    standardLicense: 'https://github.com/OWASP/ASVS/blob/v5.0.0_release/LICENSE.md',
    updatedAt: new Date().toISOString(),
    note:
      existing?.note ||
      'Normative descriptions included. No certification or pass is inferred; review metadata is preserved.',
    requirements: rows
  };
  await fs.mkdir(path.dirname(output), { recursive: true });
  const temporary = output + '.' + crypto.randomUUID() + '.tmp';
  await fs.writeFile(temporary, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
  await fs.rename(temporary, output);
  process.stdout.write(
    `ASVS_CHECKLIST=${rows.length} requirements; ${rows.filter((row) => row.targetLevel2).length} in proposed L1/L2 scope\n`
  );
  process.stdout.write(
    'No requirement was marked passed automatically. Preserve and review evidence individually.\n'
  );
}
if (require.main === module) {
  const at = process.argv.indexOf('--output');
  main({ output: at < 0 ? DEFAULT_OUTPUT : path.resolve(process.argv[at + 1]) }).catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
module.exports = { reconcileRows, SOURCE, PINNED_SHA256 };
