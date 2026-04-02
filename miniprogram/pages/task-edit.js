const db = wx.cloud.database();
const rm = wx.getRecorderManager();
const player = wx.createInnerAudioContext();

Page({
  data: {
    taskId: '',
    category: '', 
    voiceList: [],      
    limitMinutes: 20,   
    mediaList: [],      
    taskList: [{ text: '', done: false, points: 1 }], 
    isRecording: false, 
    showTemplate: false,
    showVoiceModal: false, 
    templates: [],
    _itemBounds: [],
    nowPlayingVoice: '',
    draggingIndex: -1
  },
  // task-edit.js

  // 检查并申请录音权限
  async ensureRecordPermission() {
    return new Promise((resolve, reject) => {
      wx.getSetting({
        success: (res) => {
          if (res.authSetting['scope.record']) {
            resolve(true); // 已经有权限了
          } else {
            // 没有权限，发起授权申请
            wx.authorize({
              scope: 'scope.record',
              success: () => resolve(true),
              fail: () => {
                // 用户拒绝了授权
                wx.showModal({
                  title: '需要录音权限',
                  content: '请在设置中开启麦克风权限，否则无法录制嘱托语音',
                  confirmText: '去开启',
                  success: (res) => {
                    if (res.confirm) wx.openSetting();
                  }
                });
                reject(false);
              }
            });
          }
        }
      });
    });
  },
  onLoad(options) {
    this.initRecorderCore(); 
    if (options.id) {
      this.setData({ taskId: options.id });
      this.loadTask(options.id);
    }
    this.loadTemplates();
  },

  detectType(url) {
    if (!url) return 'image';
    const link = url.toLowerCase();
    if (link.indexOf('.mp4') !== -1 || link.indexOf('.mov') !== -1 || link.indexOf('.avi') !== -1) return 'video';
    return 'image';
  },

  normalizeMedia(list) {
    if (!list || !Array.isArray(list)) return [];
    return list.map(item => {
      if (typeof item === 'string') return { url: item, type: this.detectType(item) };
      if (item && item.url) return { url: item.url, type: item.type || this.detectType(item.url) };
      return null;
    }).filter(i => i !== null);
  },

  // task-edit.js 
  initRecorderCore() {
    rm.onStart(() => { 
      console.log("🟢 [录音] 已经开始录制..."); 
    });
    rm.onStop((res) => {
      console.log("💾 [录音] 录制停止，收到原始结果:", res);
      if (res.fileSize === 0) {
        console.error("❌ [录音] 失败：文件大小为0，可能是权限被拦截");
        return;
      }
      const newVoice = {
        url: res.tempFilePath,
        duration: Math.ceil(res.duration / 1000),
        isTemp: true
      };
      this.setData({ 
        voiceList: [...this.data.voiceList, newVoice],
        showVoiceModal: false 
      });
      console.log("✅ [录音] 成功存入临时列表:", newVoice.url);
    });
    rm.onError((err) => { 
      console.error("🔴 [录音] 发生错误！！！", err);
      wx.showModal({ title: '录音失败', content: JSON.stringify(err), showCancel: false });
    });
  },

    // 修改打开弹窗的函数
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
    // 💡 双重保险：如果没权限，不准往下跑
    wx.getSetting({
      success: (res) => {
        if (!res.authSetting['scope.record']) {
          wx.showToast({ title: '请先授权麦克风', icon: 'none' });
          return;
        }
        
        // 原有的录音逻辑
        wx.vibrateShort({ type: 'medium' });
        this.setData({ isRecording: true });
        this.recordStartTime = Date.now();
        rm.start({ 
          duration: 60000, sampleRate: 16000, numberOfChannels: 1, 
          encodeBitRate: 48000, format: 'mp3' 
        });
      }
    });
  },
  handleEndRecord() {
    // 💡 计算录音时长
    const duration = Date.now() - this.recordStartTime;
    
    if (duration < 600) {
      // 如果录音时间太短（小于0.6秒）
      console.warn("⚠️ 录音时间太短，放弃保存");
      this.setData({ isRecording: false });
      
      // 强制停止但不触发 onStop 的保存逻辑（或者在 onStop 里判断）
      rm.stop(); 
      wx.showToast({ title: '录制时间太短', icon: 'none' });
    } else {
      // 正常停止
      rm.stop();
    }
  },

  playVoice(e) {
    const url = e.currentTarget.dataset.url;
    if (this.data.nowPlayingVoice === url) {
      player.stop();
      this.setData({ nowPlayingVoice: '' });
      return;
    }
    this.setData({ nowPlayingVoice: url });
    player.stop();
    player.src = url;
    player.play();
    player.onEnded(() => { this.setData({ nowPlayingVoice: '' }); });
    player.onError(() => { this.setData({ nowPlayingVoice: '' }); });
  },

  deleteVoice(e) {
    const idx = e.currentTarget.dataset.index;
    let list = this.data.voiceList;
    list.splice(idx, 1);
    this.setData({ voiceList: list });
  },

  async loadTask(id) {
    wx.showLoading({ title: '正在同步' });
    try {
      const res = await db.collection('tutor_tasks').doc(id).get();
      const d = res.data;
      this.setData({ 
        category: d.category || '', 
        limitMinutes: d.limitMinutes || 20,
        voiceList: d.voiceList || [],
        mediaList: this.normalizeMedia(d.mediaList), 
        taskList: d.items.map(i => ({ ...i, points: i.points ? i.points.toString() : '1' }))
      });
    } catch(e) {}
    wx.hideLoading();
  },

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
    if (!category) return wx.showToast({ title: '先写项目名', icon: 'none' });
    wx.showLoading({ title: '正在保存' });
    try {
      await db.collection('tutor_templates').add({
        data: { name: category + '常用', category, items: taskList, voiceList, mediaList, createTime: db.serverDate() }
      });
      wx.hideLoading();
      this.loadTemplates(); 
      wx.showToast({ title: '存为模板成功' });
    } catch (e) { wx.hideLoading(); }
  },

  openTemplateModal() { this.setData({ showTemplate: true }); this.loadTemplates(); },
  closeTemplateModal() { this.setData({ showTemplate: false }); },
  applyTemplate(e) {
    const item = e.currentTarget.dataset.item;
    this.setData({ category: item.category, taskList: JSON.parse(JSON.stringify(item.items)), voiceList: item.voiceList || [], mediaList: this.normalizeMedia(item.mediaList), showTemplate: false });
  },
  deleteTemplate(e) {
    const id = e.currentTarget.dataset.id;
    wx.showModal({ title: '确认删除模板', content: '删除后无法找回', success: (res) => { if (res.confirm) db.collection('tutor_templates').doc(id).remove().then(() => this.loadTemplates()); } });
  },

  // 滑动排序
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

  // 💡 全量替换：家长端提交/修改作业函数
  async submitTask() {
    const { taskId, category, taskList, voiceList, mediaList, limitMinutes } = this.data;
    if (!category) return wx.showToast({ title: '项目名未填', icon: 'none' });

    // 1. 💡 引导家长订阅通知（在发布/修改时顺便授权）
    // 微信机制：如果用户之前勾选过“总是保持以上选择”，此弹窗不会出现，直接走下一步
    const templateId = 'mobX4ld1tjhSqvFEPYfSt5r2Ptds1fYBUl9DeQB4Poc'; 
    try {
      await wx.requestSubscribeMessage({
        tmplIds: [templateId]
      });
    } catch (msgErr) {
      console.log('订阅处理跳过', msgErr);
      // 订阅失败（如用户点拒绝）不影响作业布置流程
    }

    wx.showLoading({ title: '同步中', mask: true });
    
    try {
      // 2. 安全检测逻辑
      const allText = category + taskList.map(i => i.text).join('');
      const textCheck = await wx.cloud.callFunction({ 
        name: 'securityCheck', 
        data: { content: allText } 
      });
      
      if (!textCheck.result.success) { 
        wx.hideLoading(); 
        return wx.showModal({ title: '提醒', content: '内容违规', showCancel: false }); 
      }

      // 3. 处理语音与媒体文件上传
      const finalVoices = [];
      for (let v of voiceList) {
        if (v.url.indexOf('tmp') !== -1) { 
          const upRes = await this.up(v.url); 
          finalVoices.push({ url: upRes.url, duration: v.duration }); 
        } else { 
          finalVoices.push(v); 
        }
      }
      const finalMedia = [];
      for (let m of mediaList) {
        if (m.url.indexOf('tmp') !== -1) { 
          const upRes = await this.up(m.url); 
          finalMedia.push({ url: upRes.url, type: m.type }); 
        } else { 
          finalMedia.push(m); 
        }
      }

      // 4. 获取身份与准备提交数据
      const s = await wx.cloud.callFunction({ name: 'tutorAction', data: { action: 'getMyStatus' } });
      const familyId = s.result.family._id;

      const postData = { 
        familyId: familyId, 
        category, 
        limitMinutes: Number(limitMinutes),
        voiceList: finalVoices, 
        mediaList: finalMedia, 
        items: taskList.filter(i => i.text.trim()).map(i => ({
          ...i, 
          points: Number(i.points) || 1, 
          proofs: i.proofs || [] 
        })), 
        lastUpdateTime: db.serverDate() 
      };

      // 5. 执行数据库操作
      if (taskId) { 
        await db.collection('tutor_tasks').doc(taskId).update({ data: postData }); 
      } else { 
        await db.collection('tutor_tasks').add({ 
          data: { ...postData, createTime: db.serverDate() } 
        }); 
      }

      wx.hideLoading();
      wx.navigateBack();
    } catch (e) { 
      console.error(e);
      wx.hideLoading();
      wx.showToast({ title: '保存失败', icon: 'none' });
    }
  },

  // task-edit.js 或 student.js 中的 up 函数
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
  onInputPoints(e) { let list = this.data.taskList; list[e.currentTarget.dataset.index].points = e.detail.value; this.setData({ taskList: list }); },
  onInputTask(e) { let list = this.data.taskList; list[e.currentTarget.dataset.index].text = e.detail.value; this.setData({ taskList: list }); },
  
  // 💡 添加作业行函数
  addTaskItem() { 
    this.setData({ 
      taskList: [...this.data.taskList, { text: '', done: false, points: 1 }] 
    }); 
  },
  
  removeTaskRow(e) { let list = this.data.taskList; if (list.length > 1) { list.splice(e.currentTarget.dataset.index, 1); this.setData({ taskList: list }); } },
  chooseMedia() { wx.chooseMedia({ count: 9 - this.data.mediaList.length, success: (res) => { const newF = res.tempFiles.map(f => ({ url: f.tempFilePath, type: (f.fileType === 'video' || res.type === 'video') ? 'video' : 'image' })); this.setData({ mediaList: [...this.data.mediaList, ...newF] }); } }); },
  clearMedia(e) { let list = this.data.mediaList; list.splice(e.currentTarget.dataset.index, 1); this.setData({ mediaList: list }); },
  handleMediaTap(e) { const { url, type } = e.currentTarget.dataset; if (type === 'video') wx.previewMedia({ sources: [{ url: url, type: 'video' }] }); else wx.previewImage({ current: url, urls: [url] }); },
  stopBubble() {}
});