const db = wx.cloud.database();
const rm = wx.getRecorderManager();
const player = wx.createInnerAudioContext();

Page({
  data: {
    // --- 核心标识 ---
    taskId: '',
    classId: '',
    category: '',
    limitMinutes: 20,
    _itemBounds: [],
    // --- 作业清单 (支持拖拽) ---
    taskList: [{ text: '', done: false, points: 1, proofs: [] }],
    draggingIndex: -1,

    // --- 语音嘱托 ---
    voiceList: [],
    isRecording: false,
    showVoiceModal: false,
    nowPlayingVoice: '',
    recordStartTime: 0,

    // --- 媒体附件 ---
    mediaList: [],

    // --- 模板库 ---
    showTemplate: false,
    templates: [],

    // --- 班级选择 ---
    showClassSelector: false,
    selectedClassIds: [],

    // --- 状态控制 ---
    isProcessing: false
  },

  // 💡 1. 补全：进入页面时抓取所有班级
  onLoad: async function(options) {
    this.initRecorderCore(); 
    wx.showLoading({ title: '加载班级列表...' });
    
    try {
      const res = await wx.cloud.callFunction({ name: 'tutorAction', data: { action: 'getMyStatus' } });
      console.log("=== [DEBUG] 发布页获取身份结果 ===", res.result);
      
      if (res.result && res.result.hasBinding) {
        const allReadyClasses = [];
        if (res.result.createdClass) allReadyClasses.push(res.result.createdClass);
        if (res.result.joinedClasses) allReadyClasses.push(...res.result.joinedClasses);

        console.log("=== [DEBUG] 最终汇总的可发布班级 ===", allReadyClasses);

        this.setData({ 
          managedClasses: allReadyClasses // 💡 统一变量名为 managedClasses，必须对应 WXML
        });
      } else {
        console.warn("=== [DEBUG] 该用户没有任何绑定记录 ===");
      }
    } catch (e) {
      console.error("=== [DEBUG] onLoad 报错 ===", e);
    }

    if (options.id) {
      this.setData({ taskId: options.id });
      this.loadTask(options.id);
    }
    this.loadTemplates();
    wx.hideLoading();
  },


  // 1. 初始化录音核心与权限
  initRecorderCore() {
    rm.onStart(() => { console.log("教师端录音启动"); });
    rm.onStop((res) => {
      if (res.fileSize > 0) {
        const newVoice = {
          url: res.tempFilePath,
          duration: Math.ceil(res.duration / 1000),
          isTemp: true
        };
        this.setData({ 
          voiceList: [...this.data.voiceList, newVoice],
          showVoiceModal: false 
        });
        wx.showToast({ title: '嘱托已录入', icon: 'success' });
      }
      this.setData({ isRecording: false });
    });
    rm.onError((err) => { 
      console.error(err);
      this.setData({ isRecording: false }); 
    });
  },

  async ensureRecordPermission() {
    return new Promise((resolve) => {
      wx.getSetting({
        success: (res) => {
          if (res.authSetting['scope.record']) resolve(true);
          else {
            wx.authorize({
              scope: 'scope.record',
              success: () => resolve(true),
              fail: () => {
                wx.showModal({ 
                  title: '需要麦克风权限', 
                  content: '请在设置中开启，否则无法录制语音嘱托', 
                  success: (res) => { if (res.confirm) wx.openSetting(); } 
                });
                resolve(false);
              }
            });
          }
        }
      });
    });
  },

  // 💡 全量替换：打开录音弹窗（修复按钮状态粘连）
  async openVoiceModal() {
    // 1. 💡 核心修复：打开弹窗第一件事，强制重置录音状态为 false
    this.setData({ 
      isRecording: false,
      showVoiceModal: true 
    });

    // 2. 权限校验
    const hasAuth = await this.ensureRecordPermission().catch(() => false);
    if (!hasAuth) {
      this.setData({ showVoiceModal: false });
    }
  },

  // 💡 全量替换：关闭录音弹窗
  closeVoiceModal() { 
    if (this.data.isRecording) rm.stop(); // 物理停止录音
    this.setData({ 
      showVoiceModal: false, 
      isRecording: false // 确保状态归零
    }); 
  },

  handleStartRecord() {
    wx.vibrateShort({ type: 'medium' });
    this.recordStartTime = Date.now();
    this.setData({ isRecording: true });
    rm.start({ duration: 60000, sampleRate: 16000, numberOfChannels: 1, encodeBitRate: 48000, format: 'mp3' });
  },

  handleEndRecord() {
    if (Date.now() - this.recordStartTime < 800) {
      rm.stop();
      wx.showToast({ title: '录制时间太短', icon: 'none' });
    } else {
      rm.stop();
    }
  },

  playVoice(e) {
    const url = e.currentTarget.dataset.url;
    if (this.data.nowPlayingVoice === url) {
      player.stop(); this.setData({ nowPlayingVoice: '' }); return;
    }
    this.setData({ nowPlayingVoice: url });
    player.stop(); player.src = url; player.play();
    player.onEnded(() => { this.setData({ nowPlayingVoice: '' }); });
  },

  deleteVoice(e) {
    let list = this.data.voiceList;
    list.splice(e.currentTarget.dataset.index, 1);
    this.setData({ voiceList: list });
  },

  // 2. 班级专用模板系统
  loadTemplates() {
    // 自动判定当前是家长端编辑还是教师端编辑
    const isClassMode = this.route.indexOf('task-edit-class') > -1;
    const queryType = isClassMode ? 'class' : 'family';
    
    console.log("=== [诊断] 开始加载模板，类型:", queryType);

    db.collection('tutor_templates')
      .where({ 
        type: queryType // 💡 物理过滤，匹配索引
      })
      .orderBy('createTime', 'desc')
      .get()
      .then(res => {
        this.setData({ templates: res.data });
      })
      .catch(err => {
        console.error("加载模板失败:", err);
      });
  },

  async saveAsTemplate() {
    const { category, taskList, voiceList, mediaList } = this.data;
    if (!category) return wx.showToast({ title: '先填写项目名', icon: 'none' });
    wx.showLoading({ title: '保存中' });
    try {
      await db.collection('tutor_templates').add({
        data: { 
          name: category + '(常用)', 
          type: 'class', 
          category, 
          items: taskList, 
          voiceList, 
          mediaList, 
          createTime: db.serverDate() 
        }
      });
      wx.hideLoading();
      this.loadTemplates(); 
      wx.showToast({ title: '已存入模板库' });
    } catch (e) { wx.hideLoading(); }
  },

  openTemplateModal() { this.setData({ showTemplate: true }); this.loadTemplates(); },
  closeTemplateModal() { this.setData({ showTemplate: false }); },
  applyTemplate(e) {
    const item = e.currentTarget.dataset.item;
    this.setData({ 
      category: item.category, 
      taskList: JSON.parse(JSON.stringify(item.items)), 
      voiceList: item.voiceList || [], 
      mediaList: this.normalizeMedia(item.mediaList), 
      showTemplate: false 
    });
  },

  // 3. 作业明细行与拖拽排序逻辑
  addTaskItem() { 
    this.setData({ taskList: [...this.data.taskList, { text: '', done: false, points: 1, proofs: [] }] }); 
  },

  removeTaskRow(e) { 
    let list = this.data.taskList; 
    if (list.length > 1) { 
      list.splice(e.currentTarget.dataset.index, 1); 
      this.setData({ taskList: list }); 
    } 
  },

  onInputTask(e) { 
    let list = this.data.taskList; 
    list[e.currentTarget.dataset.index].text = e.detail.value; 
    this.setData({ taskList: list }); 
  },

  onInputPoints(e) { 
    let list = this.data.taskList; 
    list[e.currentTarget.dataset.index].points = e.detail.value; 
    this.setData({ taskList: list }); 
  },

  dragStart(e) {
    const index = e.currentTarget.dataset.index;
    this.setData({ draggingIndex: index });
    wx.vibrateShort({ type: 'medium' });

    // 💡 启动拖拽时，一次性计算所有行的高度区间
    const query = wx.createSelectorQuery();
    query.selectAll('.task-in-row').boundingClientRect((rects) => {
      this._itemBounds = rects.map(r => ({
        top: r.top,
        bottom: r.bottom
      }));
    }).exec();
  },

  dragMove(e) {
    const touchY = e.touches[0].clientY;
    const dragIndex = this.data.draggingIndex;

    // 💡 直接在内存中比对坐标，不调用 API，性能极高
    const targetIndex = this._itemBounds.findIndex((bound, idx) => {
      return touchY > bound.top && touchY < bound.bottom && idx !== dragIndex;
    });

    if (targetIndex !== -1) {
      let list = this.data.taskList;
      // 交换位置
      const temp = list[dragIndex];
      list[dragIndex] = list[targetIndex];
      list[targetIndex] = temp;
      
      this.setData({ 
        taskList: list, 
        draggingIndex: targetIndex 
      });
    }
  },

  dragEnd() {
    this.setData({ draggingIndex: -1 });
    this._itemBounds = [];
  },

  dragEnd() { this.setData({ draggingIndex: -1 }); },

  // 4. 多媒体上传 (保持 3006 端口 & 自建服务器地址)
  detectType(url) {
    if (!url) return 'image';
    const link = url.toLowerCase();
    if (link.indexOf('.mp4') !== -1 || link.indexOf('.mov') !== -1) return 'video';
    return 'image';
  },

  normalizeMedia(list) {
    if (!list || !Array.isArray(list)) return [];
    return list.map(item => {
      if (typeof item === 'string') return { url: item, type: this.detectType(item) };
      return item;
    });
  },

  chooseMedia() { 
    wx.chooseMedia({ 
      count: 9 - this.data.mediaList.length, 
      success: (res) => { 
        const newF = res.tempFiles.map(f => ({ 
          url: f.tempFilePath, 
          type: (f.fileType === 'video' || res.type === 'video') ? 'video' : 'image' 
        })); 
        this.setData({ mediaList: [...this.data.mediaList, ...newF] }); 
      } 
    }); 
  },

  clearMedia(e) { 
    let list = this.data.mediaList; 
    list.splice(e.currentTarget.dataset.index, 1); 
    this.setData({ mediaList: list }); 
  },

  handleMediaTap(e) { 
    const { url, type } = e.currentTarget.dataset; 
    if (type === 'video') wx.previewMedia({ sources: [{ url, type: 'video' }] }); 
    else wx.previewImage({ current: url, urls: [url] }); 
  },

  async up(filePath) {
    try {
      const cloudPath = `uploads/${Date.now()}_${Math.random().toString(36).slice(2)}.${filePath.split('.').pop()}`;
      const res = await wx.cloud.uploadFile({
        cloudPath: cloudPath,
        filePath: filePath,
      });
      return { url: res.fileID };
    } catch (err) {
      console.error('上传失败', err);
      throw err;
    }
  },

  // 5. 修改加载逻辑
  async loadTask(id) {
    wx.showLoading({ title: '正在同步' });
    try {
      const res = await db.collection('tutor_tasks').doc(id).get();
      const d = res.data;
      this.setData({ 
        category: d.category, 
        limitMinutes: d.limitMinutes,
        voiceList: d.voiceList, 
        mediaList: this.normalizeMedia(d.mediaList), 
        taskList: d.items.map(i => ({ ...i, points: i.points.toString() })),
        classId: d.classId // 确保 classId 存在
      });
    } catch(e) { console.error(e); }
    wx.hideLoading();
  },

  // 6. 核心提交：发布全班作业
  // 💡 1. 第一步：点击底部的“发布全班统一作业”
  // 💡 替换原本的 submitTask
  async submitTask() {
    const { taskId, category, taskList, managedClasses } = this.data;
    
    if (!category) return wx.showToast({ title: '请填写项目名', icon: 'none' });
    if (taskList.length === 0 || !taskList[0].text) return wx.showToast({ title: '请填写作业内容', icon: 'none' });

    // 💡 判断：如果是修改已有的作业
    if (taskId) {
      this.handleUpdateExisting(); // 执行全批次更新函数
      return;
    }

    // 如果是新作业，弹出多选框分发
    if (!managedClasses || managedClasses.length === 0) {
      return wx.showToast({ title: '未找到可发布班级', icon: 'none' });
    }

    this.setData({ 
      showClassSelector: true,
      selectedClassIds: [] 
    });
  },
  // 💡 新增：全批次同步修改函数
  async handleUpdateExisting() {
    const { taskId, category, taskList, voiceList, mediaList, limitMinutes } = this.data;
    
    if (!category) return wx.showToast({ title: '请填写项目名', icon: 'none' });

    this.setData({ isProcessing: true });
    wx.showLoading({ title: '同步修改中...', mask: true });

    try {
      // 1. 安全检测：检查文本内容
      const allText = category + taskList.map(i => i.text).join('');
      const checkRes = await wx.cloud.callFunction({ name: 'securityCheck', data: { content: allText } });
      if (!checkRes.result.success) {
        wx.hideLoading();
        this.setData({ isProcessing: false });
        return wx.showModal({ title: '提示', content: '内容违规', showCancel: false });
      }

      // 2. 💡 完整处理语音上传：遍历 voiceList，上传临时文件
      const finalVoices = [];
      for (let v of voiceList) {
        // 如果 url 包含 tmp 或 wxfile，说明是新录制的临时文件，需要上传
        if (v.url.indexOf('tmp') !== -1 || v.url.indexOf('wxfile') !== -1) {
          const upRes = await this.up(v.url); // 调用你已有的 up(filePath) 函数
          finalVoices.push({ url: upRes.url, duration: v.duration });
        } else {
          // 如果已经是 cloud:// 开头，说明是旧文件，直接保留
          finalVoices.push(v);
        }
      }

      // 3. 💡 完整处理图片/视频媒体上传
      const finalMedia = [];
      for (let m of mediaList) {
        if (m.url.indexOf('tmp') !== -1 || m.url.indexOf('wxfile') !== -1) {
          const upRes = await this.up(m.url);
          finalMedia.push({ url: upRes.url, type: m.type });
        } else {
          finalMedia.push(m);
        }
      }

      // 4. 获取该作业原本的 batchId (用于批次更新)
      const originRes = await db.collection('tutor_tasks').doc(taskId).get();
      const batchId = originRes.data.batchId;

      // 5. 准备要提交的更新数据
      const postUpdateData = {
        category,
        limitMinutes: Number(limitMinutes),
        voiceList: finalVoices,
        mediaList: finalMedia,
        items: taskList.filter(i => i.text.trim()).map(i => ({
          text: i.text.trim(),
          points: Number(i.points) || 1
        }))
      };

      // 6. 调用云函数执行“合并式更新”，防止擦除学生进度
      const res = await wx.cloud.callFunction({
        name: 'tutorAction',
        data: {
          action: 'updateTask',
          taskId: taskId,
          batchId: batchId,
          updateData: postUpdateData
        }
      });

      if (res.result && res.result.success) {
        wx.showToast({ title: '已同步至全班', icon: 'success' });
        setTimeout(() => wx.navigateBack(), 1500);
      } else {
        wx.showModal({ title: '修改失败', content: res.result.msg, showCancel: false });
      }

    } catch (err) {
      console.error("同步失败:", err);
      wx.showToast({ title: '系统忙，请重试', icon: 'none' });
    } finally {
      this.setData({ isProcessing: false });
      wx.hideLoading();
    }
  },

  /**
   * 处理班级多选框变化事件
   * @param {Object} e - 事件对象，包含用户选择的班级ID数组
   * @param {string[]} e.detail.value - 用户选中的班级ID数组
   */
  onClassSelectChange(e) {
    // e.detail.value 是选中的 classId 数组
    this.setData({
      selectedClassIds: e.detail.value
    });
  },
  // 💡 2. 第二步：在弹窗里点击“确认分发”触发
  // 💡 1. 彻底替换：确认分发逻辑（加入 batchId 逻辑）
  async confirmPublish() {
    const { selectedClassIds, category, taskList, voiceList, mediaList, limitMinutes } = this.data;
    if (!selectedClassIds || selectedClassIds.length === 0) return wx.showToast({ title: '请勾选班级', icon: 'none' });

    this.setData({ isProcessing: true });
    wx.showLoading({ title: '多班发布中...', mask: true });

    // 💡 关键：生成本批次唯一的 ID，用于以后合并显示和同步修改
    const batchId = 'batch_' + Date.now() + Math.random().toString(36).substring(2, 6);

    try {
      // (1) 安全检测、语音图片上传逻辑保持不动...
      const allText = category + taskList.map(i => i.text).join('');
      const checkRes = await wx.cloud.callFunction({ name: 'securityCheck', data: { content: allText } });
      if (!checkRes.result.success) { wx.hideLoading(); this.setData({ isProcessing: false }); return wx.showModal({ title: '提示', content: '内容违规', showCancel: false }); }

      const finalVoices = [];
      for (let v of voiceList) {
        if (v.isTemp) { const upR = await this.up(v.url); finalVoices.push({ url: upR.url, duration: v.duration }); } 
        else { finalVoices.push(v); }
      }
      const finalMedia = [];
      for (let m of mediaList) {
        if (m.url.includes('tmp') || m.url.includes('wxfile')) { const upR = await this.up(m.url); finalMedia.push({ url: upR.url, type: m.type }); } 
        else { finalMedia.push(m); }
      }

      // (2) 💡 循环发布：每一条都带上相同的 batchId
      const promises = selectedClassIds.map(cid => {
        return db.collection('tutor_tasks').add({
          data: {
            batchId: batchId, // 批次标签
            classId: cid, 
            type: 'class', 
            category, 
            limitMinutes: Number(limitMinutes),
            voiceList: finalVoices, 
            mediaList: finalMedia,
            items: taskList.filter(i => i.text.trim()).map(i => ({ ...i, points: Number(i.points) || 1, proofs: [] })),
            createTime: db.serverDate(),
            lastUpdateTime: db.serverDate()
          }
        });
      });

      await Promise.all(promises);
      wx.hideLoading();
      wx.showToast({ title: '分发成功', icon: 'success' });
      this.setData({ showClassSelector: false });
      setTimeout(() => wx.navigateBack(), 1500);

    } catch (e) { 
      wx.hideLoading(); 
      this.setData({ isProcessing: false }); 
      console.error(e);
    }
  },

  // 4. 关闭弹窗
  closeClassSelector() {
    this.setData({ showClassSelector: false });
  },

  // 5. 阻止冒泡
  stopBubble() {},

  // 💡 辅助：勾选框改变触发
  onClassSelect(e) {
    // e.detail.value 是选中的 classId 数组
    this.setData({ selectedClassIds: e.detail.value });
  },
  /**
 * 处理班级选择变化事件
 * @param {Object} e - 事件对象，包含用户选择的班级索引值
 * @param {number} e.detail.value - 用户选择的班级在列表中的索引
 */
bindClassChange(e) {
    this.setData({ classIndex: e.detail.value, classId: this.data.classList[e.detail.value]._id });
  },
});