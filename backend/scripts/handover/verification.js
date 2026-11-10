const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { load } = require('./config');
const { client, backendNode } = require('./smoke');

function permissions(config) {
  const checks = JSON.parse(
    backendNode(
      config,
      `
    const {readDeploymentSecrets}=require('./scripts/start-deployment');
    Object.assign(process.env,readDeploymentSecrets(process.env.DEPLOYMENT_SECRETS_FILE));
    const db=new (require('@prisma/client').PrismaClient)();
    (async()=>{const result=[];
      for(const statement of [
        ()=>db.$executeRaw\`CREATE TABLE public.handover_forbidden(id integer)\`,
        ()=>db.$queryRaw\`SELECT * FROM public._prisma_migrations LIMIT 1\`,
        ()=>db.$executeRaw\`DELETE FROM public.audit_logs WHERE false\`,
        ()=>db.$executeRaw\`UPDATE public.audit_logs SET action=action WHERE false\`
      ]) {
        try {await statement();result.push(false)}
        catch(e) {result.push(e.meta?.code==='42501')}
      }
      console.log(JSON.stringify(result));
    })().finally(()=>db.$disconnect());
  `
    )
  );
  assert.deepEqual(checks, [true, true, true, true]);
  const result = {
    ddlDenied: true,
    migrationHistoryDenied: true,
    auditDeleteDenied: true,
    auditUpdateDenied: true,
    checkedAt: new Date().toISOString()
  };
  fs.writeFileSync(path.join(config.directory, 'permissions.json'), JSON.stringify(result, null, 2));
  return result;
}

async function verifyRestore(source, project) {
  const config = load(project);
  const restored = JSON.parse(fs.readFileSync(path.join(config.directory, 'restore-result.json'), 'utf8'));
  assert.equal(restored.sourceProject, source.project);
  const fixture = JSON.parse(fs.readFileSync(path.join(source.directory, 'fixture.private.json'), 'utf8'));
  const api = client(config);
  const actors = {};
  for (const role of ['admin', 'seller', 'buyer']) {
    const account = fixture.accounts[role];
    const login = await api('POST', '/auth/login', null, {
      email: account.email,
      password: account.password
    });
    actors[role] = { token: login.tokens.accessToken };
  }
  const receipt = await api(
    'GET',
    `/payments/receipts/RENTAL_ORDER/${fixture.entities.rental.id}`,
    actors.buyer
  );
  assert.equal(receipt.payment.amount, 700000);
  const listing = await api('GET', `/assets/${fixture.entities.listing.id}`, actors.seller);
  assert(listing.media.length > 0);
  const media = listing.media[0];
  const image = await fetch(new URL(media.url || media.fileUrl, config.variables.FRONTEND_BASE_URL));
  assert.equal(image.status, 200);
  assert((await image.arrayBuffer()).byteLength > 0);
  const mail = JSON.parse(
    backendNode(
      config,
      "fetch('http://mailpit:8025/api/v1/messages').then(r=>r.json()).then(v=>console.log(JSON.stringify({total:v.total})))"
    )
  );
  assert(mail.total >= 3);
  const result = {
    restoredProject: project,
    rolesLoggedIn: 3,
    receiptAmount: 700000,
    uploadedImageReadable: true,
    restoredMailCount: mail.total,
    checkedAt: new Date().toISOString()
  };
  fs.writeFileSync(path.join(config.directory, 'restore-api.json'), JSON.stringify(result, null, 2));
  return result;
}

module.exports = { permissions, verifyRestore };
