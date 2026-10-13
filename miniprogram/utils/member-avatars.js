const store = require("../services/backend");

function sourceFor(item, idKey) {
  const id = item[idKey];
  return store.getUser(id) || { id, avatarUrl: item.avatarUrl || item.userAvatarUrl || "", updatedAt: item.updatedAt || "" };
}

async function loadMemberAvatars(page, listKey, idKey) {
  const userIdKey = idKey || "id";
  const items = page.data[listKey] || [];
  const users = items.map((item) => sourceFor(item, userIdKey));
  page.avatarListVersions = page.avatarListVersions || {};
  const version = (page.avatarListVersions[listKey] || 0) + 1;
  page.avatarListVersions[listKey] = version;
  page.setData({ [listKey]: items.map((item, index) => Object.assign({}, item, {
    avatarDisplayUrl: store.getCachedAvatarUrl(users[index].avatarUrl, users[index].updatedAt),
    displayPet: users[index].displayPet || null,
  })) });
  const urls = await store.resolveAvatarUrls(users);
  if (page.avatarListVersions[listKey] !== version) return;
  page.setData({ [listKey]: page.data[listKey].map((item) => Object.assign({}, item, {
    avatarDisplayUrl: urls[item[userIdKey]] || "",
  })) });
}

async function refreshMemberAvatar(page, listKey, userId, idKey) {
  const userIdKey = idKey || "id";
  const item = (page.data[listKey] || []).find((entry) => entry[userIdKey] === userId);
  if (!item) return;
  const user = sourceFor(item, userIdKey);
  const failureKey = `${listKey}:${user.id}:${user.avatarUrl}:${user.updatedAt}`;
  page.avatarFailures = page.avatarFailures || {};
  // 同一文件在本页只自动重取一次，文件确已丢失时退回昵称，避免反复请求。
  const retry = !page.avatarFailures[failureKey];
  page.avatarFailures[failureKey] = true;
  const url = retry ? await store.refreshAvatarUrl(user.avatarUrl, user.updatedAt) : "";
  page.setData({ [listKey]: (page.data[listKey] || []).map((entry) => entry[userIdKey] === userId
    ? Object.assign({}, entry, { avatarDisplayUrl: url }) : entry) });
}

module.exports = { loadMemberAvatars, refreshMemberAvatar };
