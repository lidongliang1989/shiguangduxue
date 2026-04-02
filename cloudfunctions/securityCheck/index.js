const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_TYPE_ENV });

exports.main = async (event, context) => {
  const { content, fileID, buffer } = event;
  const { OPENID } = cloud.getWXContext();

  try {
    // 1. 文字检测
    if (content) {
      const res = await cloud.openapi.security.msgSecCheck({
        version: 2,
        openid: OPENID,
        scene: 1,
        content: String(content)
      });
      if (res.result.label !== 100) return { success: false, msg: '内容包含敏感词' };
    }

    // 2. 图片检测
    let imgBuffer = null;
    if (fileID) {
      const downloadRes = await cloud.downloadFile({ fileID: fileID });
      imgBuffer = downloadRes.fileContent;
    } else if (buffer) {
      imgBuffer = Buffer.from(buffer.data || buffer);
    }

    if (imgBuffer) {
      const imgRes = await cloud.openapi.security.imgSecCheck({
        media: { contentType: 'image/png', value: imgBuffer }
      });
      if (fileID) await cloud.deleteFile({ fileList: [fileID] });
      if (imgRes.errCode !== 0) return { success: false, msg: '图片包含违规内容' };
    }

    return { success: true };
  } catch (err) {
    if (fileID) await cloud.deleteFile({ fileList: [fileID] });
    console.error("检测失败:", err);
    // 对于非违规错误（如频率限制），可放行避免影响体验
    if (err.errCode === 45009) { // 频率超限
      return { success: true, msg: '检测服务繁忙，已放行' };
    }
    return { success: false, msg: "安全检测暂不可用", error: err.message };
  }
};