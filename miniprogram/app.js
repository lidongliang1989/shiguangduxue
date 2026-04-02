App({
  onLaunch: function () {
    if (!wx.cloud) {
      console.error('基础库版本过低，无法使用云开发');
    } else {
      wx.cloud.init({
        // 核心：确保这里只有环境 ID 字符串，没有任何空格
        env: 'cloud1-8gc6wxi8302e19fd', 
        traceUser: false, // 个人开发建议先关掉 traceUser，减少初始化耗时
      });
    }
  }
});