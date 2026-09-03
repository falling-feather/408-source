const store = require("../services/backend");
const { isAdminRole } = require("../config/auth");

async function getViewer(options) {
  const config = options || {};
  try {
    // 短时间切换 Tab 复用刚取得的签名快照；所有写操作仍会立即替换本地状态。
    await store.sync(config.force ? { force: true } : { maxAgeMs: 15000 });
  } catch (error) {
    console.warn("访客数据同步失败", error);
    // 无法向云端核验当前微信身份时，不继续展示磁盘中可能属于上一微信账号的私有快照。
    if (store.fallbackToPublicSnapshot) store.fallbackToPublicSnapshot();
    return null;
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
  if (user && (!user.status || user.status === "active")) return user;
  if (user) {
    const messages = {
      pending: "成员申请正在等待管理员审核。审核通过前仍可浏览公开内容。",
      suspended: "当前成员身份已暂停，请联系管理员。",
      archived: "当前成员身份已归档，请联系管理员恢复。",
    };
    wx.showModal({
      title: user.status === "pending" ? "等待成员审核" : "当前账号不可操作",
      content: messages[user.status] || "当前成员身份不可操作，请联系管理员。",
      showCancel: false,
    });
    return null;
  }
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
