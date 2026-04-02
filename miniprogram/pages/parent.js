const db = wx.cloud.database();
const _ = db.command;

Page({
  data: { 
    // --- 基础状态 ---
    passcode: '', 
    totalPoints: 0, 
    todayTasks: [], 
    yesterdayTasks: [], 
    familyId: '',
    isTeacher: false, // 判定是否拥有老师身份
    // --- 作业查看器 (批阅孩子照片) ---
    showViewer: false,
    viewerTaskName: '',
    viewerItems: [],
    // --- 原地开启老师身份弹窗 ---
    showBindTeacher: false,
    newSchoolName: '', 
    newClassId: '',
    newClassName: '',
    newTeacherName: '',
    teacherBindMode: 'join', 
    isProcessing: false
  },
  // 2. 补全切换模式的方法
  switchTeacherBindMode(e) {
    this.setData({
      teacherBindMode: e.currentTarget.dataset.mode,
      newClassId: '', // 切换时清空，防止数据混乱
      newSchoolName: '',
      newClassName: ''
    });
  },
  onShow() { 
    this.loadData(true); 
  },

  // pages/parent.js
  // 💡 全量函数：加载全量数据 (支持手动/静默刷新)
  // 💡 诊断节点 1：检查身份同步回来的孩子名册
  async loadData(isSilent = false) {
    if (!isSilent) wx.showLoading({ title: '同步中...', mask: true });
    try {
      const res = await wx.cloud.callFunction({ name: 'tutorAction', data: { action: 'getMyStatus' } });
      console.log("=== [诊断 1] 云函数返回的孩子信息 (childrenInfo) ===", res.result.childrenInfo);

      if (res.result && res.result.hasBinding) {
        const { family, childrenInfo, managedClass, joinedClasses } = res.result;

        const hasTeacherIdentity = !!(managedClass || (joinedClasses && joinedClasses.length > 0));

        this.setData({
          passcode: family ? family.passcode : '无',
          totalPoints: family ? family.totalPoints : 0,
          familyId: family ? family._id : '',
          childrenInfo: childrenInfo || [], 
          isTeacher: hasTeacherIdentity
        });
        
        // 触发任务抓取
        await this.fetchTasks(family ? family._id : '', childrenInfo || []); 
      }
    } catch (e) { 
      console.error("加载同步异常:", e); 
    } finally {
      if (!isSilent) wx.hideLoading();
    }
  },

  // 💡 诊断节点 2, 3, 4：检查查询条件和原始返回数据
  async fetchTasks(fId, children) {
    if (!fId) return;
    try {
      const startTime = new Date(Date.now() - 72 * 60 * 60 * 1000); 
      const orConditions = [{ familyId: fId }];
      
      children.forEach(c => {
        if (c.classId) orConditions.push({ classId: c.classId, type: 'class' });
      });

      // --- 🔍 [诊断 2] 检查最终发给数据库的 OR 条件 ---
      console.log("=== [诊断 2] 发往数据库的查询条件 (OR 分支) ===", orConditions);

      const tasksRes = await db.collection('tutor_tasks')
        .where(_.and([
          _.or(orConditions),
          { createTime: _.gte(startTime) }
        ]))
        .orderBy('createTime', 'desc').get();

      // --- 🔍 [诊断 3] 检查数据库真实吐出来的原始数组 ---
      console.log("=== [诊断 3] 数据库返回的原始任务数量 ===", tasksRes.data.length);
      console.log("=== [诊断 3] 原始数据明细 (重点查这里) ===", tasksRes.data);

      const todayZero = new Date(new Date().setHours(0,0,0,0)).getTime();
      const yesterdayZero = todayZero - (24 * 60 * 60 * 1000);

      const tTasks = [];
      const yTasks = [];

      tasksRes.data.forEach(t => {
        const processedItems = t.items.map(item => {
          let isDone = item.done; 
          let myChildPhotos = item.proofs || [];

          if (t.type === 'class') {
            const myChildOpenids = children.map(c => c.openid);
            isDone = item.finishedBy && item.finishedBy.some(fid => myChildOpenids.indexOf(fid) > -1);
            if (item.userProofs) {
              myChildPhotos = item.userProofs
                .filter(p => myChildOpenids.indexOf(p.openid) > -1)
                .map(p => p.url);
            }
          } else {
            if (item.userProofs && item.userProofs.length > 0) {
              myChildPhotos = item.userProofs.map(p => p.url);
            }
          }
          return { ...item, done: !!isDone, proofs: myChildPhotos };
        });

        const doneCount = processedItems.filter(i => i.done).length;
        const taskItem = { 
          ...t, 
          items: processedItems, 
          doneCount, 
          isAllDone: (doneCount === processedItems.length && processedItems.length > 0),
          displayType: t.type === 'class' ? 'school' : 'home'
        };
        
        const taskTime = new Date(t.createTime).getTime();
        if (taskTime >= todayZero) tTasks.push(taskItem);
        else if (taskTime >= yesterdayZero) yTasks.push(taskItem);
      });

      // --- 🔍 [诊断 4] 检查最后分桶后的结果 ---
      console.log("=== [诊断 4] 今日桶 (todayTasks) ===", tTasks);
      console.log("=== [诊断 4] 昨日桶 (yesterdayTasks) ===", yTasks);

      this.setData({ todayTasks: tTasks, yesterdayTasks: yTasks });
    } catch (err) { 
      console.error("家长穿透查询失败:", err); 
    }
  },

  // 💡 全量函数 2：fetchTasks (彻底解决串图、解决Babel includes兼容性)
  async fetchTasks(fId, children) {
    if (!fId) return;
    try {
      const startTime = new Date(Date.now() - 72 * 60 * 60 * 1000); 
      
      // 1. 构造“穿透”查询条件：(我的家庭ID) OR (我孩子们所在的班级ID)
      const orConditions = [{ familyId: fId }];
      
      // 只有云函数过滤后的合法孩子信息（角色为student）才会进入循环
      children.forEach(c => {
        if (c.classId) {
          orConditions.push({ classId: c.classId, type: 'class' });
        }
      });

      const tasksRes = await db.collection('tutor_tasks')
        .where(_.and([
          _.or(orConditions),
          { createTime: _.gte(startTime) }
        ]))
        .orderBy('createTime', 'desc').get();

      const todayZero = new Date(new Date().setHours(0,0,0,0)).getTime();
      const yesterdayZero = todayZero - (24 * 60 * 60 * 1000);

      const tTasks = [];
      const yTasks = [];

      tasksRes.data.forEach(t => {
        // 💡 2. 核心状态映射：判定这个作业对“我家孩子”来说是否完成了
        const processedItems = t.items.map(item => {
          let isDone = item.done; // 默认读取家庭作业的布尔值
          let myChildPhotos = item.proofs || [];

          if (t.type === 'class') {
            const myChildOpenids = children.map(c => c.openid);
            
            // 💡 判定逻辑：看 finishedBy 数组里有没有我家任一孩子的 openid
            // 此处为了绝对避开你之前的 Babel 报错，我强制使用 indexOf 替代 includes
            isDone = item.finishedBy && item.finishedBy.some(fid => myChildOpenids.indexOf(fid) > -1);
            
            // 💡 映射存证：过滤出我家孩子上传的照片
            if (item.userProofs) {
              myChildPhotos = item.userProofs
                .filter(p => myChildOpenids.indexOf(p.openid) > -1)
                .map(p => p.url);
            }
          } else {
            // 家庭作业：如果有新的 userProofs 对象数组格式，也转换为平铺的 proofs 数组供 WXML 渲染
            if (item.userProofs && item.userProofs.length > 0) {
              myChildPhotos = item.userProofs.map(p => p.url);
            }
          }
          
          return {
            ...item,
            done: !!isDone,
            proofs: myChildPhotos 
          };
        });

        const doneCount = processedItems.filter(i => i.done).length;
        const totalCount = processedItems.length;
        const isAllDone = (doneCount === totalCount) && totalCount > 0;
        
        const taskItem = { 
          ...t, 
          items: processedItems, 
          doneCount, 
          isAllDone,
          // 💡 赋予显示类型标签，供 WXML 展示“家/校”角标
          displayType: t.type === 'class' ? 'school' : 'home'
        };
        
        const taskTime = new Date(t.createTime).getTime();
        if (taskTime >= todayZero) tTasks.push(taskItem);
        else if (taskTime >= yesterdayZero) yTasks.push(taskItem);
      });

      this.setData({ todayTasks: tTasks, yesterdayTasks: yTasks });
    } catch (err) { 
      console.error("家长穿透查询失败:", err); 
    }
  },
  // 💡 补全缺失的函数：拉取并处理家庭作业清单
  // 💡 全量替换：抓取并处理家庭作业清单 (修复照片显示问题)
  async fetchTasks(fId, children) {
    if (!fId) return;
    try {
      const startTime = new Date(Date.now() - 72 * 60 * 60 * 1000); 
      
      const orConditions = [{ familyId: fId }];
      children.forEach(c => {
        if (c.classId) orConditions.push({ classId: c.classId, type: 'class' });
      });

      const tasksRes = await db.collection('tutor_tasks')
        .where(_.and([
          _.or(orConditions),
          { createTime: _.gte(startTime) }
        ]))
        .orderBy('createTime', 'desc').get();

      const todayZero = new Date(new Date().setHours(0,0,0,0)).getTime();
      const yesterdayZero = todayZero - (24 * 60 * 60 * 1000);

      const tTasks = [];
      const yTasks = [];

      tasksRes.data.forEach(t => {
        const processedItems = t.items.map(item => {
          let isDone = item.done; 
          let myChildPhotos = item.proofs || [];

          if (t.type === 'class') {
            // 💡 修复：使用 indexOf 替代 includes
            isDone = children.some(c => item.finishedBy && item.finishedBy.indexOf(c.openid) > -1);
            
            if (item.userProofs) {
              const myChildIds = children.map(c => c.openid);
              // 💡 修复：使用 indexOf 替代 includes
              myChildPhotos = item.userProofs
                .filter(p => myChildIds.indexOf(p.openid) > -1)
                .map(p => p.url);
            }
          } else {
            if (item.userProofs && item.userProofs.length > 0) {
              myChildPhotos = item.userProofs.map(p => p.url);
            }
          }
          
          return {
            ...item,
            done: !!isDone,
            proofs: myChildPhotos 
          };
        });

        const doneCount = processedItems.filter(i => i.done).length;
        const totalCount = processedItems.length;
        const isAllDone = (doneCount === totalCount) && totalCount > 0;
        
        const taskItem = { 
          ...t, 
          items: processedItems, 
          doneCount, 
          isAllDone,
          displayType: t.type === 'class' ? 'school' : 'home'
        };
        
        const taskTime = new Date(t.createTime).getTime();
        if (taskTime >= todayZero) tTasks.push(taskItem);
        else if (taskTime >= yesterdayZero) yTasks.push(taskItem);
      });

      this.setData({ todayTasks: tTasks, yesterdayTasks: yTasks });
    } catch (err) { 
      console.error("fetchTasks 失败:", err); 
    }
  },

  handleTeacherEntry() {
    // 💡 诊断日志 1: 证明点击事件是否触发了
    console.log("=== [DEBUG] 按钮被点击了 ===");
    console.log("当前身份状态 isTeacher:", this.data.isTeacher);
    console.log("当前弹窗变量 showBindTeacher:", this.data.showBindTeacher);

    if (this.data.isTeacher === true) {
      console.log("-> 结果：身份匹配，执行跳转...");
      wx.reLaunch({ 
        url: '/pages/teacher',
        fail: (err) => console.error("跳转失败，请检查 app.json 是否注册了 /pages/teacher:", err)
      });
    } else {
      console.log("-> 结果：无身份，尝试弹出弹窗...");
      this.setData({ 
        showBindTeacher: true,
        newClassId: '',
        newSchoolName: '', 
        newClassName: ''
      }, () => {
        // 💡 诊断日志 2: 证明 setData 是否成功
        console.log("-> 状态更新完毕，目前 showBindTeacher:", this.data.showBindTeacher);
      });
    }
  },
  // 💡 全量替换：家长端开启老师模式的提交函数
  async submitTeacherBind(e) {
    const { teacherBindMode, newClassId, newSchoolName, newClassName, newTeacherName } = this.data;

    // 1. 基础校验
    if (!newTeacherName || newTeacherName.length < 2) {
      return wx.showToast({ title: '请填写老师称呼', icon: 'none' });
    }
    if (!newClassId || newClassId.length < 4) {
      return wx.showToast({ title: 'ID需4-8位', icon: 'none' });
    }
    
    if (teacherBindMode === 'create') {
      if (!newSchoolName) return wx.showToast({ title: '请填写学校', icon: 'none' });
      if (!newClassName) return wx.showToast({ title: '请填写班级', icon: 'none' });
    }

    wx.showLoading({ title: '办理中...', mask: true });

    try {
      const res = await wx.cloud.callFunction({
        name: 'tutorAction',
        data: {
          action: 'bindClass',
          role: 'teacher',
          mode: teacherBindMode,
          passcode: newClassId,
          schoolName: teacherBindMode === 'create' ? newSchoolName : '', 
          className: teacherBindMode === 'create' ? newClassName : '',
          studentName: newTeacherName // 💡 统一使用这个字段存姓名
        }
      });

      wx.hideLoading();

      if (res.result && res.result.success) {
        wx.showToast({ title: '操作成功', icon: 'success' });
        this.setData({ showBindTeacher: false });
        // 延迟跳转至教师端
        setTimeout(() => { wx.reLaunch({ url: '/pages/teacher' }); }, 1200);
      } else {
        wx.showModal({ title: '操作失败', content: res.result.msg, showCancel: false });
      }
    } catch (err) {
      wx.hideLoading();
      wx.showToast({ title: '网络异常', icon: 'none' });
    }
  },

  // 💡 顺便重置 Data，确保弹窗打开时是空的
  handleTeacherEntry() {
    if (this.data.isTeacher) {
      wx.reLaunch({ url: '/pages/teacher' });
    } else {
      this.setData({ 
        showBindTeacher: true,
        newClassId: '',
        newSchoolName: '', 
        newClassName: '',
        newTeacherName: '' // 清空姓名
      });
    }
  },

  // 3. 作业查看器与批阅
  // 💡 全量替换：作业查看器（确保渲染最新的照片数据）
  viewTasks(e) {
    const id = e.currentTarget.dataset.id;
    const all = [...this.data.todayTasks, ...this.data.yesterdayTasks];
    const target = all.find(t => t._id === id);
    
    if (target) {
      // 💡 核心保护：即便你是老师，但在家长页面，我们只渲染 fetchTasks 映射好的 item.items
      // 这些 items 在 fetchTasks 里已经根据 childrenInfo 过滤过 proofs 了
      this.setData({
        showViewer: true,
        viewerTaskName: target.category,
        viewerItems: target.items // 这里的 items 已经是过滤后的“纯净版”
      });
    }
  },

  closeViewer() { this.setData({ showViewer: false }); },

  handleMediaTap(e) {
    // 这里的 url 是当前点击的图，all 是该项作业下所有的图（为了实现左右滑动查看）
    const { url, type, all } = e.currentTarget.dataset;
    
    if (type === 'video') {
      // 视频预览
      wx.previewMedia({
        sources: [{
          url: url,
          type: 'video'
        }]
      });
    } else {
      // 💡 核心修复：图片预览
      wx.previewImage({
        current: url,         // 当前点击的那张
        urls: all || [url]    // 预览列表：优先使用全量数组，没有则预览单张
      });
    }
  },

  // 4. 作业管理
  editTask(e) {
    const id = e.currentTarget.dataset.id;
    const all = [...this.data.todayTasks, ...this.data.yesterdayTasks];
    const target = all.find(t => t._id === id);

    if (target && target.type === 'class') {
      return wx.showModal({
        title: '无法修改',
        content: '这是班级统一作业，如需调整内容或删除，请联系老师。',
        showCancel: false,
        confirmColor: '#8FD3F4'
      });
    }

    wx.navigateTo({ url: `/pages/task-edit?id=${id}` }); 
  },


  // 💡 全量替换：作业删除入口
  deleteTask(e) {
    const id = e.currentTarget.dataset.id;
    const all = [...this.data.todayTasks, ...this.data.yesterdayTasks];
    const target = all.find(t => t._id === id);

    if (target && target.type === 'class') {
      return wx.showToast({ title: '班级作业不可删除', icon: 'none' });
    }

    wx.showModal({
      title: '确认删除',
      content: '该作业及其所有记录将永久移除',
      confirmColor: '#FF7675',
      success: (res) => {
        if (res.confirm) {
          wx.cloud.callFunction({ 
            name: 'tutorAction', 
            data: { action: 'deleteTask', taskId: id } 
          }).then(() => this.loadData(true));
        }
      }
    });
  },

  async requestMessageAuth() {
    const templateId = 'mobX4ld1tjhSqvFEPYfSt5r2Ptds1fYBUl9DeQB4Poc'; // 你的模板ID
    
    try {
      const res = await wx.requestSubscribeMessage({
        tmplIds: [templateId]
      });
      
      if (res[templateId] === 'accept') {
        wx.showToast({ title: '提醒已开启', icon: 'success' });
      } else {
        wx.showToast({ title: '建议开启提醒', icon: 'none' });
      }
    } catch (err) {
      console.error("订阅授权失败", err);
    }
  },
  // 5. 计分系统
  handleRedeem() {
    wx.showModal({
      title: '学分操作',
      placeholderText: '输入分值(奖励正数，核销负数)',
      editable: true,
      success: (res) => {
        if (res.confirm && res.content) {
          wx.cloud.callFunction({ 
            name: 'tutorAction', 
            data: { action: 'deductPoints', familyId: this.data.familyId, points: res.content } 
          }).then(() => this.loadData());
        }
      }
    });
  },

  // 6. 解绑与注销
  unbind() {
    wx.showModal({
      title: '解除绑定',
      content: '解绑后将无法管理此家庭，确认吗？',
      success: (res) => {
        if (res.confirm) {
          wx.cloud.callFunction({ 
            name: 'tutorAction', 
            data: { action: 'unbindFamily' } 
          }).then(() => {
            wx.reLaunch({ url: '/pages/index' });
          });
        }
      }
    });
  },

  goToAdd() { wx.navigateTo({ url: '/pages/task-edit' }); },
  closePop() { this.setData({ showBindTeacher: false }); },
  stopBubble() {}
});