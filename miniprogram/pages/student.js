const db = wx.cloud.database();
const _ = db.command;
const player = wx.createInnerAudioContext();
const SUBSCRIBE_ID = 'mobX4ld1tjhSqvFEPYfSt5r2Ptds1fYBUl9DeQB4Poc';

Page({
  data: { 
    totalPoints: 0, 
    user: null, 
    family: null,
    class: null,
    todayTasks: [], 
    yesterdayTasks: [], 
    showDetail: false, 
    activeTask: null, 
    timeLeft: '00:00', 
    isUrgent: false, 
    isTimerRunning: false, 
    nowPlayingVoice: '',
    showBindModal: false, 
    bindType: '',
    passcode: '', 
    studentName: '', 
    studentNo: ''
  },
  _timer: null,

  onShow() {
    const cache = wx.getStorageSync('student_tasks_cache');
    // 如果有缓存且没过期（60秒内），先用缓存数据顶上，实现秒开
    if (cache && cache.expire > Date.now()) {
      console.log("=== [诊断] 命中缓存，秒开界面 ===");
      this.renderTasks(cache.data);
      // 依然触发一次静默同步，保证数据最终一致，但不转圈
      this.loadData(true); 
    } else {
      // 没缓存或过期了，老老实实带转圈加载
      this.loadData(false);
    }
  },


  onHide() { 
    this.stopTimer(); 
    player.stop(); 
  },

  onUnload() { 
    this.stopTimer(); 
    player.stop(); 
  },

  // 💡 全量替换 loadData 函数 (修复报错 + 支持审核状态提取)
  async loadData(isSilent = false) {
    if (!isSilent) wx.showLoading({ title: '拾光同步中', mask: true });
    try {
      const res = await wx.cloud.callFunction({ name: 'tutorAction', data: { action: 'getMyStatus' } });
      if (res.result && res.result.hasBinding) {
        const { user, family, createdClass, joinedClasses } = res.result;
        
        // 💡 核心修复：解析当前班级状态 (Active 或 Pending)
        // 逻辑：如果 classBindings 数组里有记录，取第一条作为当前显示的班级
        const currentBinding = (user.classBindings && user.classBindings.length > 0) ? user.classBindings[0] : null;
        
        // 💡 修复 undefined 报错：使用逻辑短路保护
        this.setData({ 
          user, 
          family, 
          // 如果是加入的班级（协作或学生），从 joinedClasses 里匹配详细信息
          class: joinedClasses ? joinedClasses[0] : (createdClass || null), 
          totalPoints: family ? family.totalPoints : 0,
          classStatus: currentBinding ? currentBinding.status : 'empty'
        });

        const cacheKey = 'student_tasks_cache';
        const orCond = [];
        if (user.familyBinding) orCond.push({ familyId: user.familyBinding.familyId });
        // 只有审核通过的作业才查
        if (currentBinding && currentBinding.status === 'active') {
           orCond.push({ classId: currentBinding.classId });
        }

        if (orCond.length > 0) {
          const tasksRes = await db.collection('tutor_tasks')
            .where(_.or(orCond).and({ createTime: _.gte(new Date(Date.now() - 48*60*60*1000)) }))
            .orderBy('createTime', 'desc').get();
          
          wx.setStorageSync(cacheKey, { data: tasksRes.data, expire: Date.now() + 60000 });
          this.renderTasks(tasksRes.data);
        }
      }
    } catch (e) { 
      console.error("同步失败:", e); 
    } finally {
      if (!isSilent) wx.hideLoading();
    }
  },

  // 💡 全量替换：渲染作业（补齐了班级作业的照片映射逻辑，确保学生能看到自己的存证）
  // 💡 全量替换：渲染作业 (修复刷新后照片消失的问题)
  renderTasks(rawData) {
    const myOpenid = (this.data.user && this.data.user._openid) ? this.data.user._openid : wx.getStorageSync('my_openid');
    if (!myOpenid) return; 

    const today = new Date().toDateString();
    const tTasks = [];
    const yTasks = [];

    rawData.forEach(item => {
      item.items = item.items.map(sub => {
        const isClassTask = item.type === 'class';
        let myPhotos = [];
        // 兼容性修复：使用 indexOf 替代 includes
        if (sub.userProofs && Array.isArray(sub.userProofs)) {
          myPhotos = sub.userProofs.filter(p => p.openid === myOpenid).map(p => p.url);
        } else if (sub.proofs && Array.isArray(sub.proofs)) {
          myPhotos = sub.proofs;
        }
        return {
          ...sub,
          done: isClassTask ? (sub.finishedBy && sub.finishedBy.indexOf(myOpenid) > -1) : sub.done,
          proofs: myPhotos 
        };
      });

      item.doneCount = item.items.filter(i => i.done).length;
      item.allDone = (item.doneCount === item.items.length && item.items.length > 0);
      
      item.mediaList = (item.mediaList || []).map(m => {
        const url = typeof m === 'string' ? m : m.url;
        return { url, type: url.toLowerCase().indexOf('.mp4') > -1 ? 'video' : 'image' };
      });

      if (new Date(item.createTime).toDateString() === today) tTasks.push(item); 
      else yTasks.push(item);
    });

    // 更新主列表
    this.setData({ 
      todayTasks: tTasks, 
      yesterdayTasks: yTasks, 
      familyId: this.data.family ? this.data.family._id : '' 
    });

    // 💡 核心修复：弹窗内部数据同步保护
    if (this.data.showDetail && this.data.activeTask) {
      const currentTask = this.data.activeTask;
      const freshTaskFromSvr = [...tTasks, ...yTasks].find(t => t._id === currentTask._id);
      
      if (freshTaskFromSvr) {
        // 1. 计算本地状态
        const localImgCount = currentTask.items.reduce((sum, it) => sum + (it.proofs?.length || 0), 0);
        const localDoneCount = currentTask.items.filter(it => it.done).length;

        // 2. 计算服务器状态
        const svrImgCount = freshTaskFromSvr.items.reduce((sum, it) => sum + (it.proofs?.length || 0), 0);
        const svrDoneCount = freshTaskFromSvr.items.filter(it => it.done).length;

        // 💡 判定锁：只有当服务器的“照片数”和“打钩数”都不低于本地时，才允许覆盖 UI
        // 这彻底杜绝了因网络延迟导致的“打完钩又弹回去”或“拍完照闪没”的问题
        if (svrImgCount >= localImgCount && svrDoneCount >= localDoneCount) {
          this.setData({ activeTask: freshTaskFromSvr });
        } else {
          console.log("=== [防闪烁] 拦截到陈旧数据回滚，保留本地乐观更新状态 ===");
        }
      }
    }
  },

  // 把原有的 tasksRes.data.forEach 逻辑抽离成这个 formatTasks 放在 loadData 下面
  formatTasks(data) {
    const todayStr = new Date().toDateString();
    const tTasks = [], yTasks = [];

    data.forEach(t => {
      const doneCount = t.items.filter(i => i.done).length;
      const item = { 
        ...t, 
        doneCount, 
        allDone: (doneCount === t.items.length) && t.items.length > 0,
        mediaList: (t.mediaList || []).map(m => {
          const url = typeof m === 'string' ? m : m.url;
          return { url, type: url.toLowerCase().includes('.mp4') ? 'video' : 'image' };
        })
      };
      
      if (new Date(t.createTime).toDateString() === todayStr) {
        tTasks.push(item);
      } else {
        yTasks.push(item);
      }
    });

    this.setData({ todayTasks: tTasks, yesterdayTasks: yTasks });

    if (this.data.showDetail && this.data.activeTask) {
      const fresh = data.find(it => it._id === this.data.activeTask._id);
      if (fresh) this.setData({ activeTask: fresh });
    }
  },

  // 💡 全量替换：孩子端打钩逻辑（已剔除订阅申请）
  async toggleItem(e) {
    const task = this.data.activeTask;
    if (!task || !task.items) return;

    const idx = e.currentTarget.dataset.index;
    const isDone = !task.items[idx].done;
    const itemPoints = Number(task.items[idx].points) || 1;

    // 1. 本地秒变 (状态+积分)
    task.items[idx].done = isDone;
    const newTotal = isDone ? (this.data.totalPoints + itemPoints) : (this.data.totalPoints - itemPoints);
    this.setData({ activeTask: task, totalPoints: newTotal });

    wx.vibrateShort({ type: 'light' });

    const finalFamilyId = task.familyId || (this.data.user.familyBinding ? this.data.user.familyBinding.familyId : '');
    try {
      await wx.cloud.callFunction({
        name: 'tutorAction',
        data: { 
          action: 'finishItem', taskId: task._id, itemIndex: idx, isDone, points: itemPoints, familyId: finalFamilyId,
          studentName: this.data.user.studentName || '孩子'
        }
      });
      // 💡 延迟同步
      setTimeout(() => { this.loadData(true); }, 1500);
    } catch (err) {
      this.loadData(); // 失败则重刷回退
    }
  },

  // student.js 里的核心同步函数
  async executeCloudToggle(taskId, itemIndex, isDone, points, taskFamilyId) {
    // 💡 关键：如果作业本身没带 familyId（说明是班级作业），则强制使用当前学生绑定的 familyId
    const finalFamilyId = taskFamilyId || (this.data.user.familyBinding ? this.data.user.familyBinding.familyId : '');

    // 本地先变，提升响应速度
    const task = this.data.activeTask;
    task.items[itemIndex].done = isDone;
    this.setData({ activeTask: task });

    // 调用云函数
    await wx.cloud.callFunction({
      name: 'tutorAction',
      data: { 
        action: 'finishItem', 
        taskId, 
        itemIndex, 
        isDone, 
        points, 
        familyId: finalFamilyId, // 确保传了家庭ID去加分
        studentName: this.data.user.classBinding ? this.data.user.classBinding.studentName : ''
      }
    });
    
    this.loadData(); // 刷新顶部的兔子总分
  },

  up: async function(filePath) {
    const cloudPath = `tutor_proofs/${Date.now()}-${Math.floor(Math.random()*1000)}.jpg`;
    const res = await wx.cloud.uploadFile({ cloudPath, filePath });
    return { url: res.fileID };
  },

  // 💡 全量替换：上传存证 (修复拍完照不立显的问题)
  async uploadProof(e) {
    const idx = e.currentTarget.dataset.index;
    const task = this.data.activeTask;
    if (!task || !task.items || !task.items[idx]) return;

    const res = await wx.chooseMedia({ count: 1, mediaType: ['image'] }).catch(() => null);
    if (!res) return;

    wx.showLoading({ title: '同步存证中...', mask: true });
    
    try {
      const upRes = await this.up(res.tempFiles[0].tempFilePath);
      const myOpenid = (this.data.user && this.data.user._openid) ? this.data.user._openid : wx.getStorageSync('my_openid');
      
      // 1. 本地乐观更新
      if (!task.items[idx].proofs) task.items[idx].proofs = [];
      task.items[idx].proofs.push(upRes.url);
      this.setData({ activeTask: task });

      // 2. 同步云端
      await wx.cloud.callFunction({ 
        name: 'tutorAction', 
        data: { action: 'updateProof', taskId: task._id, itemIndex: idx, url: upRes.url } 
      });
      
      wx.showToast({ title: '已存证', icon: 'success' });
      
      // 💡 延迟同步：给数据库索引更新预留 1.5 秒物理时间
      setTimeout(() => { this.loadData(true); }, 1500);

    } catch(err) {
      wx.showToast({ title: '同步失败', icon: 'none' });
    } finally {
      wx.hideLoading();
    }
  },

  async startContract() {
    if (this.data.activeTask.startTime) return;
    
    wx.vibrateShort({ type: 'medium' });
    
    // 1. 💡 核心修复：立即在本地生成开始时间并更新 UI
    let task = this.data.activeTask;
    const now = new Date();
    task.startTime = now;
    
    this.setData({ activeTask: task });
    this.runTimerLogic(); // 立即启动倒计时引擎

    // 2. 异步同步到云端，不阻塞 UI
    wx.cloud.callFunction({ 
      name: 'tutorAction', 
      data: { action: 'startTask', taskId: task._id } 
    });
  },

  runTimerLogic() {
    this.stopTimer();
    const task = this.data.activeTask;
    if (!task || !task.startTime || !task.limitMinutes) return;
    const targetAt = new Date(task.startTime).getTime() + (task.limitMinutes * 60 * 1000);
    const update = () => {
      const diff = targetAt - Date.now();
      if (diff <= 0) {
        this.setData({ timeLeft: '挑战结束', isUrgent: false, isTimerRunning: false });
        this.stopTimer();
        return;
      }
      const m = Math.floor(diff / 60000), s = Math.floor((diff % 60000) / 1000);
      const f = n => (n < 10 ? '0'+n : n);
      this.setData({ timeLeft: f(m) + ":" + f(s), isUrgent: diff < 300000, isTimerRunning: true });
    };
    update();
    this._timer = setInterval(update, 1000);
  },

  stopTimer() { if (this._timer) clearInterval(this._timer); },

  playVoice(e) {
    const url = e.currentTarget.dataset.url;
    if (this.data.nowPlayingVoice === url) {
      player.stop(); this.setData({ nowPlayingVoice: '' }); return;
    }
    this.setData({ nowPlayingVoice: url });
    player.stop(); player.src = url; player.play();
    player.onEnded(() => { this.setData({ nowPlayingVoice: '' }); });
  },

  handleMediaTap(e) {
    const { url, type } = e.currentTarget.dataset;
    if (type === 'video') wx.previewMedia({ sources: [{ url, type: 'video' }] });
    else wx.previewImage({ current: url, urls: [url] });
  },

  openBind(e) { 
    this.setData({ bindType: e.currentTarget.dataset.type, showBindModal: true }); 
  },

  closeBind() { 
    this.setData({ showBindModal: false, passcode: '', studentName: '', studentNo: '' }); 
  },

  // 💡 全量替换：学生绑定申请提交（增加必填项拦截）
  async submitBind() {
    const { bindType, passcode, studentName, studentNo } = this.data;

    // 1. 基础校验
    if (!passcode || passcode.length < 4) {
      return wx.showToast({ title: '请输入正确 ID', icon: 'none' });
    }

    // 💡 核心修复：如果是加入班级，强制要求填写姓名
    if (bindType === 'class') {
      if (!studentName || studentName.trim().length < 2) {
        return wx.showToast({ title: '请填写真实姓名', icon: 'none' });
      }
    }

    wx.showLoading({ title: '办理中', mask: true });
    
    // 2. 根据 bindType 决定云函数动作
    const action = bindType === 'family' ? 'bindFamily' : 'bindClass';
    
    try {
      const res = await wx.cloud.callFunction({ 
        name: 'tutorAction', 
        data: { 
          action, 
          role: 'student', 
          passcode: passcode.trim(), 
          studentName: studentName ? studentName.trim() : '', 
          studentNo: studentNo ? studentNo.trim() : ''
        } 
      });
      
      wx.hideLoading();

      if (res.result && res.result.success) { 
        wx.showToast({ title: '已发送申请', icon: 'success' });
        this.closeBind(); // 关闭弹窗
        this.loadData(true); // 刷新状态
      } else { 
        const msg = res.result ? res.result.msg : '申请失败';
        wx.showModal({ title: '提示', content: msg, showCancel: false }); 
      }
    } catch (err) {
      wx.hideLoading();
      wx.showToast({ title: '网络异常', icon: 'none' });
    }
  },

  openDetail(e) {
    const { type, index } = e.currentTarget.dataset;
    const task = (type === 'today') ? this.data.todayTasks[index] : this.data.yesterdayTasks[index];
    this.setData({ activeTask: task, showDetail: true, nowPlayingVoice: '' });
    if (task.startTime) this.runTimerLogic();
    else this.setData({ timeLeft: (task.limitMinutes < 10 ? "0"+task.limitMinutes : task.limitMinutes) + ':00', isTimerRunning: false });
  },

  closeDetail() { this.setData({ showDetail: false }); this.stopTimer(); player.stop(); },
  // student.js 里的 handleUnbind 函数修改
  // ✅ 仅保留这一个最全的 handleUnbind 函数
  // 💡 全量替换：修复 targetId 为 undefined 的 Bug
  async handleUnbind(e) {
    const type = e.currentTarget.dataset.type; // family 或 class
    const { user } = this.data;

    console.log("=== [前端诊断] 开始解绑，类型:", type);

    // 1. 精准提取 ID
    let targetId = '';
    if (type === 'family') {
      targetId = user.familyBinding ? user.familyBinding.familyId : '';
    } else {
      // 💡 核心修复：直接从绑定数组里抓取 ClassId，这是最稳妥的路径
      if (user.classBindings && user.classBindings.length > 0) {
        targetId = user.classBindings[0].classId;
      }
    }

    console.log("=== [前端诊断] 提取到的 ID:", targetId);

    if (!targetId) {
      return wx.showToast({ title: '未找到绑定信息', icon: 'none' });
    }

    wx.showModal({
      title: '解除绑定',
      content: `确定要解绑当前的${type === 'family' ? '家庭' : '班级'}吗？`,
      confirmColor: '#FF7675',
      success: async (res) => {
        if (res.confirm) {
          wx.showLoading({ title: '处理中...', mask: true });
          try {
            const action = type === 'family' ? 'unbindFamily' : 'unbindClass';
            const cloudRes = await wx.cloud.callFunction({
              name: 'tutorAction',
              data: { 
                action: action,
                targetClassId: targetId // 💡 发送给云函数
              }
            });

            if (cloudRes.result && cloudRes.result.success) {
              wx.showToast({ title: '解绑成功', icon: 'success' });
              wx.removeStorageSync('student_tasks_cache');
              setTimeout(() => { wx.reLaunch({ url: '/pages/index' }); }, 1000);
            } else {
              wx.showModal({ title: '提示', content: cloudRes.result.msg || '解绑失败' });
            }
          } catch (err) {
            wx.showToast({ title: '网络异常', icon: 'none' });
          } finally {
            wx.hideLoading();
          }
        }
      }
    });
  },
  stopBubble() {}
});