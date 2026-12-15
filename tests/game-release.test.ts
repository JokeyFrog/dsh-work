import { test } from "node:test";
import assert from "node:assert/strict";
import type { GameCenterEntry } from "../src/game-center-types.js";
import { analyticsRows, qaCurrent, releaseChecks } from "../src/game-release.js";

test("release review tracks the build, distinguishes missing data and supports native projects", () => {
  const build = Date.parse("2026-12-10T07:00:00Z");
  const game: GameCenterEntry = {
    id:"game", title:"测试", projectId:"p", gamePath:"sub", template:"collector",
    dimension:"2d", orientation:"portrait", stage:"testing", stageMode:"auto", createdAt:1, updatedAt:1, timeline:[],
    qa:{testedAt:build-1,iosTested:true,androidTested:true,capsuleSafeOk:true,coldStartOk:true},
    compliance:{privacyChecked:true,ageRating:"8+",copyrightChecked:true,antiAddictionChecked:true,icpNumber:"local-test"},
    local:{exists:true,built:true,builtAt:new Date(build).toISOString(),versionsCount:1,qualityReady:true,
      playtestPassed:true,playtestAt:new Date(build-1).toISOString(),wxExported:true,
      slotsCustomized:0,slotsTotal:0,todosPending:0,todosRunning:0,todosDone:0,sourcesCount:0},
    wechat:{appid:"touristappid",lastSyncStatus:"partial",syncEnabled:true,syncIntervalMinutes:15},
  };
  assert.equal(qaCurrent(game),false);
  assert.deepEqual(releaseChecks(game).filter(c=>!c.done).map(c=>c.label), ["构建与试玩","微信包预检","微信 AppID","真机验收"]);
  game.qa!.testedAt = build+1;
  game.local.playtestAt = new Date(build+2).toISOString();
  game.local.preflightVerdict = "pass";
  game.wechat.appid = "wx0123456789abcdef";
  assert.ok(releaseChecks(game).every(c=>c.done));
  game.template = "native"; game.local.wxExported = false;
  assert.ok(releaseChecks(game).every(c=>c.done));
  assert.deepEqual(analyticsRows({source:"wechat-api",visitUv:0}).slice(0,2),[["访问人数",0,""],["新增用户",undefined,""]]);
});
