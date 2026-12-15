import type { GameCenterEntry, GameCenterWechatState } from "./game-center-types.js";

export function isOfficialWechatAppId(value?: string): value is string {
  return typeof value === "string" && /^wx[0-9a-f]{16}$/i.test(value.trim());
}

export function qaCurrent({qa, local}: GameCenterEntry) {
  const builtAt = Date.parse(local.builtAt ?? "");
  return Boolean(qa?.iosTested && qa.androidTested && qa.coldStartOk && qa.capsuleSafeOk &&
    qa.testedAt && (!Number.isFinite(builtAt) || qa.testedAt >= builtAt));
}

export function playtestCurrent({local}: GameCenterEntry) {
  const builtAt = Date.parse(local.builtAt ?? "");
  return local.playtestPassed === true && (!Number.isFinite(builtAt) || Date.parse(local.playtestAt ?? "") >= builtAt);
}

export interface ReleaseCheck {
  label: string;
  done: boolean;
  detail: string;
  action: "craft" | "publish" | "config" | "record" | "center";
}

// These are preparation checks, independent of the publisher's review decision.
export function releaseChecks(game: GameCenterEntry): ReleaseCheck[] {
  const { local, wechat, qa, compliance: c } = game;
  const checks: ReleaseCheck[] = [];
  const studio = game.template === "collector" || game.template === "voxel";
  if (studio) {
    const verified = local.built && local.qualityReady === true && playtestCurrent(game);
    checks.push({label: "构建与试玩", done: verified, action: "craft",
      detail: !local.built ? "缺少构建产物" : !playtestCurrent(game) ? "当前构建待试玩" :
        "品质" + (local.qualityGrade ? " " + local.qualityGrade : "待评估") + (local.qualityReady ? " · 已达标" : " · 待复核")});
  } else {
    checks.push({label: "本地工程", done: !!game.projectId && local.exists, action: "center",
      detail: !game.projectId || !local.exists ? "待绑定或扫描本地项目" : "已定位 · 需在开发者工具验证构建"});
  }
  const hasPackage = local.wxExported || (game.template === "native" && local.exists);
  checks.push({label: "微信包预检", done: hasPackage && local.preflightVerdict === "pass",
    action: studio ? "publish" : "center", detail: !hasPackage ? "未检测到微信包" :
      local.preflightVerdict ? {pass:"已通过", warn:"有警告待复核", fail:"未通过"}[local.preflightVerdict] : "待预检"});
  checks.push({label:"微信 AppID", done: isOfficialWechatAppId(wechat.appid), action:"config",
    detail:isOfficialWechatAppId(wechat.appid) ? "已填写正式格式" : "待配置正式 AppID"});
  const devices = [!qa?.iosTested && "iOS", !qa?.androidTested && "Android", !qa?.coldStartOk && "冷启动", !qa?.capsuleSafeOk && "胶囊避让"].filter(Boolean);
  checks.push({label:"真机验收", done:qaCurrent(game), action:"record",
    detail:devices.length ? "待测 " + devices.join("、") : qaCurrent(game) ? "双端通过" : "构建已更新或缺少测试时间，请复测"});
  const missing = [!c?.icpNumber?.trim() && "备案", !c?.copyrightChecked && "版权", !c?.privacyChecked && "隐私",
    (!c?.ageRating || c.ageRating === "none") && "适龄", !c?.antiAddictionChecked && "防沉迷"].filter(Boolean);
  checks.push({label:"合规登记", done:!missing.length, action:"record", detail:missing.length ? "待核对 " + missing.join("、") : "登记齐全"});
  return checks;
}

export const auditLabels = {none:"未提审", pending:"审核中", approved:"审核通过", rejected:"审核被驳回", withdrawn:"已撤回", delayed:"审核延后"};
export const releaseLabels = {unreleased:"未发布", live:"已上线", gray:"灰度中", offline:"已下架"};
export const uploadLabels = {uploaded:"已上传", confirmation_required:"待确认", failed:"上传失败"};

export function analyticsRows(a?: GameCenterWechatState["analytics"]) {
  return [
    ["访问人数", a?.visitUv, ""], ["新增用户", a?.visitUvNew, ""], ["打开次数", a?.sessionCnt, ""],
    ["人均停留", a?.stayTimeUv, " 秒"], ["分享人数", a?.shareUv, ""], ["浏览次数", a?.visitPv, ""],
    ["次日留存", a?.retainD1, "%"], ["7 日留存", a?.retainD7, "%"],
  ] as const;
}
