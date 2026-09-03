function updateNoticeBadge(count) {
  if (typeof wx === "undefined") return;
  const unread = Math.max(0, Number(count || 0));
  if (unread > 0 && wx.setTabBarBadge) {
    wx.setTabBarBadge({
      index: 4,
      text: unread > 99 ? "99+" : String(unread),
      fail() {},
    });
  } else if (wx.removeTabBarBadge) {
    wx.removeTabBarBadge({ index: 4, fail() {} });
  }
}

module.exports = { updateNoticeBadge };
