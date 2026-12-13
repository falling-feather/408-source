const crypto = require("crypto");
const { DomainError } = require("./domain-error");
const catalog = require("./pets-catalog.json");
const PET_SCHEMA_VERSION = 1;
const clone = value => JSON.parse(JSON.stringify(value));
const now = () => new Date().toISOString();
const id = prefix => `${prefix}-${crypto.randomBytes(10).toString("hex")}`;

function normalizeState(state) {
  for (const key of ["pets", "petProfiles", "petTransactions"]) {
    state[key] = Array.isArray(state[key]) ? state[key] : [];
  }
  return state;
}

function getProfile(state, userId, create) {
  let profile = state.petProfiles.find(item => item.userId === userId);
  if (!profile && create) {
    profile = { userId, displayPetId: "", displayEnabled: true, starterClaimed: false, createdAt: now() };
    state.petProfiles.push(profile);
  }
  return profile || { displayPetId: "", displayEnabled: true, starterClaimed: false };
}

function describePet(pet, privateDetails) {
  const species = catalog.species.find(item => item.id === pet.speciesId);
  if (!species) throw new DomainError("PET_SPECIES_UNAVAILABLE", "宠物形象暂不可用，请联系管理员");
  const experience = Number(pet.experience || 0);
  const index = catalog.levels.filter(value => value <= experience).length - 1;
  const level = Math.min(catalog.levels.length, Math.max(1, index + 1));
  const result = { speciesId: species.id, name: pet.nickname || species.name, rarity: species.rarity,
    level, sprite: clone(species.sprite), appearance: clone(pet.appearance || { skinId: "default", outfitIds: [] }) };
  if (privateDetails) {
    const levelStart = catalog.levels[level - 1];
    const nextLevelAt = catalog.levels[level] || 0;
    Object.assign(result, { id: pet.id, experience, fragments: Number(pet.fragments || 0), nextLevelAt,
      progressPercent: nextLevelAt ? Math.min(100, Math.floor((experience - levelStart) / (nextLevelAt - levelStart) * 100)) : 100 });
  }
  return result;
}

function getDisplayPet(state, userId) {
  const profile = getProfile(state, userId);
  if (profile.displayEnabled === false || !profile.displayPetId) return null;
  const pet = state.pets.find(item => item.id === profile.displayPetId && item.userId === userId);
  return pet ? describePet(pet, false) : null;
}

function wallet(state, userId, earnings) {
  const spent = { points: 0, minutes: 0 };
  state.petTransactions.forEach(item => {
    if (item.userId !== userId || !Object.prototype.hasOwnProperty.call(spent, item.currency)) return;
    if (!Number.isFinite(item.amount) || item.amount < 0) {
      throw new DomainError("PET_WALLET_INVALID", "消费记录异常，请联系管理员核对");
    }
    spent[item.currency] += item.amount;
  });
  const available = {}, debt = {};
  for (const currency of Object.keys(spent)) {
    available[currency] = Math.max(0, earnings[currency] - spent[currency]);
    debt[currency] = Math.max(0, spent[currency] - earnings[currency]);
  }
  return { historical: earnings, spent, available, debt };
}

function getState(state, user, earnings, supportsPools = true) {
  const visibleCatalog = clone(catalog);
  if (!supportsPools) {
    const starterPool = catalog.draw.pools.find(pool => pool.id === catalog.draw.defaultPoolId);
    visibleCatalog.species = starterPool.entries.map(entry => Object.assign({},
      clone(catalog.species.find(species => species.id === entry.speciesId)), { weight: entry.weight }));
    delete visibleCatalog.draw.pools;
    delete visibleCatalog.draw.defaultPoolId;
  }
  const visibleSpecies = new Set(visibleCatalog.species.map(species => species.id));
  return { catalog: visibleCatalog, wallet: wallet(state, user.id, earnings),
    profile: clone(getProfile(state, user.id)),
    pets: state.pets.filter(item => item.userId === user.id && visibleSpecies.has(item.speciesId)).map(item => describePet(item, true)) };
}

function acquire(state, userId, speciesId) {
  let pet = state.pets.find(item => item.userId === userId && item.speciesId === speciesId);
  const duplicate = Boolean(pet);
  if (pet) pet.fragments = Number(pet.fragments || 0) + catalog.draw.duplicateFragments;
  else {
    pet = { id: id("pet"), userId, speciesId, experience: 0, fragments: 0,
      appearance: { skinId: "default", outfitIds: [] }, acquiredAt: now() };
    state.pets.push(pet);
  }
  const profile = getProfile(state, userId, true);
  if (!profile.displayPetId) profile.displayPetId = pet.id;
  return { petId: pet.id, speciesId, duplicate, fragmentsAdded: duplicate ? catalog.draw.duplicateFragments : 0 };
}

function claimStarter(state, user) {
  const profile = getProfile(state, user.id, true);
  if (profile.starterClaimed) throw new DomainError("STARTER_ALREADY_CLAIMED", "已经领取过初始伙伴");
  const result = acquire(state, user.id, catalog.starterSpeciesId);
  profile.starterClaimed = true;
  profile.updatedAt = now();
  return result;
}

function charge(state, userId, currency, amount, purpose, earnings, petId) {
  if (!["points", "minutes"].includes(currency)) throw new DomainError("INVALID_CURRENCY", "请选择积分或打卡分钟");
  const balance = wallet(state, userId, earnings);
  if (balance.available[currency] < amount) {
    throw new DomainError("INSUFFICIENT_PET_BALANCE", `可用${currency === "points" ? "积分" : "打卡分钟"}不足`);
  }
  const transaction = { id: id("pet-spend"), userId, currency, amount, purpose, petId: petId || "", createdAt: now() };
  state.petTransactions.push(transaction);
  return transaction;
}

function pickSpecies(pool, ticket) {
  let edge = 0;
  for (const entry of pool.entries) {
    edge += entry.weight;
    if (ticket < edge) return entry.speciesId;
  }
  throw new DomainError("PET_CATALOG_INVALID", "宠物抽奖配置异常");
}

function requireCurrentTerms(payload, currency, cost, experience) {
  const terms = payload.terms;
  if (!terms || terms.currency !== currency || terms.cost !== cost ||
      (experience !== undefined && terms.experience !== experience)) {
    throw new DomainError("PET_RULES_CHANGED", "宠物数值已更新，请重新打开最新页面并确认后操作");
  }
}

function draw(state, user, payload, earnings) {
  if (!catalog.features.draw) throw new DomainError("FEATURE_DISABLED", "宠物抽奖暂未开放");
  const currency = String(payload.currency || "");
  if (!Object.prototype.hasOwnProperty.call(catalog.draw.costs, currency)) {
    throw new DomainError("INVALID_CURRENCY", "请选择积分或打卡分钟");
  }
  requireCurrentTerms(payload, currency, catalog.draw.costs[currency]);
  const legacy = !Object.prototype.hasOwnProperty.call(payload, "poolId") &&
    !Object.prototype.hasOwnProperty.call(payload.terms, "poolId") &&
    !Object.prototype.hasOwnProperty.call(payload.terms, "catalogVersion");
  const pool = catalog.draw.pools.find(item => item.id === (legacy ? catalog.draw.defaultPoolId : payload.poolId));
  if (!pool || (!legacy && (payload.terms.poolId !== pool.id || payload.terms.catalogVersion !== catalog.version))) {
    throw new DomainError("PET_RULES_CHANGED", "卡池已更新，请重新选择并确认后抽取");
  }
  const speciesId = pickSpecies(pool, crypto.randomInt(pool.entries.reduce((sum, entry) => sum + entry.weight, 0)));
  const transaction = charge(state, user.id, currency, catalog.draw.costs[currency], "draw", earnings);
  const result = acquire(state, user.id, speciesId);
  transaction.poolId = pool.id;
  transaction.poolName = pool.name;
  transaction.catalogVersion = catalog.version;
  transaction.petId = result.petId;
  transaction.speciesId = speciesId;
  transaction.duplicate = result.duplicate;
  return Object.assign(result, { transactionId: transaction.id, poolId: pool.id });
}

function requireOwnedPet(state, user, petId) {
  const pet = state.pets.find(item => item.id === String(petId || ""));
  if (!pet || pet.userId !== user.id) throw new DomainError("FORBIDDEN", "只能操作自己拥有的宠物");
  return pet;
}

function care(state, user, payload, earnings) {
  if (!catalog.features.care) throw new DomainError("FEATURE_DISABLED", "宠物养成暂未开放");
  const pet = requireOwnedPet(state, user, payload.petId);
  const action = catalog.actions.find(item => item.id === payload.action);
  if (!action) throw new DomainError("INVALID_PET_ACTION", "不支持该培养动作");
  requireCurrentTerms(payload, action.currency, action.cost, action.experience);
  if (Number(pet.experience || 0) >= catalog.levels[catalog.levels.length - 1]) {
    throw new DomainError("PET_LEVEL_MAX", "宠物已达到当前最高等级");
  }
  if (action.currency === "fragments") {
    if (Number(pet.fragments || 0) < action.cost) throw new DomainError("INSUFFICIENT_PET_BALANCE", "同种宠物碎片不足");
    pet.fragments -= action.cost;
    state.petTransactions.push({ id: id("pet-spend"), userId: user.id, currency: "fragments",
      amount: action.cost, purpose: action.id, petId: pet.id, speciesId: pet.speciesId, createdAt: now() });
  } else charge(state, user.id, action.currency, action.cost, action.id, earnings, pet.id);
  pet.experience = Math.min(catalog.levels[catalog.levels.length - 1], Number(pet.experience || 0) + action.experience);
  pet.updatedAt = now();
  return { petId: pet.id, animation: action.animation, pet: describePet(pet, true) };
}

function setDisplay(state, user, payload) {
  if (typeof payload.enabled !== "boolean") throw new DomainError("VALIDATION_ERROR", "请选择是否展示宠物");
  if (payload.enabled || payload.petId) requireOwnedPet(state, user, payload.petId);
  const profile = getProfile(state, user.id, true);
  profile.displayEnabled = payload.enabled;
  if (payload.petId) profile.displayPetId = payload.petId;
  profile.updatedAt = now();
  return { displayPet: getDisplayPet(state, user.id) };
}

function transactions(state, user, payload) {
  const offset = Number.isInteger(payload.offset) ? Math.max(0, payload.offset) : 0;
  const limit = Number.isInteger(payload.limit) ? Math.min(100, Math.max(1, payload.limit)) : 20;
  const entries = state.petTransactions.filter(item => item.userId === user.id).slice().reverse();
  return { total: entries.length, offset, limit, entries: clone(entries.slice(offset, offset + limit)) };
}

module.exports = { PET_SCHEMA_VERSION, normalizeState, wallet, getState, getDisplayPet,
  claimStarter, draw, care, setDisplay, transactions, pickSpecies };
