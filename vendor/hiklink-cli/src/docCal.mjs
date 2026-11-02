function present(value) {
  return value !== undefined && value !== null && value !== "";
}

function toEpochMillis(value) {
  if (!present(value) || /^\d{13}$/.test(String(value))) return value;
  const parsed = Date.parse(String(value).replace(" ", "T") + "+08:00");
  return Number.isNaN(parsed) ? value : parsed;
}

export function dropEmpty(record) {
  return Object.fromEntries(Object.entries(record).filter(([, value]) => present(value)));
}

export function splitCsv(value) {
  if (!present(value)) return undefined;
  return String(value)
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

export function collaboratorType(value) {
  if (!present(value)) return undefined;
  const normalized = String(value).toLowerCase();
  if (normalized === "user") return "USER";
  if (normalized === "chat") return "CHAT";
  return String(value);
}

export function folderQuery(flags) {
  return dropEmpty({
    folderToken: flags["folder-token"],
    rankColumn: flags["rank-column"] || flags["sort-by"],
    rankOrder: flags["rank-order"] || flags.order,
  });
}

export function scheduleBody(flags, { update = false } = {}) {
  const attendees = flags.attendees;
  const body = {
    title: flags.title,
    startTime: toEpochMillis(flags.start),
    endTime: toEpochMillis(flags.end),
    calendarNo: flags["calendar-no"],
    isFullDay: flags["is-full-day"] || (String(flags.start || "").includes(":") ? "N" : "Y"),
    attendees,
    attendeeUidList: splitCsv(attendees),
    address: flags.location,
    scheduleDesc: flags.description,
    scheduleNo: flags["schedule-no"],
  };
  if (!update) {
    body.scheduleLabel = flags["schedule-label"] || "NORMAL";
    body.alertTime = flags["alert-time"] || "NINE_CURR_DAY";
    body.endType = flags["end-type"] || "ONCE";
  }
  if (update && present(flags["calendar-no"])) body.calendarNoNew = flags["calendar-no"];
  if (update && present(attendees)) body.attendeeChange = true;
  return dropEmpty(body);
}

export function scheduleListQuery(flags) {
  return dropEmpty({
    calendarNoList: flags["calendar-no-list"] || flags["calendar-no"],
    startTime: flags.start,
    endTime: flags.end,
  });
}

export function freeQuery(flags) {
  return dropEmpty({
    queryParam: flags.user || flags["query-param"],
    limit: flags.limit || "100",
    start: flags.start,
    end: flags.end,
  });
}

export function filenameFromDisposition(header) {
  if (!header) return undefined;
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (encoded) {
    try {
      return decodeURIComponent(encoded[1]);
    } catch {
      return encoded[1];
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(header);
  return plain?.[1];
}
