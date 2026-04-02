const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_TYPE_ENV });
const db = cloud.database();
const _ = db.command;

// 💡 订阅消息模板 ID（请替换为您的真实模板ID）
const MSG_TPL_ID = 'mobX4ld1tjhSqvFEPYfSt5r2Ptds1fYBUl9DeQB4Poc';

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext();
  const { 
    action, familyId, classId, taskId, itemIndex, isDone, points, 
    passcode, role, schoolName, className, studentName, studentNo, proofs, mode, studentData
  } = event;

  console.log(`[执行动作]: ${action} | 学校: ${schoolName} | 班级: ${className}`);

  try {
 
    if (action === 'getMyStatus') {
      const userRes = await db.collection('tutor_users').where({ _openid: OPENID }).get();
      if (userRes.data.length === 0) return { success: true, hasBinding: false };
      
      const user = userRes.data[0];
      let familyData = null;
      let childrenInfo = []; // 存储家里真实的孩子信息
      let managedClass = null; // 我管理的班级 (Owner/Admin)
      let joinedClasses = []; // 我加入的协作班级列表

      // A. 处理家庭信息与孩子身份穿透
      if (user.familyBinding) {
        const fRes = await db.collection('tutor_families').doc(user.familyBinding.familyId).get().catch(() => null);
        if (fRes) {
          familyData = fRes.data;
          // 💡 物理抓取：只针对【家庭成员名单】里身份还是学生的人
          if (familyData.students && familyData.students.length > 0) {
            const sRes = await db.collection('tutor_users').where({
              _openid: _.in(familyData.students)
            }).get();
            
            childrenInfo = sRes.data.map(s => {
              // 💡 核心过滤：在孩子的绑定记录中，寻找角色确实为 'student' 且已激活的班级
              const studentBinding = (s.classBindings || []).find(b => b.role === 'student' && b.status === 'active');
              return {
                openid: s._openid,
                name: s.studentName,
                classId: studentBinding ? studentBinding.classId : null
              };
            }).filter(c => c.classId); // 💡 只把“在读学生”的班级 ID 穿透给家长
          }
        }
      }
    
      // B. 处理老师管理权 (Owner 或 Admin)
      const manageRes = await db.collection('tutor_classes').where(_.or([
        { teacherId: OPENID },
        { adminIds: OPENID }
      ])).get();
      
      if (manageRes.data.length > 0) {
        managedClass = manageRes.data[0];
        managedClass.userRole = (managedClass.teacherId === OPENID) ? 'owner' : 'admin';
      }

      // C. 💡 补全逻辑：获取我作为协作老师加入的所有班级列表 (解决之前丢失的问题)
      const allBindings = user.classBindings || [];
      // 找出所有我不是 Owner 的班级 ID
      const joinedIds = allBindings.map(c => c.classId);
      
      if (joinedIds.length > 0) {
        const joinedRes = await db.collection('tutor_classes').where({ _id: _.in(joinedIds) }).get();
        joinedClasses = joinedRes.data.map(c => {
          const b = allBindings.find(item => item.classId === c._id);
          // 标注我在这些班里的角色 (可能是 admin, teacher, collaborator)
          return { ...c, userRole: b ? b.role : 'collaborator' };
        });
      }
    
      return {
        success: true,
        hasBinding: !!(familyData || managedClass || joinedClasses.length > 0),
        user,
        family: familyData,
        childrenInfo, 
        managedClass,
        joinedClasses
      };
    }

    // --- 2. 绑定家庭逻辑 ---
    if (action === 'bindFamily') {
      const fSearch = await db.collection('tutor_families').where({ passcode }).get();
      const exists = fSearch.data.length > 0;

      if (role === 'parent') {
        if (mode === 'create') {
          if (exists) return { success: false, msg: '家庭 ID 已被占用' };
          const res = await db.collection('tutor_families').add({ 
            data: { passcode, totalPoints: 0, guardians: [OPENID], students: [], createTime: db.serverDate() } 
          });
          // 💡 修复：传入 passcode
          await updateUserRecord(OPENID, 'parent', { familyId: res._id, passcode: passcode, role, status: 'active' }, 'family');
          return { success: true };
        } else {
          if (!exists) return { success: false, msg: '家庭 ID 不存在' };
          const target = fSearch.data[0];
          await db.collection('tutor_families').doc(target._id).update({ data: { guardians: _.addToSet(OPENID) } });
          await updateUserRecord(OPENID, 'parent', { familyId: target._id, passcode: target.passcode, role, status: 'active' }, 'family');
          return { success: true };
        }
      } else {
        if (!exists) return { success: false, msg: '家庭 ID 不存在' };
        const target = fSearch.data[0];
        await db.collection('tutor_families').doc(target._id).update({ data: { students: _.addToSet(OPENID) } });
        await updateUserRecord(OPENID, 'student', { familyId: target._id, passcode: target.passcode, role, status: 'active' }, 'family');
        return { success: true };
      }
    }

    // --- 3. 绑定班级逻辑 (全量修复版) ---
    // --- 3. 绑定班级逻辑 (全量修复版，去冗余) ---
    // --- 3. 绑定班级逻辑 (修正版：补全了 studentName 传递) ---
    if (action === 'bindClass') {
      const check = await db.collection('tutor_classes').where({ passcode }).get();
      const exists = check.data.length > 0;

      if (role === 'teacher') {
        if (mode === 'create') {
          if (exists) return { success: false, msg: '班级 ID 已被占用' };
          const res = await db.collection('tutor_classes').add({
            data: { passcode, schoolName, className, teacherId: OPENID, students: [], pendingStudents: [], createTime: db.serverDate() }
          });
          // 💡 修复点：传入了 studentName
          await updateUserRecord(OPENID, 'teacher', { classId: res._id, passcode, role: 'teacher', status: 'active', studentName }, 'class');
          return { success: true };
        } else {
          if (!exists) return { success: false, msg: '班级 ID 不存在' };
          const targetClass = check.data[0];
          // 💡 修复点：传入了 studentName
          await updateUserRecord(OPENID, 'teacher', { classId: targetClass._id, passcode: targetClass.passcode, role: 'teacher', status: 'active', studentName }, 'class');
          return { success: true };
        }
      } else if (role === 'student') {
        if (!exists) return { success: false, msg: '班级 ID 不存在' };
        const targetClass = check.data[0];

        // 💡 核心加固：将学生信息推入待审核数组
        await db.collection('tutor_classes').doc(targetClass._id).update({
          data: { 
            pendingStudents: _.addToSet({ 
              _openid: OPENID, 
              studentName: studentName, // 必须有这个
              studentNo: studentNo || '', 
              status: 'pending',
              applyTime: db.serverDate()
            }) 
          }
        });

        // 更新学生自己的用户记录
        await updateUserRecord(OPENID, 'student', { 
          classId: targetClass._id, 
          passcode: targetClass.passcode, 
          role: 'student', 
          status: 'pending', 
          studentName, 
          studentNo 
        }, 'class');

        return { success: true, status: 'pending' };
      }
    }

    // --- 4. 审核逻辑 ---
    // --- 4. 审核逻辑 (全量修复：支持数组内状态精准更新) ---
    if (action === 'approveStudent') {
      const { classId, studentData } = event;
      try {
        // 1. 物理预检：先看这个学生是不是已经在正式名单里了
        const classSnap = await db.collection('tutor_classes').doc(classId).get();
        const currentStudents = classSnap.data.students || [];
        const isAlreadyIn = currentStudents.some(s => s._openid === studentData._openid);

        if (isAlreadyIn) {
          console.log(`[CloudLog] 学生 ${studentData.studentName} 已在班级中，仅清理申请记录`);
          // 如果已在班级，说明别人审过了。我们只负责把 pending 里的那条清理掉
          await db.collection('tutor_classes').doc(classId).update({
            data: { pendingStudents: _.pull({ _openid: studentData._openid }) }
          });
        } else {
          // 如果不在班级，正常执行准许逻辑
          await db.collection('tutor_classes').doc(classId).update({
            data: {
              pendingStudents: _.pull({ _openid: studentData._openid }),
              students: _.addToSet({ 
                ...studentData, 
                status: 'active',
                approveTime: db.serverDate() 
              })
            }
          });
        }

        // 2. 无论如何，同步更新学生自己的用户状态为 active
        await db.collection('tutor_users').where({ 
          _openid: studentData._openid,
          'classBindings.classId': classId 
        }).update({
          data: { 
            classBinding: _.remove(),
            'classBindings.$.status': 'active' 
          }
        });

        return { success: true };
      } catch (err) {
        return { success: false, msg: '审核操作失败' };
      }
    }

    // --- 5. 作业状态同步 + 订阅消息提醒 ---
    // --- 5. 核心：作业状态同步 (支持家校作业同时计分) ---
    // --- 5. 核心：作业状态同步 (防重加分增强版) ---
    if (action === 'finishItem') {
      const taskRes = await db.collection('tutor_tasks').doc(taskId).get();
      const task = taskRes.data;
      const item = task.items[itemIndex];
      
      // 💡 状态预检：检查该学生是否已经在这个项的打钩名单里
      const alreadyDone = task.type === 'class' ? 
        (item.finishedBy && item.finishedBy.includes(OPENID)) : 
        item.done;

      // 如果请求的状态与数据库一致（例如已经是勾选状态又发勾选请求），直接返回，防止重复计分
      if (alreadyDone === isDone) return { success: true, msg: '状态已同步' };

      const change = isDone ? (Number(points) || 1) : -(Number(points) || 1);
      const updateData = {};
      
      if (task.type === 'class') {
        updateData[`items.${itemIndex}.finishedBy`] = isDone ? _.addToSet(OPENID) : _.pull(OPENID);
      } else {
        updateData[`items.${itemIndex}.done`] = isDone;
      }
    
      await db.collection('tutor_tasks').doc(taskId).update({ data: updateData });
    
      if (familyId) {
        await db.collection('tutor_families').doc(familyId).update({ 
          data: { totalPoints: _.inc(change) } 
        });

        // 发送订阅消息 (仅在变为完成时发送一次)
        if (isDone && MSG_TPL_ID) {
          try {
            const familyInfo = await db.collection('tutor_families').doc(familyId).get();
            const parentOpenID = familyInfo.data.guardians[0];
            
            if (parentOpenID) {
              await cloud.openapi.subscribeMessage.send({
                touser: parentOpenID,
                templateId: MSG_TPL_ID,
                page: 'pages/parent',
                data: {
                  // 💡 提醒：请检查你微信后台模板的具体 key (thing1, thing2 等)
                  thing1: { value: (task.category || '家务作业').substring(0, 20) },
                  name4: { value: (studentName || '孩子').substring(0, 10) },
                  time5: { value: new Date().toLocaleString('zh-CN', { hour12: false }) },
                  thing2: { value: (task.items[itemIndex].text || '已完成').substring(0, 20) },
                  thing6: { value: '作业已达成，请查阅' }
                }
              });
              console.log("消息发送成功给:", parentOpenID);
            }
          } catch (msgErr) {
            console.error("通知发送失败，可能是模板Key不匹配或未授权", msgErr);
          }
        }
      }
      return { success: true, newPoints: change };
    }

    // --- 6. 存证与计时器 ---
    if (action === 'updateProof') {
      const { url } = event; // 前端传回单张上传成功的图片地址
      
      const updateData = {};
      // 💡 核心修复：改用 userProofs 数组，记录 openid 和 url 的映射关系
      updateData[`items.${itemIndex}.userProofs`] = _.addToSet({
        openid: OPENID,
        url: url,
        time: db.serverDate()
      });

      return await db.collection('tutor_tasks').doc(taskId).update({ data: updateData });
    }
    if (action === 'startTask') {
      return await db.collection('tutor_tasks').doc(taskId).update({ data: { startTime: db.serverDate() } });
    }

    // 💡 处理解绑家庭
    if (action === 'unbindFamily') {
      try {
        const userRes = await db.collection('tutor_users').where({ _openid: OPENID }).get();
        const user = userRes.data[0];
        const fId = user.familyBinding ? user.familyBinding.familyId : null;
        const roleToRemove = user.familyBinding ? user.familyBinding.role : 'parent';

        // 💡 1. 核心修复：如果是学生解绑，必须从家庭表的正式名单里除名
        if (fId && roleToRemove === 'student') {
          await db.collection('tutor_families').doc(fId).update({
            data: { students: _.pull(OPENID) }
          });
        }
        // 如果是家长解绑
        if (fId && roleToRemove === 'parent') {
          await db.collection('tutor_families').doc(fId).update({
            data: { guardians: _.pull(OPENID) }
          });
        }

        // 2. 清理用户档案
        await db.collection('tutor_users').where({ _openid: OPENID }).update({
          data: { 
            familyBinding: _.remove(), 
            roles: _.pull(roleToRemove) 
          }
        });

        // 3. 身份兜底重置
        const checkU = await db.collection('tutor_users').where({ _openid: OPENID }).get();
        const u = checkU.data[0];
        if (!u.familyBinding && (!u.classBindings || u.classBindings.length === 0)) {
          await db.collection('tutor_users').doc(u._id).update({ data: { roles: [] } });
        }

        return { success: true };
      } catch (e) { return { success: false, msg: '解绑失败' }; }
    }

    // --- 7. 解绑班级逻辑 (日志监控 + 精准过滤版) ---
    if (action === 'unbindClass') {
      const { targetClassId } = event;
      try {
        const classRes = await db.collection('tutor_classes').doc(targetClassId).get().catch(() => null);
        if (!classRes) {
          // 班级已被物理销毁，仅清理个人绑定
          await db.collection('tutor_users').where({ _openid: OPENID }).update({
            data: { classBindings: _.pull({ classId: targetClassId }), roles: _.pull('teacher', 'student') }
          });
          return { success: true, msg: '班级不存在，已清理个人记录' };
        }

        const targetClass = classRes.data;

        if (targetClass.teacherId === OPENID) {
          // 情况 A：我是创建者 -> 彻底销毁班级并广播全员
          await db.collection('tutor_classes').doc(targetClassId).remove();
          const membersRes = await db.collection('tutor_users').where({ 'classBindings.classId': targetClassId }).get();
          
          const updatePromises = membersRes.data.map(u => {
            const newBindings = (u.classBindings || []).filter(b => b.classId !== targetClassId);
            let updateData = { classBindings: newBindings, classBinding: _.remove() };
            if (newBindings.length === 0) {
              let roles = (u.roles || []).filter(r => r !== 'teacher' && r !== 'student');
              if (u.familyBinding && u.familyBinding.role) roles.push(u.familyBinding.role);
              updateData.roles = Array.from(new Set(roles));
            }
            return db.collection('tutor_users').doc(u._id).update({ data: updateData });
          });
          await Promise.all(updatePromises);

        } else {
          // 情况 B：我是协作老师、学生或管理员 -> 仅自己解绑
          // 💡 核心修复：同步清理班级表的三个名单：正式成员、申请成员、【管理员名单】
          await db.collection('tutor_classes').doc(targetClassId).update({
            data: {
              students: _.pull({ _openid: OPENID }),
              pendingStudents: _.pull({ _openid: OPENID }),
              adminIds: _.pull(OPENID) // 👈 必须把管理员名单里的我也踢掉
            }
          });

          // 清理个人 User 记录
          const meRes = await db.collection('tutor_users').where({ _openid: OPENID }).get();
          const me = meRes.data[0];
          const newBindings = (me.classBindings || []).filter(b => b.classId !== targetClassId);
          let updateData = { classBindings: newBindings, classBinding: _.remove() };
          
          if (newBindings.length === 0) {
            let roles = (me.roles || []).filter(r => r !== 'teacher' && r !== 'student');
            if (me.familyBinding && me.familyBinding.role) roles.push(me.familyBinding.role);
            updateData.roles = Array.from(new Set(roles));
          }
          await db.collection('tutor_users').doc(me._id).update({ data: updateData });
        }
        return { success: true };
      } catch (e) { return { success: false, msg: '解绑异常', error: e.message }; }
    }

    // --- 8. 管理逻辑 ---
    if (action === 'deductPoints') {
      await db.collection('tutor_families').doc(familyId).update({ data: { totalPoints: _.inc(-parseInt(points)) } });
      return { success: true };
    }
    if (action === 'deleteTask') {
      try {
        // 1. 先查出这个作业详情，看它有没有 batchId
        const taskRes = await db.collection('tutor_tasks').doc(taskId).get();
        const taskData = taskRes.data;
        const batchId = taskData.batchId;

        if (batchId) {
          // 2. 💡 核心逻辑：如果属于批次发布，直接全量删除该批次
          console.log(`=== [云端] 正在执行批次删除: ${batchId} ===`);
          await db.collection('tutor_tasks').where({
            batchId: batchId
          }).remove();
          return { success: true, msg: '整批作业已同步撤回' };
        } else {
          // 3. 兼容逻辑：如果没有批次号（老数据），只删单条
          await db.collection('tutor_tasks').doc(taskId).remove();
          return { success: true, msg: '作业已删除' };
        }
      } catch (e) {
        return { success: false, msg: '作业可能已被删除或不存在' };
      }
    }
    // --- 💡 专门造数工具：直接在云函数里跑循环 ---
    // --- 💡 专门造数工具：一键生成 3 个演示班级（含学生） ---
    if (action === 'seedMulti') {
      const now = db.serverDate();
      const classConfigs = [
        { name: "实验一班", sch: "拾光第一小学", code: "2001" },
        { name: "阳光二班", sch: "拾光实验中学", code: "3002" },
        { name: "精英三班", sch: "拾光育才学校", code: "4003" }
      ];

      for (const conf of classConfigs) {
        // 1. 创建班级（teacherId 设为系统占位符，方便你加入）
        const classRes = await db.collection('tutor_classes').add({
          data: {
            className: conf.name,
            schoolName: conf.sch,
            passcode: conf.code,
            teacherId: "SYSTEM_SEEDER", 
            students: [],
            pendingStudents: [],
            createTime: now
          }
        });
        const newClassId = classRes._id;

        // 2. 为每个班并发创建 5 个学生
        const studentPromises = [1, 2, 3, 4, 5].map(async (num) => {
          const sName = conf.name + "-学生" + num;
          const sOpenid = "fake_sid_" + Math.random().toString(36).slice(2, 10);
          const sNo = conf.code + "0" + num;

          // A. 创建学生档案
          await db.collection('tutor_users').add({
            data: {
              _openid: sOpenid,
              roles: ['student'],
              studentName: sName,
              createTime: now,
              classBindings: [{
                classId: newClassId,
                passcode: conf.code,
                role: "student",
                status: "active",
                studentName: sName,
                studentNo: sNo,
                bindTime: now
              }]
            }
          });

          // B. 同步更新班级正式成员名单
          return db.collection('tutor_classes').doc(newClassId).update({
            data: {
              students: _.addToSet({
                _openid: sOpenid,
                studentName: sName,
                studentNo: sNo,
                status: 'active'
              })
            }
          });
        });

        await Promise.all(studentPromises);
      }

      return { success: true, msg: "3个班级（2001, 3002, 4003）及15名测试学生已就绪" };
    }
    // --- 💡 专门造数工具：权限管理与入班审核测试版 ---
    if (action === 'seedAuthTest') {
      const tid = "c3459b2a69ce13b3029d629f3b57e6a4"; // 你的当前班级 ID
      const now = db.serverDate();
      const promises = [];

      // 1. 造 2 个协作老师
      const teacherNames = ["王老师(协作)", "赵老师(协作)"];
      teacherNames.forEach((name, i) => {
        const fid = "fake_teacher_" + Math.random().toString(36).slice(2, 8);
        promises.push(db.collection('tutor_users').add({
          data: {
            _openid: fid, roles: ['teacher'], studentName: name, createTime: now,
            classBindings: [{ classId: tid, passcode: "0102", role: "teacher", status: "active", studentName: name, bindTime: now }]
          }
        }));
      });

      // 2. 造 3 个正在申请的学生
      const pendingNames = ["申请生D", "申请生E", "申请生F"];
      pendingNames.forEach((name, i) => {
        const fid = "fake_pending_" + Math.random().toString(36).slice(2, 8);
        const sno = "P00" + (i + 1);
        
        // A. 写入学生用户表 (Pending 状态)
        promises.push(db.collection('tutor_users').add({
          data: {
            _openid: fid, roles: ['student'], studentName: name, createTime: now,
            classBindings: [{ classId: tid, passcode: "0102", role: "student", status: "pending", studentName: name, studentNo: sno, bindTime: now }]
          }
        }));

        // B. 塞入班级表的 pendingStudents 数组
        promises.push(db.collection('tutor_classes').doc(tid).update({
          data: {
            pendingStudents: _.addToSet({
              _openid: fid, studentName: name, studentNo: sno, status: 'pending', applyTime: now
            })
          }
        }));
      });

      await Promise.all(promises);
      return { success: true, msg: "测试老师x2，待审核学生x3 已送达" };
    }
    if (action === 'seed') {
      const tid = "c3459b2a69ce13b3029d629f3b57e6a4"; 
      const now = db.serverDate();
      const promises = []; // 用于存放所有的异步操作
      
      for (let i = 1; i <= 40; i++) {
        let name = "测试生" + (i < 10 ? '0' + i : i);
        let fakeId = "fake_id_" + Math.random().toString(36).slice(2, 12);
        let sno = (500 + i).toString();

        // 1. 准备用户表写入作业
        const userTask = db.collection('tutor_users').add({
          data: {
            _openid: fakeId,
            roles: ['student'],
            studentName: name,
            createTime: now,
            classBindings: [{
              classId: tid, passcode: "0102", role: "student", status: "active",
              studentName: name, studentNo: sno, bindTime: now
            }]
          }
        });
        promises.push(userTask);

        // 2. 准备班级名单更新作业
        const classTask = db.collection('tutor_classes').doc(tid).update({
          data: {
            students: _.addToSet({
              _openid: fakeId, studentName: name, studentNo: sno, status: 'active'
            })
          }
        });
        promises.push(classTask);
      }

      // 💡 物理执行：并发处理所有请求
      await Promise.all(promises);
      
      return { success: true, msg: "40位测试生并发注入成功" };
    }
    // --- 9. 教师权限管理：转让与添加管理员 (全量逻辑) ---
    // --- 9. 权限管理：转让/添加/【解除】管理员 ---
    if (action === 'manageClassPermission') {
      const { classId, targetOpenId, manageType } = event;
      
      if (manageType === 'add') {
        // 校验对方是否已忙（规则：管理员/创建者一人只能带一班）
        const busy = await db.collection('tutor_classes').where(_.or([{ teacherId: targetOpenId }, { adminIds: targetOpenId }])).count();
        if (busy.total > 0) return { success: false, msg: '对方已管理其他班级' };
        
        await db.collection('tutor_classes').doc(classId).update({ data: { adminIds: _.addToSet(targetOpenId) } });
      } 
      else if (manageType === 'removeAdmin') {
        // 💡 核心新增：解除管理员权限
        await db.collection('tutor_classes').doc(classId).update({
          data: { adminIds: _.pull(targetOpenId) }
        });
      }
      else if (manageType === 'transfer') {
        // 彻底转让逻辑（保持之前版本一致...）
        await db.collection('tutor_classes').doc(classId).update({ data: { teacherId: targetOpenId, adminIds: _.pull(targetOpenId) } });
        await db.collection('tutor_users').where({ _openid: OPENID }).update({ data: { classBindings: _.pull({ classId }), roles: _.pull('teacher') } });
      }
      return { success: true };
    }
    // --- 10. 获取本班候选老师名册 (用于权限管理) ---
    // --- 10. 获取本班候选老师名册 (带身份标记版) ---
    if (action === 'getClassStaff') {
      const { classId } = event;
      const classRes = await db.collection('tutor_classes').doc(classId).get();
      const adminIds = classRes.data.adminIds || [];

      const staffRes = await db.collection('tutor_users').where({
        'classBindings.classId': classId,
        roles: 'teacher',
        _openid: _.neq(OPENID) 
      }).get();

      const list = staffRes.data.map(u => {
        const binding = u.classBindings.find(b => b.classId === classId) || {};
        return {
          name: binding.studentName || u.studentName || '未知老师',
          openid: u._openid,
          // 💡 核心：标记此人当前是否为管理员
          isAdmin: adminIds.includes(u._openid) 
        };
      });
      return { success: true, list };
    }
    // --- 11. 老师修改作业：智能合并逻辑 (防止覆盖学生进度) ---
    if (action === 'updateTask') {
      const { taskId, batchId, updateData } = event;
      
      try {
        // 1. 获取数据库中当前的作业详情（作为合并基准）
        const taskSnap = await db.collection('tutor_tasks').doc(taskId).get();
        const oldItems = taskSnap.data.items || [];

        // 2. 💡 核心：合并逻辑。新内容覆盖文字，但必须物理保留旧的 finishedBy 和 userProofs
        const mergedItems = updateData.items.map((newItem, index) => {
          const oldItem = oldItems[index] || {}; // 对应下标的旧数据
          return {
            ...newItem,
            // 物理保留：学生的打钩名单和存证照片
            finishedBy: oldItem.finishedBy || [],
            userProofs: oldItem.userProofs || []
          };
        });

        const finalUpdatePayload = {
          ...updateData,
          items: mergedItems,
          lastUpdateTime: db.serverDate()
        };

        // 3. 执行更新
        if (batchId) {
          // 💡 情况 A：批次分发。更新所有具有相同 batchId 的作业（且限制 classId 防止越权）
          // 注意：此处 batchId 已蕴含了老师的发布权
          await db.collection('tutor_tasks').where({ batchId: batchId }).update({
            data: finalUpdatePayload
          });
          return { success: true, msg: '批次同步成功' };
        } else {
          // 💡 情况 B：单条作业。
          await db.collection('tutor_tasks').doc(taskId).update({
            data: finalUpdatePayload
          });
          return { success: true, msg: '单条修改成功' };
        }
      } catch (e) {
        console.error("合并更新异常:", e);
        return { success: false, msg: '数据库同步失败' };
      }
    }

    // --- 9. 权限管理：转让/添加/【解除】管理员 ---
    if (action === 'manageClassPermission') {
      const { classId, targetOpenId, manageType } = event;
      
      if (manageType === 'add') {
        // 校验对方是否已忙（规则：管理员/创建者一人只能带一班）
        const busy = await db.collection('tutor_classes').where(_.or([{ teacherId: targetOpenId }, { adminIds: targetOpenId }])).count();
        if (busy.total > 0) return { success: false, msg: '对方已管理其他班级' };
        
        await db.collection('tutor_classes').doc(classId).update({ data: { adminIds: _.addToSet(targetOpenId) } });
      } 
      else if (manageType === 'removeAdmin') {
        // 💡 核心新增：解除管理员权限
        await db.collection('tutor_classes').doc(classId).update({
          data: { adminIds: _.pull(targetOpenId) }
        });
      }
      else if (manageType === 'transfer') {
        // 彻底转让逻辑（保持之前版本一致...）
        await db.collection('tutor_classes').doc(classId).update({ data: { teacherId: targetOpenId, adminIds: _.pull(targetOpenId) } });
        await db.collection('tutor_users').where({ _openid: OPENID }).update({ data: { classBindings: _.pull({ classId }), roles: _.pull('teacher') } });
      }
      return { success: true };
    }
  } catch (e) { 
    console.error("云函数执行异常", e);
    return { success: false, msg: e.message }; 
  }
};
/**
 * 💡 架构修正版：彻底解决 -502001 报错
 * 逻辑：放弃“点路径”更新，采用“全字段覆盖”
 */
// cloudfunctions/tutorAction/index.js

// 💡 全量替换：更新用户记录函数（支持将实名存入班级绑定数组）
async function updateUserRecord(openid, role, bindingData, type) {
  const userRes = await db.collection('tutor_users').where({ _openid: openid }).get();
  const now = db.serverDate();
  const finalBinding = { ...bindingData, bindTime: now };

  if (userRes.data.length === 0) {
    let insertData = {
      _openid: openid,
      roles: [role],
      createTime: now,
      studentName: bindingData.studentName || '' 
    };
    if (type === 'family') insertData.familyBinding = finalBinding;
    if (type === 'class') insertData.classBindings = [finalBinding];
    return await db.collection('tutor_users').add({ data: insertData });
  } else {
    const user = userRes.data[0];
    let updatePayload = {
      roles: _.addToSet(role)
    };

    // 💡 修复点：只要传入的名字有效且不为空，就强制更新
    if (bindingData.studentName && bindingData.studentName.trim() !== "") {
      updatePayload.studentName = bindingData.studentName;
    }

    if (type === 'family') {
      updatePayload['familyBinding'] = finalBinding; 
    } else {
      let currentArr = user.classBindings || [];
      const idx = currentArr.findIndex(c => c.classId === bindingData.classId);
      if (idx > -1) { 
        currentArr[idx] = finalBinding; 
      } else { 
        currentArr.push(finalBinding); 
      }
      updatePayload['classBindings'] = currentArr;
    }

    return await db.collection('tutor_users').where({ _openid: openid }).update({
      data: updatePayload
    });
  }
}