const store = require("../../services/backend");
const { requireUser } = require("../../utils/auth");
const { formatDateTime } = require("../../utils/presenters");
const CURRENCY_LABELS = { points: "积分", minutes: "分钟", fragments: "碎片" };

function poolView(catalog, selectedId) {
  const pools = catalog.draw.pools || [];
  const selectedPool = pools.find(pool => pool.id === selectedId) || pools.find(pool => pool.id === catalog.draw.defaultPoolId);
  if (!selectedPool) throw new Error("卡池暂不可用，请稍后重试");
  const totalWeight = selectedPool.entries.reduce((sum, entry) => sum + entry.weight, 0);
  return { pools, selectedPool, selectedPoolId: selectedPool.id, poolIndex: pools.indexOf(selectedPool),
    species: selectedPool.entries.map(entry => {
      const species = catalog.species.find(item => item.id === entry.speciesId);
      return Object.assign({}, species, { speciesId: entry.speciesId,
        probability: `${Number((entry.weight / totalWeight * 100).toFixed(2))}%` });
    }) };
}

Page({
  data: { petState: null, tab: "care", selectedPetId: "", selectedPet: null, busy: false, confirmingDraw: false,
    loading: true, error: "", drawCurrency: "points", drawCost: 0, drawResult: null, starterSpecies: null,
    petAction: "idle", pools: [], poolIndex: 0, selectedPoolId: "", selectedPool: null,
    species: [], actions: [], history: [], historyTotal: 0, historyLoading: false },

  onLoad(options) { this.unloaded = false; this.setData({ tab: ["draw", "care", "display"].includes(options.tab) ? options.tab : "care" }); },
  async onShow() {
    this.clearPrivateData(true);
    const revision = this.viewerRevision;
    const user = await requireUser();
    if (revision !== this.viewerRevision) return;
    if (!user) { this.setData({ loading: false }); return; }
    await this.load();
  },
  onHide() { if (this.animationTimer) clearTimeout(this.animationTimer); this.animationTimer = null; },
  onUnload() { this.unloaded = true; this.viewerRevision = (this.viewerRevision || 0) + 1; this.onHide(); },

  clearPrivateData(loading) {
    this.viewerRevision = (this.viewerRevision || 0) + 1;
    this.onHide();
    this.setData({ petState: null, selectedPet: null, selectedPetId: "", starterSpecies: null,
      pools: [], selectedPool: null, species: [], actions: [], history: [], historyTotal: 0, historyLoading: false,
      drawResult: null, petAction: "idle", error: "", loading: Boolean(loading) });
  },

  async load() {
    const viewerRevision = this.viewerRevision || 0;
    const loadRevision = this.loadRevision = (this.loadRevision || 0) + 1;
    const isCurrent = () => viewerRevision === (this.viewerRevision || 0) && loadRevision === this.loadRevision;
    this.setData({ loading: true, error: "" });
    try {
      const petState = await store.getPetState();
      if (!isCurrent()) return;
      const selectedPet = petState.pets.find(pet => pet.id === this.data.selectedPetId) ||
        petState.pets.find(pet => pet.id === petState.profile.displayPetId) || petState.pets[0] || null;
      this.setData(Object.assign(poolView(petState.catalog, this.data.selectedPoolId), {
        petState, selectedPet, selectedPetId: selectedPet ? selectedPet.id : "",
        starterSpecies: petState.catalog.species.find(species => species.id === petState.catalog.starterSpeciesId) || null,
        drawCost: petState.catalog.draw.costs[this.data.drawCurrency],
        actions: petState.catalog.actions.map(action => Object.assign({}, action, { costText: `${action.cost} ${CURRENCY_LABELS[action.currency]}` })),
      }));
    } catch (error) {
      if (!isCurrent()) return;
      this.clearPrivateData(false);
      this.setData({ error: error.message });
    } finally { if (isCurrent()) this.setData({ loading: false }); }
  },

  selectTab(event) {
    if (this.data.busy || this.data.confirmingDraw) return;
    this.setData({ tab: event.currentTarget.dataset.tab, drawResult: null });
  },
  selectCurrency(event) {
    if (this.data.busy || this.data.confirmingDraw || !this.data.petState) return;
    const drawCurrency = event.currentTarget.dataset.currency;
    this.setData({ drawCurrency, drawCost: this.data.petState.catalog.draw.costs[drawCurrency] });
  },
  selectPool(event) {
    if (this.data.busy || this.data.confirmingDraw || !this.data.petState) return;
    const pool = this.data.pools[Number(event.detail.value)];
    if (pool) this.setData(Object.assign(poolView(this.data.petState.catalog, pool.id), { drawResult: null }));
  },
  selectPet(event) {
    if (this.data.busy || this.data.confirmingDraw) return;
    const selectedPet = this.data.petState.pets.find(pet => pet.id === event.currentTarget.dataset.id);
    if (selectedPet) this.setData({ selectedPetId: selectedPet.id, selectedPet, petAction: "idle" });
  },
  previewAction(event) { this.setData({ petAction: event.currentTarget.dataset.action }); },

  async perform(operation) {
    if (this.data.busy) return null;
    const viewerRevision = this.viewerRevision || 0;
    this.setData({ busy: true });
    try {
      if (!await requireUser()) return null;
      if (viewerRevision !== (this.viewerRevision || 0)) return null;
      const result = await operation();
      if (viewerRevision !== (this.viewerRevision || 0)) return null;
      await this.load();
      if (viewerRevision !== (this.viewerRevision || 0)) return null;
      if (this.data.history.length) await this.loadHistory();
      return result;
    } catch (error) {
      if (error.code === "PET_RULES_CHANGED" && viewerRevision === (this.viewerRevision || 0)) await this.load();
      if (viewerRevision === (this.viewerRevision || 0)) wx.showToast({ title: error.message, icon: "none" });
      return null;
    } finally { if (!this.unloaded) this.setData({ busy: false }); }
  },

  async claimStarter() {
    const result = await this.perform(() => store.claimStarterPet());
    if (result) {
      const selectedPet = this.data.petState.pets.find(pet => pet.id === result.petId);
      this.setData({ selectedPetId: result.petId, selectedPet });
      wx.showToast({ title: `${selectedPet ? selectedPet.name : "初始伙伴"}来陪你啦`, icon: "success" });
    }
  },
  async drawPet() {
    if (this.data.busy || this.data.confirmingDraw || !this.data.petState) return;
    const viewerRevision = this.viewerRevision || 0;
    const currency = this.data.drawCurrency;
    const poolId = this.data.selectedPoolId;
    const poolName = this.data.selectedPool.name;
    const terms = { poolId, currency, cost: this.data.drawCost, catalogVersion: this.data.petState.catalog.version };
    this.setData({ confirmingDraw: true });
    let confirmed;
    try {
      confirmed = await new Promise(resolve => wx.showModal({
        title: "确认抽取宠物", content: `从「${poolName}」消耗 ${terms.cost} ${CURRENCY_LABELS[currency]}抽取一次，重复宠物转为同种碎片。历史累计保持不变。`,
        confirmText: "开始抽取", success: result => resolve(result.confirm), fail: () => resolve(false),
      }));
    } finally { if (!this.unloaded) this.setData({ confirmingDraw: false }); }
    if (!confirmed) return;
    if (viewerRevision !== (this.viewerRevision || 0)) {
      if (!this.unloaded) wx.showToast({ title: "页面已刷新，请重新确认", icon: "none" });
      return;
    }
    const result = await this.perform(() => store.drawPet(poolId, currency, terms));
    if (result) {
      const species = this.data.petState.catalog.species.find(item => item.id === result.speciesId);
      this.setData({ drawResult: Object.assign({}, species, result), petAction: "happy" });
    }
  },
  async carePet(event) {
    if (!this.data.selectedPet || this.data.busy) return;
    const action = this.data.actions.find(item => item.id === event.currentTarget.dataset.action);
    if (!action) { wx.showToast({ title: "请刷新后选择培养动作", icon: "none" }); return; }
    const terms = { currency: action.currency, cost: action.cost, experience: action.experience };
    const petId = this.data.selectedPetId;
    const result = await this.perform(() => store.careForPet(petId, action.id, terms));
    if (result) {
      this.setData({ petAction: result.animation });
      wx.showToast({ title: "伙伴成长啦", icon: "success" });
      if (this.animationTimer) clearTimeout(this.animationTimer);
      this.animationTimer = setTimeout(() => this.setData({ petAction: "idle" }), 2200);
    }
  },
  async saveDisplay(enabled) {
    if (typeof enabled !== "boolean") return;
    const result = await this.perform(() => store.setPetDisplay(this.data.selectedPetId, enabled));
    if (result) wx.showToast({ title: enabled ? "已设置展示伙伴" : "已隐藏展示伙伴", icon: "success" });
  },
  showSelectedPet() { return this.saveDisplay(true); },
  hidePet() { return this.saveDisplay(false); },

  async loadHistory(append) {
    if (this.data.historyLoading) return;
    const viewerRevision = this.viewerRevision || 0;
    this.setData({ historyLoading: true });
    try {
      const result = await store.getPetTransactions({ offset: append ? this.data.history.length : 0, limit: 20 });
      if (viewerRevision !== (this.viewerRevision || 0)) return;
      const labels = { draw: "宠物抽奖", feed: "喂食", train: "陪伴训练", fragment: "碎片训练" };
      const entries = result.entries.map(entry => Object.assign({}, entry, {
        label: entry.purpose === "draw" && entry.poolName ? `${entry.poolName} · 宠物抽奖` : labels[entry.purpose] || entry.purpose,
        timeText: formatDateTime(entry.createdAt),
        costText: `${entry.amount} ${CURRENCY_LABELS[entry.currency] || entry.currency}`,
      }));
      this.setData({ history: (append ? this.data.history : []).concat(entries), historyTotal: result.total });
    } catch (error) {
      if (viewerRevision === (this.viewerRevision || 0)) wx.showToast({ title: error.message, icon: "none" });
    } finally { if (viewerRevision === (this.viewerRevision || 0)) this.setData({ historyLoading: false }); }
  },
  refreshHistory() { return this.loadHistory(false); },
  loadMoreHistory() { return this.loadHistory(true); },
});
