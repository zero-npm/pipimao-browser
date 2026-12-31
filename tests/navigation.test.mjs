import {partitionSavedWindows} from "../src/shared/window-limit.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeNavigation, isWebUrl } from "../src/shared/navigation.ts";
test("recognizes website addresses and retains explicit protocols", () => {
  assert.equal(normalizeNavigation("example.com"), "http://example.com/");
  assert.equal(
    normalizeNavigation(" https://example.com/a?q=1 "),
    "https://example.com/a?q=1",
  );
  assert.equal(
    normalizeNavigation("http://example.com"),
    "http://example.com/",
  );
  assert.equal(
    normalizeNavigation("example.com:8080/path"),
    "http://example.com:8080/path",
  );
});
test("local development addresses use HTTP", () => {
  assert.equal(
    normalizeNavigation("localhost:19100/test"),
    "http://localhost:19100/test",
  );
  assert.equal(normalizeNavigation("127.0.0.1:8000"), "http://127.0.0.1:8000/");
  assert.equal(normalizeNavigation("[::1]:8000"), "http://[::1]:8000/");
});
test("IP 地址栏默认 HTTP",()=>{assert.equal(normalizeNavigation("192.168.1.42:8080/game"),"http://192.168.1.42:8080/game");assert.equal(normalizeNavigation("[2001:db8::2]:8080"),"http://[2001:db8::2]:8080/");});
test("search keywords are encoded", () => {
  assert.equal(
    normalizeNavigation("皮皮猫 浏览器"),
    "https://www.baidu.com/s?wd=" + encodeURIComponent("皮皮猫 浏览器"),
  );
});
test("search follows the selected provider without interpreting keywords as code", () => {
  assert.equal(
    normalizeNavigation("皮皮猫 浏览器", "bing"),
    "https://www.bing.com/search?q=" + encodeURIComponent("皮皮猫 浏览器"),
  );
  assert.equal(
    normalizeNavigation("皮皮猫 浏览器", "baidu"),
    "https://www.baidu.com/s?wd=" + encodeURIComponent("皮皮猫 浏览器"),
  );
  assert.equal(
    normalizeNavigation("a < b", "google"),
    "https://www.google.com/search?q=" + encodeURIComponent("a < b"),
  );
  assert.equal(
    normalizeNavigation("example.com", "google"),
    "http://example.com/",
  );
});
test("rejects privileged schemes, credentials and control characters", () => {
  for (const value of [
    "javascript:alert(1)",
    "file:///C:/Windows",
    "data:text/html,hi",
    "ftp://example.com",
    "https://name:password@example.com",
    "https://exa\nmple.com",
    "",
  ])
    assert.throws(() => normalizeNavigation(value));
  assert.equal(isWebUrl("javascript:alert(1)"), false);
  assert.equal(isWebUrl("https://example.com"), true);
});
test("window quota keeps the selected tab and all excess definitions for later restoration",()=>{
  const rows=Array.from({length:14},(_,i)=>({id:String(i),scriptConfig:{name:String(i)}}));
  for(const limit of [1,10]){
    const {open,parked}=partitionSavedWindows(rows,"13",limit);
    assert.equal(open.length,limit);assert.ok(open.some(t=>t.id==="13"));
    assert.equal(parked.length,rows.length-limit);assert.equal(new Set([...open,...parked]).size,rows.length);
    assert.deepEqual(partitionSavedWindows([...open,...parked],"13",limit),{open,parked});
  }
});
