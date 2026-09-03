module.exports = {
  // 在微信公众平台“功能 > 订阅消息”申请模板后填写；需与云函数环境变量
  // TEAM_INVITE_TEMPLATE_ID 保持一致。留空时隐藏订阅入口，但站内邀请和分享邀请仍可用。
  teamInviteTemplateId: "",
  // 通知订阅同样需要成员在微信中主动授权；一次授权通常对应一次提醒。
  // 填写后需与云函数 NOTICE_TEMPLATE_ID 环境变量保持一致。
  noticeTemplateId: "",
};
