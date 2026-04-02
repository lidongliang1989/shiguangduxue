const db = wx.cloud.database();
const _ = db.command;

Page({
  data: {
    // --- 班级核心数据 ---
    className: '',
    classId: '',
    passcode: '',
    totalStudents: 0,
    pendingList: [], 
    taskList: [],    
    yesterdayTasks: [],
    showUnbindModal: false,
    // --- 💡 核心修复：确保弹窗变量齐全 ---
    showClassList: false,    // 加入的班级列表弹窗
    showJoinClassPop: false, // 加入新班级输入弹窗
    showAuditModal: false,   // 入班审核弹窗
    showRoster: false,       // 花名册弹窗
    showStudentWork: false,  // 学生作业详情弹窗
    
    // --- 身份与状态 ---
    isParent: false,     
    showBindFamily: false, 
    familyBindMode: 'join',
    newFamilyId: '',     
    newClassId: '',         
    managedClasses: [], // 汇总的所有班级数据
    joinedClasses: [],  // 仅我加入的班级数据
    isProcessing: false
  },
  async submitJoinClass() {
    const { newClassId } = this.data;
    if (newClassId.length < 4) return wx.showToast({ title: 'ID太短', icon: 'none' });
  
    wx.showLoading({ title: '办理中...' });
    try {
      const res = await wx.cloud.callFunction({
        name: 'tutorAction',
        data: { 
          action: 'bindClass', 
          role: 'teacher', 
          mode: 'join', // 💡 强制设为加入模式
          passcode: newClassId 
        }
      });
  
      wx.hideLoading();
      if (res.result.success) {
        wx.showToast({ title: '加入成功' });
        this.setData({ showJoinClassPop: false });
        this.loadTeacherData(); // 💡 刷新当前页面，自动切换到新班级
      } else {
        wx.showModal({ content: res.result.msg, showCancel: false });
      }
    } catch (err) {
      wx.hideLoading();
      wx.showToast({ title: '服务异常', icon: 'none' });
    }
  },
  closeJoinPop() {
    this.setData({ showJoinClassPop: false });
  },
  openJoinClassPop() {
    this.setData({ 
      showJoinClassPop: true,
      newClassId: '' 
    });
  },
  onShow() { 
    this.loadTeacherData(true); 
  },
  // 💡 全量替换：打开权限管理（增加流程追踪日志）
  // 💡 全量替换：打开权限管理（统一使用 managedClass 变量）
  async openAuthModal() {
    console.log("=== [诊断] 进入 openAuthModal ===");
    
    // 💡 核心修复：统一检查 managedClass
    if (!this.data.managedClass || !this.data.managedClass._id) {
      return wx.showToast({ title: '未找到班级信息', icon: 'none' });
    }

    this.setData({ 
      showAuthModal: true, 
      staffList: [], 
      selectedStaffId: '', 
      selectedStaffName: '',
      selectedStaffIsAdmin: false
    });

    wx.showLoading({ title: '加载名册...', mask: true });
    try {
      const res = await wx.cloud.callFunction({
        name: 'tutorAction',
        data: { 
          action: 'getClassStaff', 
          classId: this.data.managedClass._id // 💡 使用统一变量
        }
      });
      if (res.result && res.result.success) {
        this.setData({ staffList: res.result.list || [] });
      }
    } catch (e) {
      wx.showToast({ title: '网络请求异常', icon: 'none' });
    } finally {
      wx.hideLoading();
    }
  },

  // 💡 全量替换：处理管理操作（统一使用 managedClass 变量）
  async handleManageAuth(e) {
    const type = e.currentTarget.dataset.type;
    const { selectedStaffId, managedClass, selectedStaffName } = this.data;

    if (!selectedStaffId || !managedClass) return;

    wx.showLoading({ title: '办理中...', mask: true });
    try {
      const res = await wx.cloud.callFunction({
        name: 'tutorAction',
        data: {
          action: 'manageClassPermission',
          classId: managedClass._id, // 💡 使用统一变量
          targetOpenId: selectedStaffId,
          manageType: type
        }
      });

      if (res.result && res.result.success) {
        wx.showToast({ title: '操作成功' });
        this.setData({ showAuthModal: false });
        if (type === 'transfer') {
          wx.reLaunch({ url: '/pages/index' });
        } else {
          this.loadTeacherData(true);
        }
      } else {
        wx.showModal({ title: '无法操作', content: res.result.msg, showCancel: false });
      }
    } catch (err) {
      wx.showToast({ title: '请求失败', icon: 'none' });
    } finally {
      wx.hideLoading();
    }
  },

  // 💡 全量替换：准许学生入班（统一使用 managedClass 变量）
  async approveStudent(e) {
    const studentData = e.currentTarget.dataset.student;
    
    if (!this.data.managedClass || !this.data.managedClass._id) {
      return wx.showToast({ title: '无管理权限', icon: 'none' });
    }

    wx.showLoading({ title: '办理中...', mask: true });
    try {
      const res = await wx.cloud.callFunction({
        name: 'tutorAction',
        data: { 
          action: 'approveStudent', 
          classId: this.data.managedClass._id, 
          studentData: studentData 
        }
      });

      if (res.result && res.result.success) {
        wx.showToast({ title: '已准许入班', icon: 'success' });
        this.loadTeacherData(true); 
      }
    } catch (e) {
      wx.showToast({ title: '网络异常', icon: 'none' });
    } finally {
      wx.hideLoading();
    }
  },
  // 💡 全量新增：选择名册中的老师
  selectStaff(e) {
    const { openid, name, isadmin } = e.currentTarget.dataset;
    this.setData({ 
      selectedStaffId: openid, 
      selectedStaffName: name,
      selectedStaffIsAdmin: isadmin // 💡 记录选中者是否是管理员
    });
    wx.vibrateShort({ type: 'light' });
  },

  closeAuthModal() {
    this.setData({ showAuthModal: false });
  },

  async handleManageAuth(e) {
    const type = e.currentTarget.dataset.type; // add, removeAdmin, transfer
    const { selectedStaffId, managedClass } = this.data;

    wx.showLoading({ title: '办理中...', mask: true });
    try {
      const res = await wx.cloud.callFunction({
        name: 'tutorAction',
        data: {
          action: 'manageClassPermission',
          classId: managedClass._id,
          targetOpenId: selectedStaffId,
          manageType: type
        }
      });

      if (res.result && res.result.success) {
        wx.showToast({ title: '操作成功' });
        this.setData({ showAuthModal: false });
        // 如果是转让则回首页，否则原地刷新
        if (type === 'transfer') wx.reLaunch({ url: '/pages/index' }); 
        else this.loadTeacherData(true);
      } else {
        wx.showModal({ title: '无法操作', content: res.result.msg, showCancel: false });
      }
    } catch (err) {
      wx.showToast({ title: '请求失败', icon: 'none' });
    } finally {
      wx.hideLoading();
    }
  },

  // 💡 全量替换：同步教师数据（增加诊断日志）
  // 💡 全量替换：加载教师端数据 (适配三级权限)
  // 💡 全量替换：加载教师端数据逻辑
  async loadTeacherData(isSilent = false) {
    if (!isSilent) wx.showLoading({ title: '同步中...', mask: true });
    try {
      const res = await wx.cloud.callFunction({
        name: 'tutorAction',
        data: { action: 'getMyStatus' }
      });

      if (res.result && res.result.hasBinding) {
        const { managedClass, joinedClasses, user } = res.result;
        
        // 汇总所有班级
        const allManaged = [];
        if (managedClass) allManaged.push(managedClass);
        if (joinedClasses && joinedClasses.length > 0) {
          // 过滤掉已经在 managedClass 里的
          joinedClasses.forEach(c => {
            if (!managedClass || c._id !== managedClass._id) {
              // 只有角色是老师的才放进老师管理列表
              if (c.userRole === 'teacher' || c.userRole === 'collaborator' || c.userRole === 'admin') {
                allManaged.push(c);
              }
            }
          });
        }

        // 💡 修复 passcode 获取逻辑
        let displayPasscode = '';
        if (managedClass) {
          displayPasscode = managedClass.passcode;
        } else if (allManaged.length > 0) {
          displayPasscode = allManaged[0].passcode;
        }

        this.setData({
          user: user,
          managedClass: managedClass || null,
          isOwner: managedClass && managedClass.userRole === 'owner',
          isManager: !!managedClass,
          joinedClasses: joinedClasses || [],
          managedClasses: allManaged,
          isParent: user.roles && user.roles.includes('parent'),
          totalStudents: managedClass ? (managedClass.students || []).length : 0,
          pendingList: managedClass ? (managedClass.pendingStudents || []) : [],
          passcode: displayPasscode
        });

        if (allManaged.length > 0) {
          this.loadClassTasks(allManaged.map(c => c._id));
        }
      }
    } catch (e) { 
      console.error("加载教师端失败:", e); 
    } finally {
      if (!isSilent) wx.hideLoading();
    }
  },


  // 2. 💡 修复版：加载全班作业并精准拆分今日/48小时
  // 💡 3. 彻底替换：按 BatchId 聚合查询逻辑
  async loadClassTasks(classIds) {
    const startTime = new Date(Date.now() - 72 * 60 * 60 * 1000);
    try {
      const res = await db.collection('tutor_tasks')
        .where({ classId: _.in(classIds), type: 'class', createTime: _.gte(startTime) })
        .orderBy('createTime', 'desc').get();

      const todayStartTs = new Date().setHours(0, 0, 0, 0);
      const yesterdayStartTs = todayStartTs - (24 * 60 * 60 * 1000);

      // --- 💡 聚合算法：使用 BatchId 合并 ---
      const groupedData = [];
      res.data.forEach(task => {
        // 判定逻辑：如果有 batchId 且已存在，就合并；没有 batchId 则按原有逻辑显示
        const match = task.batchId ? groupedData.find(g => g.batchId === task.batchId) : null;

        if (match) {
          // 仅记录 classId 对应关系，不增加卡片
          match.relatedClasses.push({ taskId: task._id, classId: task.classId });
        } else {
          // 创建新展示位，增加 relatedClasses 数组
          groupedData.push({
            ...task,
            relatedClasses: [{ taskId: task._id, classId: task.classId }]
          });
        }
      });

      const tTasks = [], yTasks = [];
      groupedData.forEach(task => {
        const taskTime = new Date(task.createTime).getTime();
        if (taskTime >= todayStartTs) tTasks.push(task);
        else if (taskTime >= yesterdayStartTs) yTasks.push(task);
      });

      this.setData({ taskList: tTasks, yesterdayTasks: yTasks });
    } catch (e) { console.error(e); }
  },
  openClassList() {
    console.log("点击了查看列表按钮");
    this.setData({ 
      showClassList: true 
    });
  },

  // 💡 彻底替换：关闭列表
  closeClassList() {
    this.setData({ 
      showClassList: false 
    });
  },
  selectClassToView(e) {
    const classId = e.currentTarget.dataset.id;
    const selected = this.data.joinedClasses.find(c => c._id === classId);
    if (selected) {
      wx.showModal({
        title: selected.className,
        content: `学校：${selected.schoolName}\n班级ID：${selected.passcode}`,
        showCancel: false,
        confirmText: '我知道了'
      });
    }
  },

  // 2. 加载班级作业
  async loadAllClassTasks(classIds) {
    const startTime = new Date(Date.now() - 72 * 60 * 60 * 1000); // 查3天范围
    const tasksRes = await db.collection('tutor_tasks')
      .where({
        classId: _.in(classIds),
        type: 'class',
        createTime: _.gte(startTime)
      })
      .orderBy('createTime', 'desc')
      .get();

    // 💡 修复：精确日期拆分算法
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const yesterdayStart = new Date(todayStart.getTime() - 24 * 60 * 60 * 1000);

    const todayTasks = [];
    const yesterdayTasks = [];

    tasksRes.data.forEach(task => {
      const cTime = new Date(task.createTime).getTime();
      // 匹配班级名称用于显示
      const classInfo = this.data.managedClasses.find(c => c._id === task.classId);
      task.displayClassName = classInfo ? classInfo.className : '未知班级';

      if (cTime >= todayStart.getTime()) {
        todayTasks.push(task);
      } else if (cTime >= yesterdayStart.getTime()) {
        yesterdayTasks.push(task);
      }
    });

    this.setData({ todayTasks, yesterdayTasks });
  },

  // 3. 审核逻辑：准许学生入班
  // 💡 全量替换：准许学生入班函数
  async approveStudent(e) {
    const studentData = e.currentTarget.dataset.student;
    
    // 💡 核心修复：统一检查 managedClass，不论是创建者还是管理员都能通过
    if (!this.data.managedClass || !this.data.managedClass._id) {
      return wx.showToast({ title: '无管理权限', icon: 'none' });
    }

    wx.showLoading({ title: '办理中...', mask: true });
    try {
      const res = await wx.cloud.callFunction({
        name: 'tutorAction',
        data: { 
          action: 'approveStudent', 
          classId: this.data.managedClass._id, // 💡 使用统一变量
          studentData: studentData 
        }
      });

      if (res.result && res.result.success) {
        wx.showToast({ title: '已准许入班', icon: 'success' });
        // 成功后触发静默刷新，更新待审核列表和红点
        this.loadTeacherData(true); 
      } else {
        wx.showModal({ title: '审核失败', content: res.result.msg || '操作未生效', showCancel: false });
      }
    } catch (e) {
      console.error("审核调用异常:", e);
      wx.showToast({ title: '网络异常', icon: 'none' });
    } finally {
      wx.hideLoading();
    }
  },

  // 4. 身份切换逻辑 (原地开启)
  // 将原来的 handleParentEntry 替换为：
  handleParentEntry() {
    if (this.data.isParent) {
      wx.reLaunch({ url: '/pages/parent' });
    } else {
      this.setData({ showBindFamily: true });
    }
  },

  // 5. 跳转与管理
  goToAddTask() {
    wx.navigateTo({ url: `/pages/task-edit-class?classId=${this.data.classId}` });
  },

  editTask(e) {
    const taskId = e.currentTarget.dataset.id;
    if (!taskId) return;
    wx.navigateTo({ 
      url: `/pages/task-edit-class?id=${taskId}` 
    });
  },

  // 💡 全量替换：打开“解绑选择”弹窗
  unbind() {
    // 逻辑：如果只有一个班，直接走确认；如果有多个班，弹窗让选
    if (this.data.managedClasses.length > 1) {
      this.setData({ showUnbindModal: true });
    } else if (this.data.managedClasses.length === 1) {
      const target = this.data.managedClasses[0];
      // 直接对这唯一的班级执行解绑确认流程
      this.executeClassUnbind(target._id, target.className, target.teacherId === this.data.user._openid);
    } else {
      wx.showToast({ title: '当前无绑定班级', icon: 'none' });
    }
  },

  // 💡 全量新增：执行特定班级的解绑确认与请求
  async executeClassUnbind(classId, className, isCreator) {
    const title = isCreator ? '解散班级警告' : '退出班级确认';
    const content = isCreator 
      ? `您是【${className}】的创建者，解绑将彻底销毁该班级及所有学生数据！确认继续吗？` 
      : `确定要退出【${className}】的协作管理吗？`;

    wx.showModal({
      title,
      content,
      confirmColor: isCreator ? '#FF7675' : '#0984E3',
      success: async (res) => {
        if (res.confirm) {
          wx.showLoading({ title: '正在办理...', mask: true });
          try {
            const result = await wx.cloud.callFunction({
              name: 'tutorAction',
              data: { 
                action: 'unbindClass', 
                targetClassId: classId // 💡 传给云函数具体的班级ID
              }
            });

            if (result.result && result.result.success) {
              wx.showToast({ title: '已成功解绑', icon: 'success' });
              this.setData({ showUnbindModal: false });
              // 重新加载数据，如果全解绑了会自动回首页
              this.loadTeacherData();
              
              // 逻辑保护：如果此时已经没有任何班级了，闪回首页
              const checkStatus = await wx.cloud.callFunction({ name: 'tutorAction', data: { action: 'getMyStatus' } });
              if (!checkStatus.result.createdClass && (!checkStatus.result.joinedClasses || checkStatus.result.joinedClasses.length === 0)) {
                wx.reLaunch({ url: '/pages/index' });
              }
            }
          } catch (err) {
            wx.showToast({ title: '操作失败', icon: 'none' });
          } finally {
            wx.hideLoading();
          }
        }
      }
    });
  },

  // 💡 全量新增：WXML 绑定的点击处理函数
  handleUnbindSelect(e) {
    const { id, name, iscreator } = e.currentTarget.dataset;
    this.executeClassUnbind(id, name, iscreator);
  },

  closeUnbindModal() {
    this.setData({ showUnbindModal: false });
  },
  // --- 💡 核心：查看花名册 ---
  // --- 💡 核心修复：查看花名册 (全量替换) ---
  // 💡 4. 彻底替换：查看作业（分流：直跳或选班）
  async viewRoster(e) {
    const task = e.currentTarget.dataset.item;
    // 如果是发给多班的作业，且关联了多个班级，弹窗选班（复用之前的逻辑）
    if (task.relatedClasses && task.relatedClasses.length > 1) {
      const pickerList = task.relatedClasses.map(rel => {
        const classInfo = this.data.managedClasses.find(c => c._id === rel.classId);
        return {
          ...rel,
          className: classInfo ? classInfo.className : '未知班级',
          schoolName: classInfo ? classInfo.schoolName : ''
        };
      });
      this.setData({
        showClassPicker: true,
        pickerClasses: pickerList,
        pendingTaskCategory: task.category
      });
    } else {
      // 💡 只有一个班级或只有当前班级，直接进去
      const taskId = task.relatedClasses ? task.relatedClasses[0].taskId : task._id;
      const classId = task.relatedClasses ? task.relatedClasses[0].classId : task.classId;
      this.executeViewClassRoster(taskId, classId, task.category);
    }
  },

  // 💡 全量替换：查看具体学生详情 (增加照片过滤逻辑)
  async viewStudentWork(e) {
    const openid = e.currentTarget.dataset.openid;
    const taskId = this.data.currentTaskId;
    wx.showLoading({ title: '加载作品...' });
    try {
      const taskRes = await db.collection('tutor_tasks').doc(taskId).get();
      const student = this.data.rosterList.find(s => s.openid === openid);
      
      // 💡 核心修复：从混合的照片池中，过滤出属于当前学生的照片
      const studentWork = taskRes.data.items.map(it => {
        const isDone = it.finishedBy && it.finishedBy.includes(openid);
        // 过滤出该 openid 上传的图片 URL
        const myPhotos = (it.userProofs || [])
          .filter(p => p.openid === openid)
          .map(p => p.url);

        return {
          ...it,
          done: isDone,
          proofs: myPhotos // 将过滤后的照片覆盖进 proofs 供弹窗渲染
        };
      });

      this.setData({ 
        showStudentWork: true, 
        studentWorkItems: studentWork,
        currentStudentName: student.studentName
      });
    } catch (e) {
      wx.showToast({ title: '查看失败', icon: 'none' });
    } finally {
      wx.hideLoading();
    }
  },
  handleMediaTap(e) {
    const { url, type, all } = e.currentTarget.dataset;
    if (type === 'video') {
      wx.previewMedia({ sources: [{ url, type: 'video' }] });
    } else {
      wx.previewImage({ current: url, urls: all || [url] });
    }
  },

  closeRoster() { this.setData({ showRoster: false }); },
  closeWork() { this.setData({ showStudentWork: false }); },
  onPickerClassTap(e) {
    const { taskid, classid } = e.currentTarget.dataset;
    this.executeViewClassRoster(taskid, classid, this.data.pendingTaskCategory);
  },
  closeClassPicker() { this.setData({ showClassPicker: false }); },
  switchFamilyBindMode(e) {
    this.setData({ familyBindMode: e.currentTarget.dataset.mode, newFamilyId: '' });
  },

  // pages/teacher.js
  async submitFamilyBind() {
    const { newFamilyId, familyBindMode } = this.data;
    
    console.log("=== [前端日志] 准备提交开启家长模式 ===");
    console.log("当前 ID:", newFamilyId);
    console.log("当前模式:", familyBindMode);

    if (newFamilyId.length < 4) return wx.showToast({ title: 'ID太短', icon: 'none' });

    wx.showLoading({ title: '办理中...', mask: true });
    try {
      const res = await wx.cloud.callFunction({
        name: 'tutorAction',
        data: { 
          action: 'bindFamily', 
          role: 'parent', 
          mode: familyBindMode, 
          passcode: newFamilyId 
        }
      });

      console.log("=== [前端日志] 云函数返回结果 ===", res.result);

      wx.hideLoading();
      if (res.result && res.result.success) {
        wx.showToast({ title: '已开启' });
        this.setData({ showBindFamily: false });
        setTimeout(() => wx.reLaunch({ url: '/pages/parent' }), 1000);
      } else {
        const msg = res.result ? res.result.msg : '未知错误';
        wx.showModal({ title: '办理失败', content: msg, showCancel: false });
      }
    } catch (err) {
      wx.hideLoading();
      console.error("=== [前端日志] 调用云函数崩溃 ===", err);
      wx.showModal({ title: '系统错误', content: err.message, showCancel: false });
    }
  },
  deleteTask(e) {
    const id = e.currentTarget.dataset.id;
    // 从本地列表中找到该作业，判断它是否关联了多个班级
    const all = [...this.data.taskList, ...this.data.yesterdayTasks];
    const target = all.find(t => t._id === id);
    
    // 如果 relatedClasses 长度 > 1，说明是多班级同步作业
    const isMultiClass = target && target.relatedClasses && target.relatedClasses.length > 1;

    wx.showModal({
      title: '确认删除',
      content: isMultiClass ? '此作业已分发至多个班级，删除将同步撤回所有班级的该项作业。' : '作业删除后将无法找回，确认吗？',
      confirmColor: '#FF7675',
      success: (res) => {
        if (res.confirm) {
          wx.showLoading({ title: '正在撤回...', mask: true });
          wx.cloud.callFunction({
            name: 'tutorAction',
            data: { 
              action: 'deleteTask', 
              taskId: id 
            }
          }).then(res => {
            wx.hideLoading();
            if (res.result.success) {
              wx.showToast({ title: '已同步删除', icon: 'success' });
              this.loadTeacherData(); // 刷新列表
            }
          }).catch(err => {
            wx.hideLoading();
            wx.showToast({ title: '删除失败', icon: 'none' });
          });
        }
      }
    });
  },
  // --- 💡 核心补全 1：点击“查看打卡”进入具体班级名册 ---
  // --- 💡 核心补全 2：执行具体的名册查询（包含打钩状态判定） ---
  // 💡 全量替换：精准名册统计逻辑
  async executeViewClassRoster(taskId, classId, category) {
    this.setData({ showClassPicker: false });
    wx.showLoading({ title: '计算进度...', mask: true });
    try {
      const classRes = await db.collection('tutor_classes').doc(classId).get();
      const students = classRes.data.students || [];
      const taskRes = await db.collection('tutor_tasks').doc(taskId).get();
      const taskData = taskRes.data;
      const totalItems = taskData.items.length;

      const roster = students.map(s => {
        // 💡 核心修复：统计该生在 finishedBy 数组中出现的次数
        let doneCount = 0;
        taskData.items.forEach(item => {
          if (item.finishedBy && item.finishedBy.includes(s._openid)) {
            doneCount++;
          }
        });

        return {
          ...s,
          studentName: s.studentName,
          openid: s._openid,
          doneCount: doneCount,
          totalCount: totalItems,
          // 判定：只要做了一项就算“已参与”，全部做完算“已交”
          isStarted: doneCount > 0,
          isAllDone: (doneCount === totalItems && totalItems > 0)
        };
      });

      this.setData({ 
        showRoster: true, 
        rosterList: roster, 
        currentTaskId: taskId, 
        currentTaskName: category
      });
    } catch (err) {
      console.error(err);
      wx.showToast({ title: '加载失败', icon: 'none' });
    } finally {
      wx.hideLoading();
    }
  },
  previewImg(e) { wx.previewImage({ current: e.currentTarget.dataset.url, urls: e.currentTarget.dataset.all }); },

  openAudit() { this.setData({ showAuditModal: true }); },
  closeAudit() { this.setData({ showAuditModal: false }); },
  closeFamilyPop() { this.setData({ showBindFamily: false, newFamilyId: '' }); },
  stopBubble() {}
});