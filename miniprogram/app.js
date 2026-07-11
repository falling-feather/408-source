const store = require("./services/backend");

App({
  onLaunch() {
    store.init().catch((error) => {
      console.error("云后端初始化失败", error);
    });
  },
});
