Component({
  properties: {
    pet: { type: Object, value: null },
    action: { type: String, value: "idle" },
    size: { type: Number, value: 80 },
  },
  data: { source: "", frames: 8, frameWidth: 80, stripWidth: 640, duration: 1120, paused: false },
  observers: {
    "pet, action, size": function(pet, action, size) {
      if (!pet || !pet.sprite || !pet.sprite.basePath) { this.setData({ source: "" }); return; }
      const durations = pet.sprite.durations || { idle: 1120, happy: 800, eat: 1120, sleep: 1600, walk: 800 };
      const selected = Object.prototype.hasOwnProperty.call(durations, action) ? action : "idle";
      const frames = Math.max(1, Number(pet.sprite.frames || 8));
      const frameWidth = Math.max(24, Math.min(320, Number(size || 80)));
      this.setData({ source: `${pet.sprite.basePath}/${selected}.png`, frames, frameWidth,
        stripWidth: frameWidth * frames, duration: durations[selected] || 1120 });
    },
  },
  pageLifetimes: {
    show() { this.setData({ paused: false }); },
    hide() { this.setData({ paused: true }); },
  },
});
