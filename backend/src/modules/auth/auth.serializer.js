const { requiresMfaEnrollment } = require('./mfa-policy');

function getUserRoleNames(user) {
  return (user.roles || []).map((userRole) => userRole.role.name);
}

function serializeUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    emailVerifiedAt: user.emailVerifiedAt,
    verificationStatus: user.verificationStatus,
    status: user.status,
    roles: getUserRoleNames(user),
    mfaEnabled: Boolean(user.mfa?.enabledAt),
    mfaEnrollmentRequired: requiresMfaEnrollment(user),
    createdAt: user.createdAt
  };
}

const userWithRolesInclude = {
  mfa: true,
  roles: {
    include: {
      role: true
    }
  }
};

module.exports = {
  getUserRoleNames,
  serializeUser,
  userWithRolesInclude
};
