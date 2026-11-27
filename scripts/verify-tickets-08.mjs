import fs from "node:fs";
import assert from "node:assert/strict";

const base = process.env.VERIFY_BASE_URL ?? "http://127.0.0.1:3000";
const startedAt = Date.now();

async function request(path, options = {}) {
  const response = await fetch(`${base}${path}`, options);
  const text = await response.text();
  let body;
  try { body = JSON.parse(text); } catch { body = text; }
  if (!response.ok) throw new Error(`${options.method ?? "GET"} ${path} -> ${response.status}: ${typeof body === "string" ? body : body.error}`);
  return { response, body };
}

const created = await request("/api/activities", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    name: "真实 AI 验收·秋日班级共创夜",
    dateTime: "2026-12-03T19:00",
    type: "破冰团建",
    goal: "让 30 位同学在 90 分钟内完成一次小组共创并相互认识。",
    participantCount: 30,
    budget: 500,
    durationHours: 1.5,
    venueType: "教学楼空教室",
    preparationDays: 5,
    organizerCount: 3,
    candidateTimes: ["2026-12-03T19:00", "2026-12-03T20:00"],
    dietaryNeeds: "预置 1 份坚果过敏",
    otherConstraints: "教学楼 204",
  }),
});
const activity = created.body;
const organizerPath = `/api/activities/${activity.organizerToken}`;

const planStartedAt = Date.now();
const plans = await request(`${organizerPath}/plans`, { method: "POST" });
const planDurationMs = Date.now() - planStartedAt;
assert.equal(plans.body.plans.length, 3);
await request(`${organizerPath}/plan-version`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ kind: "高参与版" }),
});

const reviewStartedAt = Date.now();
const reviewed = await request(`${organizerPath}/reviews`, { method: "POST" });
const reviewDurationMs = Date.now() - reviewStartedAt;
const review = reviewed.body.review;
assert.ok(review.issues.length >= 4);
let acceptedP2 = false;
for (const issue of review.issues) {
  const accept = issue.severity === "P2" && !acceptedP2;
  if (accept) acceptedP2 = true;
  await request(`${organizerPath}/reviews/${issue.id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ status: accept ? "accepted_risk" : "resolved", note: accept ? "现场由主持人灵活调整，并保留替代环节" : "已按建议修改方案并完成人工核实" }),
  });
}
await request(`${organizerPath}/preferences`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ open: true }),
});
const finalized = await request(`${organizerPath}/final-pack`, { method: "POST" });
assert.equal(finalized.response.status, 201);
const pack = finalized.body.pack;
assert.equal(Object.keys(pack.sections).length, 10);
assert.equal(finalized.body.activity.preferencesOpen, false);

const jsonExport = await request(`${organizerPath}/final-pack/export?format=json`);
assert.equal(jsonExport.body.id, pack.id);
assert.equal(jsonExport.body.planVersion.id, pack.planVersion.id);
assert.equal(jsonExport.body.review.id, pack.review.id);
const markdownExport = await fetch(`${base}${organizerPath}/final-pack/export?format=markdown`);
assert.equal(markdownExport.status, 200);
const markdown = await markdownExport.text();
assert.equal((markdown.match(/^## \d+\./gm) ?? []).length, 10);
assert.ok(markdown.includes(pack.sections.finalPlan.name));

const targets = await (await fetch("http://127.0.0.1:9222/json/list")).json();
const target = targets.find((item) => item.type === "page");
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve) => socket.addEventListener("open", resolve, { once: true }));
let id = 0;
const pending = new Map();
const exceptions = [];
socket.addEventListener("message", (event) => {
  const message = JSON.parse(event.data);
  if (message.method === "Runtime.exceptionThrown") exceptions.push(message.params.exceptionDetails.text);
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
async function noOverflow(label) {
  assert.equal(await evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth"), true, `${label} 横向溢出`);
}
async function clickText(text) {
  await evaluate(`(() => { const button = [...document.querySelectorAll('button')].find((item) => item.textContent.trim() === ${JSON.stringify(text)}); if (!button) throw new Error('未找到按钮：${text}'); button.click(); return true; })()`);
}

await send("Page.enable");
await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: `${base}/a/${activity.organizerToken}` });
await waitFor("document.body.innerText.includes('已锁定修订')", "执行包定稿状态");
await new Promise((resolve) => setTimeout(resolve, 800));
assert.equal(await evaluate("document.querySelectorAll('.a-pack-list li').length"), 10);
assert.equal(await evaluate("[...document.querySelectorAll('.a-pack-list a')].filter((item) => item.textContent.includes('执行包') || item.textContent.includes('概览')).length > 0"), true);
await noOverflow("编排台桌面端");

await send("Page.navigate", { url: `${base}/a/${activity.organizerToken}/pack` });
await waitFor("document.querySelectorAll('.pack-section').length === 10", "执行包十部分");
assert.equal(await evaluate("document.querySelectorAll('.pack-section').length"), 10);
assert.equal(await evaluate("document.body.innerText.includes('评审时间')"), true);
await noOverflow("执行包桌面端");
await send("Emulation.setEmulatedMedia", { media: "print" });
assert.equal(await evaluate("getComputedStyle(document.querySelector('.a-topbar')).display === 'none'"), true);
assert.equal(await evaluate("getComputedStyle(document.querySelector('.pack-synthetic')).display !== 'none'"), true);
assert.equal(await evaluate("document.querySelector('.pack-synthetic').textContent.includes('合成演示数据')"), true);
await send("Emulation.setEmulatedMedia", { media: "screen" });
const screenshot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
fs.mkdirSync("data", { recursive: true });
fs.writeFileSync("data/verification-08.png", Buffer.from(screenshot.data, "base64"));

await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
await new Promise((resolve) => setTimeout(resolve, 300));
await noOverflow("执行包移动端");
await send("Page.navigate", { url: `${base}/a/${activity.organizerToken}` });
await waitFor("document.body.innerText.includes('已锁定修订')", "移动端执行包面板");
await noOverflow("编排台移动端");

await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
await new Promise((resolve) => setTimeout(resolve, 300));
await clickText("复制修订版");
await waitFor("document.body.innerText.includes('当前 v2') && document.body.innerText.includes('旧评审失效')", "修订后版本与评审刷新");
assert.equal(await evaluate("document.querySelectorAll('.review-issue').length"), 0);

await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
await send("Page.navigate", { url: `${base}/p/${activity.participantToken}` });
await waitFor("document.body.innerText.includes('收集已经结束')", "参与者链接关闭提示");
assert.equal(await evaluate("document.querySelectorAll('input[type=checkbox]').length"), 0);
await noOverflow("参与者页移动端");
assert.deepEqual(exceptions, []);

console.log(JSON.stringify({
  activityId: activity.activity.id,
  realAi: true,
  planCount: plans.body.plans.length,
  planDurationMs,
  reviewIssueCount: review.issues.length,
  reviewDurationMs,
  acceptedP2,
  finalPackSections: Object.keys(pack.sections).length,
  lockedPlanVersion: pack.planVersion.version,
  exports: ["web", "markdown", "json", "print"],
  printSyntheticLabel: true,
  revisionRefreshed: true,
  participantLinkClosed: true,
  desktopOverflow: false,
  mobileOverflow: false,
  browserExceptions: exceptions.length,
  totalDurationMs: Date.now() - startedAt,
}));
socket.close();
