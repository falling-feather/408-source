const store = require("../services/backend");
const { isAdminRole } = require("../config/auth");

async function requireUser() {
  try {
    await store.sync();
  } catch (error) {
    wx.showToast({ title: error.message, icon: "none" });
    return null;
  }
  const user = store.getCurrentUser();
  if (!user) {
    wx.reLaunch({ url: "/pages/login/index" });
    return null;
  }
  return user;
}

async function requireAdmin() {
  const user = await requireUser();
  if (!user) return null;
  if (!isAdminRole(user.role)) {
    wx.showToast({ title: "仅管理员可操作", icon: "none" });
    return null;
  }
  return user;
}

module.exports = {
  requireUser,
  requireAdmin,
};
