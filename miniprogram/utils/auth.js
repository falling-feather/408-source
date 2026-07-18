const store = require("../services/backend");
const { isAdminRole } = require("../config/auth");

async function getViewer(options) {
  const config = options || {};
  const cachedUser = store.getCurrentUser();
  if (cachedUser && !config.force) {
    store.sync({ maxAgeMs: 15000 }).catch((error) => {
      console.warn("后台数据同步失败", error);
    });
    return cachedUser;
  }
  try {
    await store.sync(config.force ? { force: true } : { maxAgeMs: 15000 });
  } catch (error) {
    console.warn("访客数据同步失败", error);
  }
  return store.getCurrentUser();
}

function showLoginGate() {
  return new Promise((resolve) => {
    wx.showModal({
      title: "登录后继续",
      content: "你可以先浏览实验室公开内容。参与、打卡、提交材料和管理操作需要完成微信身份绑定。",
      confirmText: "去登录",
      cancelText: "继续浏览",
      success(result) {
        if (result.confirm) {
          wx.navigateTo({ url: "/pages/login/index" });
        }
        resolve(null);
      },
      fail() {
        resolve(null);
      },
    });
  });
}

async function requireUser() {
  const user = await getViewer();
  if (user) return user;
  return showLoginGate();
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
  getViewer,
  requireUser,
  requireAdmin,
};
