const db = wx.cloud.database();

Page({
  data: {
    hasChecked: false,
    showTeacherHub: false,
    showParentHub: false,
    showStudentHub: false,
    status: null,
    roleList: [
      { id: 'teacher', name: '我是老师', icon: '👩‍🏫', desc: '布置全班作业 / 审核申请', theme: 'blue' },
      { id: 'parent', name: '我是家长', icon: '🏠', desc: '布置家庭作业 / 奖励学分', theme: 'red' },
      { id: 'student', name: '我是学生', icon: '🎒', desc: '查看家校作业 / 拍照打钩', theme: 'green' }
    ]
  },

  onLoad() { this.checkUserStatus(); },

  // 💡 全量替换：首页身份核验跳转逻辑 (解决身份错乱问题)
  async checkUserStatus() {
    wx.showLoading({ title: '身份校验中...', mask: true });
    try {
      const res = await wx.cloud.callFunction({ name: 'tutorAction', data: { action: 'getMyStatus' } });
      wx.hideLoading();
      const result = res.result;

      if (result && result.hasBinding && result.user) {
        const { user, createdClass, joinedClasses } = result;
        
        const roles = user.roles || [];
        const fBind = user.familyBinding || null;
        const cBinds = user.classBindings || [];

        // --- 💡 核心逻辑修正：精准状态判定 ---

        // 1. 家长判定 (必须 active 且角色对上)
        if (fBind && fBind.role === 'parent' && fBind.status === 'active') {
          return wx.redirectTo({ url: '/pages/parent' });
        }

        // 2. 学生判定 (家庭活跃 或 班级中有任一 active 的学生绑定)
        const hasActiveFamilyStudent = fBind && fBind.role === 'student' && fBind.status === 'active';
        const hasActiveClassStudent = cBinds.some(b => b.role === 'student' && b.status === 'active');

        if (hasActiveFamilyStudent || hasActiveClassStudent) {
          return wx.redirectTo({ url: '/pages/student' });
        }

        // 3. 老师判定 (必须 roles 包含 teacher，且具备管理权)
        // 💡 修复点：排除掉数组里的学生身份，只有真正的老师角色才触发跳转
        const isTeacherRole = roles.indexOf('teacher') > -1;
        const hasTeacherManagedClass = !!createdClass || (joinedClasses && joinedClasses.some(c => c.userRole !== 'student'));
        
        if (isTeacherRole && hasTeacherManagedClass) {
          return wx.redirectTo({ url: '/pages/teacher' });
        }

        // 💡 4. 兜底：如果用户处于 Pending 状态，或者解绑后 roles 还没刷新
        // 强制停留在首页，显示角色选择贴纸
        console.log("=== [诊断] 当前用户不满足任何自动闪现条件，停留在首页 ===");
        this.setData({ status: result, hasChecked: true });
      } else {
        // 纯新用户
        this.setData({ hasChecked: true, status: null });
      }
    } catch (err) {
      console.error("首页核验异常:", err);
      wx.hideLoading();
      this.setData({ hasChecked: true });
    }
  },


  handleRoleClick(e) {
    const role = e.currentTarget.dataset.role;
    if (role === 'teacher') this.setData({ showTeacherHub: true });
    else if (role === 'parent') this.setData({ showParentHub: true });
    else if (role === 'student') this.setData({ showStudentHub: true });
  },

  goBind(e) {
    const { role, mode, type } = e.currentTarget.dataset;
    this.setData({ showTeacherHub: false, showParentHub: false, showStudentHub: false });

    // 💡 拦截重复申请
    if (role === 'student' && type === 'class') {
      const cBinds = this.data.status?.user?.classBindings || [];
      const isWaiting = cBinds.some(b => b.role === 'student' && b.status === 'pending');
      
      if (isWaiting) {
        return wx.showModal({ 
          title: '审核中 ⏳', 
          content: '您的班级入驻申请正在审核中，请联系老师通过。在此期间，您可以先绑定家庭 ID。', 
          showCancel: false 
        });
      }
    }

    wx.navigateTo({ url: `/pages/bind?role=${role}&mode=${mode || ''}&bindType=${type || ''}` });
  },

  stopBubble() {}
});