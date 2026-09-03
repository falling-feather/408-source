const store = require("../../services/backend");
const { requireAdmin } = require("../../utils/auth");
const { formatDateTime } = require("../../utils/presenters");

const ACTION_LABELS = {
  bind_wechat_identity: "绑定微信身份",
  update_profile: "更新个人资料",
  set_user_status: "调整成员状态",
  set_user_role: "调整成员权限",
  adjust_user_points: "人工调整积分",
  create_notice: "发布通知",
  update_notice: "编辑通知",
  revoke_notice: "撤回通知",
  create_task: "发布任务",
  update_task: "编辑任务",
  close_task: "关闭任务",
  withdraw_task: "撤销任务",
  delete_task_permanently: "永久删除任务",
  confirm_task_read: "确认阅读任务",
  submit_task: "提交任务材料",
  approve_task_submission: "通过任务材料",
  reject_task_submission: "驳回任务材料",
  reopen_task: "重新办理任务",
  complete_task: "完成任务",
  create_group: "创建小组",
  update_group: "编辑小组",
  delete_group: "删除小组",
  assign_group_member: "调整成员分组",
  set_group_leader: "设置小组长",
  apply_to_group: "申请加入小组",
  approve_group_application: "通过入组申请",
  reject_group_application: "驳回入组申请",
  create_competition: "发布比赛",
  update_competition: "编辑比赛",
  delete_competition: "删除比赛",
  join_individual: "以个人身份参赛",
  create_team: "创建参赛队伍",
  convert_individual_to_team: "转为组队参赛",
  invite_team_member: "邀请队员",
  create_team_share_invite: "生成分享邀请",
  join_team: "通过组队码加入",
  accept_team_invite: "接受组队邀请",
  decline_team_invite: "拒绝组队邀请",
  leave_team: "退出参赛队伍",
  submit_stage: "提交项目节点",
  request_stage_offline_approval: "申请线下审核",
  approve_stage: "通过项目节点",
  reject_stage: "驳回项目节点",
  create_attendance_rule: "创建打卡规则",
  update_attendance_rule: "编辑打卡规则",
  delete_attendance_rule: "删除打卡规则",
  reset_active_attendance: "重置进行中打卡",
  clock_in: "上班打卡",
  clock_out: "下班打卡",
  adjust_attendance: "修正打卡",
  resolve_attendance_anomaly: "处理打卡异常",
  remove_expired_active_attendance: "自动清除超时打卡",
  purge_all_active_attendance: "批量清除进行中打卡",
  export_attendance_excel: "导出打卡表",
  update_project_members: "调整项目成员",
  force_project_stage: "强制调度项目",
};

const TARGET_LABELS = {
  user: "成员",
  notice: "通知",
  task: "任务",
  group: "小组",
  group_application: "入组申请",
  competition: "比赛",
  project: "项目",
  attendance: "打卡",
  attendance_rule: "打卡规则",
  attendance_anomaly: "打卡异常",
  attendance_export: "打卡导出",
};

Page({
  data: { logs: [], total: 0, offset: 0, loading: false, hasMore: false },

  async onLoad() {
    if (!await requireAdmin()) return;
    await this.load(true);
  },

  async load(reset) {
    if (this.data.loading) return;
    const offset = reset ? 0 : this.data.offset;
    this.setData({ loading: true });
    try {
      const result = await store.getAuditLogs({ offset, limit: 50 });
      const next = (result.logs || []).map((entry) => Object.assign({}, entry, {
        actionLabel: ACTION_LABELS[entry.action] || entry.action,
        targetLabel: TARGET_LABELS[entry.targetType] || entry.targetType || "系统",
        timeText: formatDateTime(entry.createdAt),
      }));
      const logs = reset ? next : this.data.logs.concat(next);
      this.setData({
        logs,
        total: result.total,
        offset: logs.length,
        hasMore: logs.length < result.total,
      });
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
    } finally {
      this.setData({ loading: false });
    }
  },

  loadMore() { this.load(false); },
});
