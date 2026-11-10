const { canViewPrivateData } = require('./authorization');

function serializeMarketplaceContact(user, auth, { includeStatus = false } = {}) {
  if (!user) return null;
  return {
    id: user.id,
    name: user.name,
    email: canViewPrivateData(auth, user.id) ? user.email : null,
    verificationStatus: user.verificationStatus,
    ...(includeStatus ? { status: user.status } : {})
  };
}

module.exports = { serializeMarketplaceContact };
