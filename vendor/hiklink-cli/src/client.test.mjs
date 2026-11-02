import assert from "node:assert/strict";
import test from "node:test";

import {
  applyQuery,
  authorizationValue,
  findAccessToken,
  joinApi,
} from "./client.mjs";

test("joins API paths under the hiklinkcliapi prefix", () => {
  const url = joinApi(
    "https://hiklink-blue.hikvision.com/hiklinkcliapi",
    "/im/message/send",
  );
  assert.equal(
    url.href,
    "https://hiklink-blue.hikvision.com/hiklinkcliapi/im/message/send",
  );
});

test("does not duplicate an absolute hiklinkcliapi path", () => {
  const url = joinApi(
    "https://hiklink-blue.hikvision.com/hiklinkcliapi",
    "/hiklinkcliapi/imfile/upload",
  );
  assert.equal(
    url.href,
    "https://hiklink-blue.hikvision.com/hiklinkcliapi/imfile/upload",
  );
});

test("keeps hikke paths on a separately selected origin", () => {
  const url = joinApi("https://hikke.hikvision.com.cn", "/hikkeapi/cli/project/templates");
  assert.equal(url.href, "https://hikke.hikvision.com.cn/hikkeapi/cli/project/templates");
});

test("finds a nested access token and omits an unobserved bearer prefix", () => {
  assert.equal(findAccessToken({ data: { accessToken: "abc" } }), "abc");
  assert.equal(authorizationValue("abc", ""), "abc");
  assert.equal(authorizationValue("abc", "Bearer"), "Bearer abc");
  const url = applyQuery(new URL("https://example.test/contacts"), {
    queryparams: "张三",
    size: 20,
    empty: "",
  });
  assert.equal(url.searchParams.get("queryparams"), "张三");
  assert.equal(url.searchParams.get("size"), "20");
  assert.equal(url.searchParams.get("empty"), null);
});
