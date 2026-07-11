const SUPER_ADMIN_NICKNAME = "落入白川的羽";

const ROLES = {
  SUPER_ADMIN: "super_admin",
  ADMIN: "admin",
  MEMBER: "member",
};

const ROLE_LABELS = {
  super_admin: "最高管理员",
  admin: "管理员",
  member: "一般成员",
};

function normalizeNickname(nickname) {
  return String(nickname || "").trim();
}

function resolveRole(nickname, existingRole, identityKey, superAdminIdentityKey) {
  if (superAdminIdentityKey && identityKey === superAdminIdentityKey) {
    return ROLES.SUPER_ADMIN;
  }
  if (!superAdminIdentityKey && normalizeNickname(nickname) === SUPER_ADMIN_NICKNAME) {
    return ROLES.SUPER_ADMIN;
  }
  return existingRole || ROLES.MEMBER;
}

function isAdminRole(role) {
  return role === ROLES.SUPER_ADMIN || role === ROLES.ADMIN;
}

function roleLabel(role) {
  return ROLE_LABELS[role] || ROLE_LABELS.member;
}

module.exports = {
  SUPER_ADMIN_NICKNAME,
  ROLES,
  normalizeNickname,
  resolveRole,
  isAdminRole,
  roleLabel,
};
