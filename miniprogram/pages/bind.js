const db = wx.cloud.database();

Page({
  data: {
    role: '', 
    mode: '', 
    bindType: '',
    passcode: '', 
    schoolName: '', 
    className: '', 
    studentName: '', 
    studentNo: '',
    isProcessing: false
  },

  onLoad(options) {
    this.setData({ 
      role: options.role || '', 
      mode: options.mode || '', 
      bindType: options.bindType || '' 
    });
    const title = { teacher: '老师入驻', parent: '家长入驻', student: '学生入驻' }[options.role];
    if (title) wx.setNavigationBarTitle({ title });
  },
  
  async handleSubmit() {
    const { role, mode, bindType, passcode, schoolName, className, studentName, studentNo } = this.data;
    const code = passcode.trim();

    // 1. 基础校验
    if (code.length < 4) return wx.showToast({ title: 'ID需4-8位', icon: 'none' });

    // 💡 针对老师的校验：必须填姓名
    if (role === 'teacher' && !studentName.trim()) {
      return wx.showToast({ title: '请填写老师姓名', icon: 'none' });
    }

    // 针对老师创建模式的校验
    if (role === 'teacher' && mode === 'create') {
      if (!schoolName) return wx.showToast({ title: '请填写学校名', icon: 'none' });
      if (!className) return wx.showToast({ title: '请填写班级名', icon: 'none' });
    }

    // 针对学生的校验
    if (role === 'student' && bindType === 'class' && !studentName) {
      return wx.showToast({ title: '请填写学生姓名', icon: 'none' });
    }
    
    this.setData({ isProcessing: true });
    wx.showLoading({ title: '办理中...', mask: true });

    try {
      // 这里的逻辑：家长/学生绑家庭走 bindFamily，老师/学生入班走 bindClass
      const action = (role === 'parent' || (role === 'student' && bindType === 'family')) ? 'bindFamily' : 'bindClass';
      
      const res = await wx.cloud.callFunction({
        name: 'tutorAction',
        data: { 
          action, 
          role, 
          mode, 
          passcode: code, 
          schoolName, 
          className, 
          studentName, // 💡 老师的姓名通过这个字段传给云函数
          studentNo 
        }
      });

      if (res.result && res.result.success) {
        wx.showToast({ title: '办理成功', icon: 'success' });
        setTimeout(() => { wx.reLaunch({ url: '/pages/index' }); }, 1500);
      } else {
        const msg = res.result ? res.result.msg : '云服务响应异常';
        wx.showModal({ title: '办理失败', content: msg, showCancel: false });
      }
    } catch (err) {
      console.error(err);
      wx.showToast({ title: '网络异常', icon: 'none' });
    } finally {
      // 💡 无论成功还是失败，必须关闭 Loading 并释放按钮锁定
      this.setData({ isProcessing: false });
      wx.hideLoading();
    }
  }
});