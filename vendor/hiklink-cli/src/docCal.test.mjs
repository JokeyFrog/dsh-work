import assert from "node:assert/strict";
import test from "node:test";

import {
  collaboratorType,
  filenameFromDisposition,
  folderQuery,
  freeQuery,
  scheduleBody,
} from "./docCal.mjs";

test("folder listing uses the recovered rank query names", () => {
  assert.deepEqual(folderQuery({ "folder-token": "tok", "sort-by": "name", order: "asc" }), {
    folderToken: "tok",
    rankColumn: "name",
    rankOrder: "asc",
  });
});

test("schedule create renames location and description and fills observed defaults", () => {
  assert.deepEqual(
    scheduleBody({
      title: "评审",
      start: "2026-10-28 09:00:00",
      end: "2026-10-28 10:00:00",
      "calendar-no": "cal-1",
      attendees: "a,b",
      location: "会议室",
      description: "议程",
      "is-full-day": "N",
    }),
    {
      title: "评审",
      startTime: Date.parse("2026-10-28T09:00:00+08:00"),
      endTime: Date.parse("2026-10-28T10:00:00+08:00"),
      calendarNo: "cal-1",
      isFullDay: "N",
      attendees: "a,b",
      attendeeUidList: ["a", "b"],
      address: "会议室",
      scheduleDesc: "议程",
      scheduleLabel: "NORMAL",
      alertTime: "NINE_CURR_DAY",
      endType: "ONCE",
    },
  );
});

test("free-time query uses queryParam and the observed default limit", () => {
  assert.equal(freeQuery({ user: "zhangsan" }).queryParam, "zhangsan");
  assert.equal(freeQuery({ user: "zhangsan", start: "2026-10-28 09:00:00" }).start, "2026-10-28 09:00:00");
  assert.equal(freeQuery({ user: "zhangsan" }).startTime, undefined);
  assert.equal(freeQuery({ user: "zhangsan" }).limit, "100");
  assert.equal(collaboratorType("user"), "USER");
  assert.equal(collaboratorType("chat"), "CHAT");
  assert.equal(
    filenameFromDisposition("attachment; filename*=UTF-8''%E7%BA%AA%E8%A6%81.txt"),
    "纪要.txt",
  );
});
