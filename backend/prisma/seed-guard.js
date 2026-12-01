// The demo seed creates accounts that share a published password, Admin included (ASVS V6.3.2).
// It is allowed only where nobody outside the team can reach the data, and it fails closed:
//   - DEPLOYMENT_PROFILE=local-uat (the local container UAT stack), or
//   - no DEPLOYMENT_PROFILE at all while NODE_ENV is development or test (laptop and CI).
// Everything else is refused: an explicit public profile, an empty or missing profile in
// production (the application treats that as public), and any profile it does not recognise.
function seedRefusal(env = process.env) {
  const profile = typeof env.DEPLOYMENT_PROFILE === 'string' ? env.DEPLOYMENT_PROFILE.trim() : '';
  const nodeEnv =
    typeof env.NODE_ENV === 'string' && env.NODE_ENV.trim() ? env.NODE_ENV.trim() : 'development';
  if (profile === 'local-uat') return null;
  if (profile === '' && (nodeEnv === 'development' || nodeEnv === 'test')) return null;
  const effective = profile || 'public';
  return `Seed demo ditolak pada profil "${effective}" (NODE_ENV=${nodeEnv}): akun demo berpassword bawaan hanya untuk development, test atau local-uat.`;
}

module.exports = { seedRefusal };
