const ROLES = require('../constants/roles');

function isAdmin(auth) {
  return auth.roles.includes(ROLES.ADMIN);
}

function canViewPrivateData(auth, ownerId) {
  return Boolean(
    auth &&
    ((Array.isArray(auth.roles) && auth.roles.includes(ROLES.ADMIN)) ||
      (typeof ownerId === 'string' && ownerId.length > 0 && auth.userId === ownerId))
  );
}

module.exports = { isAdmin, canViewPrivateData };
