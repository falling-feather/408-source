function rawGetLocation() {
  return new Promise((resolve, reject) => {
    wx.getLocation({
      type: "gcj02",
      isHighAccuracy: true,
      highAccuracyExpireTime: 5000,
      success: resolve,
      fail: reject,
    });
  });
}

function isPermissionDenied(error) {
  const message = String(error && error.errMsg || error && error.message || "");
  return /auth deny|authorize|permission denied|scope\.userLocation/i.test(message);
}

function showSettingsPrompt() {
  return new Promise((resolve) => {
    wx.showModal({
      title: "需要位置权限",
      content: "仅在你主动打卡或读取规则坐标时获取当前位置，请在设置中允许位置权限。",
      confirmText: "前往设置",
      cancelText: "暂不授权",
      success: resolve,
      fail: () => resolve({ confirm: false }),
    });
  });
}

function openSettings() {
  return new Promise((resolve) => {
    wx.openSetting({
      success: resolve,
      fail: () => resolve({ authSetting: {} }),
    });
  });
}

async function getCurrentLocation() {
  try {
    return await rawGetLocation();
  } catch (error) {
    if (!isPermissionDenied(error)) throw error;
    const choice = await showSettingsPrompt();
    if (!choice.confirm) {
      const denied = new Error("未获得位置权限");
      denied.code = "LOCATION_PERMISSION_DENIED";
      throw denied;
    }
    const settings = await openSettings();
    if (!settings.authSetting || !settings.authSetting["scope.userLocation"]) {
      const denied = new Error("请在设置中开启位置权限后重试");
      denied.code = "LOCATION_PERMISSION_DENIED";
      throw denied;
    }
    return rawGetLocation();
  }
}

module.exports = {
  getCurrentLocation,
  isPermissionDenied,
};
