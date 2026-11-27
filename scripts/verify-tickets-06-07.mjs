import fs from "node:fs";
import assert from "node:assert/strict";

const base = "http://127.0.0.1:3000";
const createdResponse = await fetch(`${base}/api/activities`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    name: "浏览器验收·方案版本与红队评审",
    dateTime: "2026-12-03T19:00",
    type: "破冰团建",
    goal: "让 30 位同学在 90 分钟内完成合作任务并相互认识。",
    participantCount: 30,
    budget: 500,
    durationHours: 1.5,
    venueType: "教学楼空教室",
    preparationDays: 5,
    organizerCount: 3,
    candidateTimes: ["2026-12-03T19:00", "2026-12-03T20:00"],
  }),
});
assert.equal(createdResponse.status, 201);
const activity = await createdResponse.json();

const targets = await (await fetch("http://127.0.0.1:9222/json/list")).json();
const target = targets.find((item) => item.type === "page");
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve) => socket.addEventListener("open", resolve, { once: true }));
let id = 0;
const pending = new Map();
socket.addEventListener("message", (event) => {
  const message = JSON.parse(event.data);
  if (!message.id) return;
  const handler = pending.get(message.id);
  pending.delete(message.id);
  if (message.error) handler.reject(new Error(JSON.stringify(message.error)));
  else handler.resolve(message.result);
});
function send(method, params = {}) {
  const currentId = ++id;
  return new Promise((resolve, reject) => {
    pending.set(currentId, { resolve, reject });
    socket.send(JSON.stringify({ id: currentId, method, params }));
  });
}
async function evaluate(expression) {
  const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
  return result.result.value;
}
async function waitFor(expression, label) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (await evaluate(expression)) return;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  const pageText = await evaluate("document.body.innerText");
  throw new Error(`等待超时：${label}\n${pageText.slice(-3000)}`);
}
async function clickText(text) {
  await evaluate(`(() => { const button = [...document.querySelectorAll('button')].find((item) => item.textContent.trim() === ${JSON.stringify(text)}); if (!button) throw new Error('未找到按钮：${text}'); button.click(); return true; })()`);
}

await send("Page.enable");
await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: `${base}/a/${activity.organizerToken}` });
await waitFor(`document.body.innerText.includes('生成三个方案')`, "生成方案按钮");
await new Promise((resolve) => setTimeout(resolve, 800));
await clickText("生成三个方案");
await waitFor(`document.body.innerText.includes('选择高参与版')`, "方案选择按钮");
await clickText("选择高参与版");
await waitFor(`document.body.innerText.includes('当前 v1')`, "方案版本 1");
await clickText("编辑当前方案");
await evaluate(`(() => { const input = document.querySelector('#plan-name'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(input, '三人成队·浏览器修订'); input.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await clickText("保存为新版本");
await waitFor(`document.body.innerText.includes('当前 v2')`, "方案版本 2");
await clickText("生成红队评审");
await waitFor(`document.body.innerText.includes('现场缺少紧急联系人确认') || document.body.innerText.includes('缺少紧急联系人确认')`, "红队问题");
await waitFor(`document.querySelectorAll('.review-issue').length === 4`, "四项评审问题");
assert.equal(await evaluate(`document.querySelectorAll('.review-issue').length`), 4);
await clickText("编辑当前方案");
await evaluate(`(() => { const input = document.querySelector('#plan-name'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(input, '三人成队·再次修订'); input.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await clickText("保存为新版本");
await waitFor(`document.body.innerText.includes('旧评审失效')`, "旧评审失效提示");
assert.equal(await evaluate(`document.documentElement.scrollWidth <= document.documentElement.clientWidth`), true);
const screenshot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
fs.writeFileSync("data/verification-06-07.png", Buffer.from(screenshot.data, "base64"));
await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
await new Promise((resolve) => setTimeout(resolve, 300));
assert.equal(await evaluate(`document.documentElement.scrollWidth <= document.documentElement.clientWidth`), true);
console.log(JSON.stringify({ activityId: activity.activity.id, planVersions: 3, reviewIssues: 4, invalidation: true, desktopOverflow: false, mobileOverflow: false }));
socket.close();
