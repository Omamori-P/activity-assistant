import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";

const base = process.env.VERIFY_BASE_URL ?? "http://127.0.0.1:3000";
const debugPort = Number(process.env.CHROME_DEBUG_PORT ?? 9333);
const chromePath = process.env.CHROME_PATH ?? [
  process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Google", "Chrome", "Application", "chrome.exe"),
  process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, "Google", "Chrome", "Application", "chrome.exe"),
  process.env["ProgramFiles"] && path.join(process.env["ProgramFiles"], "Google", "Chrome", "Application", "chrome.exe"),
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
].find(Boolean);
if (!chromePath || !fs.existsSync(chromePath)) throw new Error("未找到 Chrome，请设置 CHROME_PATH");

const outputDirectory = path.resolve("evaluation", "screenshots");
const runtimeDirectory = path.resolve("data");
const videoPath = path.resolve("evaluation", "demo-recording.webm");
const partialVideoPath = path.resolve("evaluation", "demo-recording.partial.webm");
const pdfPath = path.resolve("evaluation", "demo-execution-pack.pdf");
const openIssueSelector = ".review-issue:has(.button-row)";
fs.mkdirSync(outputDirectory, { recursive: true });
fs.mkdirSync(runtimeDirectory, { recursive: true });
fs.mkdirSync(path.dirname(videoPath), { recursive: true });
const profile = path.join(runtimeDirectory, "chrome-acceptance-12");
fs.rmSync(profile, { recursive: true, force: true });

const chrome = spawn(chromePath, [
  "--headless=new",
  `--remote-debugging-port=${debugPort}`,
  `--user-data-dir=${profile}`,
  "--no-first-run",
  "--no-default-browser-check",
  "--disable-background-networking",
  "about:blank",
], { stdio: "ignore" });

let socket;
let encoder;
let capturePromise;
let latestFrame;
let encoderError = "";
let recording = true;
let frames = 0;
const exceptions = [];
const serverErrors = [];
const apiResponses = new Map();
const requestUrls = new Map();
const stages = [];
const startedAt = Date.now();

async function getTarget() {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
      const target = targets.find((item) => item.type === "page");
      if (target) return target;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error("Chrome 调试端口启动超时");
}

const target = await getTarget();
socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener("open", resolve, { once: true });
  socket.addEventListener("error", reject, { once: true });
});
let commandId = 0;
const pending = new Map();
socket.addEventListener("message", (event) => {
  const message = JSON.parse(event.data);
  if (message.method === "Runtime.exceptionThrown") exceptions.push(message.params.exceptionDetails.text);
  if (message.method === "Page.screencastFrame") {
    latestFrame = Buffer.from(message.params.data, "base64");
    void send("Page.screencastFrameAck", { sessionId: message.params.sessionId }).catch(() => {});
  }
  if (message.method === "Network.requestWillBeSent" && message.params.request.method === "POST") {
    requestUrls.set(message.params.requestId, message.params.request.url);
  }
  if (message.method === "Network.responseReceived" && message.params.response.status >= 500) {
    serverErrors.push({ status: message.params.response.status, url: message.params.response.url });
  }
  if (message.method === "Network.responseReceived" && requestUrls.has(message.params.requestId)) {
    apiResponses.set(message.params.requestId, {
      url: message.params.response.url,
      status: message.params.response.status,
    });
  }
  if (!message.id) return;
  const handler = pending.get(message.id);
  pending.delete(message.id);
  if (message.error) handler.reject(new Error(JSON.stringify(message.error)));
  else handler.resolve(message.result);
});
let screenshotQueue = Promise.resolve();
function sendCommand(method, params = {}, timeoutMs = 30_000) {
  const id = ++commandId;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`CDP 命令超时：${method}`));
    }, timeoutMs);
    pending.set(id, {
      resolve: (value) => { clearTimeout(timer); resolve(value); },
      reject: (error) => { clearTimeout(timer); reject(error); },
    });
    socket.send(JSON.stringify({ id, method, params }));
  });
}
function send(method, params = {}, timeoutMs = 30_000) {
  if (method !== "Page.captureScreenshot") return sendCommand(method, params, timeoutMs);
  const result = screenshotQueue.then(() => sendCommand(method, params, timeoutMs));
  screenshotQueue = result.catch(() => {});
  return result;
}
async function evaluate(expression) {
  let result;
  try {
    result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  } catch (error) {
    throw new Error(`页面求值失败：${expression.slice(0, 160)}\n${error instanceof Error ? error.message : String(error)}`);
  }
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
  return result.result.value;
}
async function waitFor(expression, label, timeout = 180_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await evaluate(expression)) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  const body = (await evaluate("document.body.innerText")).slice(-3000)
    .replace(/\/(?:a|p)\/[^\s]+/g, (match) => `${match.slice(0, 3)}/[已隐藏]`);
  throw new Error(`等待超时：${label}\n${body}`);
}
async function navigate(url) {
  await send("Page.navigate", { url });
  await waitFor("document.readyState === 'complete' && document.body && document.body.innerText.length > 20", `页面加载 ${url}`);
  await new Promise((resolve) => setTimeout(resolve, 900));
}
async function viewport(width, height, mobile = false) {
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
  await new Promise((resolve) => setTimeout(resolve, 250));
}
async function noOverflow(label) {
  assert.equal(await evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth"), true, `${label} 横向溢出`);
}
async function clickText(text) {
  await waitFor(`(() => { const element = [...document.querySelectorAll('button, a')].find((item) => item.textContent.trim() === ${JSON.stringify(text)}); return !!element && !element.disabled; })()`, `控件可用：${text}`, 30_000);
  await evaluate(`(() => { const element = [...document.querySelectorAll('button, a')].find((item) => item.textContent.trim() === ${JSON.stringify(text)}); element.click(); return true; })()`);
}
async function setValue(selector, value) {
  await evaluate(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    if (!element) throw new Error('未找到输入框：${selector}');
    const prototype = element.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, ${JSON.stringify(String(value))});
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
    return element.value;
  })()`);
}
async function stage(name, detail = {}) {
  const elapsedMs = Date.now() - startedAt;
  stages.push({ name, elapsedMs, ...detail });
  console.log(JSON.stringify({ stage: name, elapsedMs, ...detail }));
}
async function screenshot(name) {
  const result = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  const file = path.join(outputDirectory, `${name}.png`);
  fs.writeFileSync(file, Buffer.from(result.data, "base64"));
  return file;
}
async function api(urlPath, options = {}) {
  const response = await fetch(`${base}${urlPath}`, options);
  const body = await response.json();
  if (!response.ok) throw new Error(`${urlPath} -> ${response.status}: ${body.error}`);
  return body;
}
async function lastPostBody(urlPath) {
  const deadline = Date.now() + 10_000;
  let entry;
  while (Date.now() < deadline) {
    entry = [...apiResponses.values()].reverse().find((item) => new URL(item.url).pathname === urlPath);
    if (entry) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (!entry) throw new Error(`未捕获 POST 响应：${urlPath}`);
  const requestId = [...apiResponses.entries()].reverse().find(([, item]) => item === entry)?.[0];
  const result = await send("Network.getResponseBody", { requestId });
  return JSON.parse(result.base64Encoded ? Buffer.from(result.body, "base64").toString("utf8") : result.body);
}
async function captureLoop() {
  while (recording) {
    if (!latestFrame) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      continue;
    }
    if (!encoder.stdin.write(latestFrame)) await new Promise((resolve) => encoder.stdin.once("drain", resolve));
    frames += 1;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}
async function stopRecording() {
  recording = false;
  await send("Page.stopScreencast").catch(() => {});
  if (capturePromise) {
    let timer;
    try {
      await Promise.race([
        capturePromise.catch(() => {}),
        new Promise((resolve) => { timer = setTimeout(resolve, 5_000); }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
  if (!encoder) return;
  if (encoder.exitCode === null) {
    const closed = new Promise((resolve) => encoder.once("close", resolve));
    let timer;
    encoder.stdin.end();
    try {
      await Promise.race([
        closed,
        new Promise((_, reject) => { timer = setTimeout(() => {
          encoder.kill();
          reject(new Error("录屏编码器关闭超时"));
        }, 10_000); }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
  if (encoder.exitCode !== 0 || encoderError) throw new Error(`录屏编码失败：${encoderError || `exit ${encoder.exitCode}`}`);
}
async function validateRecording() {
  const ffmpeg = process.env.FFMPEG_PATH ?? "ffmpeg";
  const decoder = spawn(ffmpeg, ["-v", "error", "-i", partialVideoPath, "-f", "null", "-"], { stdio: ["ignore", "ignore", "pipe"] });
  let decodeError = "";
  decoder.stderr.on("data", (chunk) => { decodeError = `${decodeError}${chunk}`.slice(-2000); });
  const exitCode = await new Promise((resolve) => decoder.once("close", resolve));
  if (exitCode !== 0 || decodeError) throw new Error(`录屏解码失败：${decodeError || `exit ${exitCode}`}`);
  fs.copyFileSync(partialVideoPath, videoPath);
  fs.rmSync(partialVideoPath, { force: true });
}

try {
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Network.enable");
  await viewport(1440, 1000);
  const ffmpegPath = process.env.FFMPEG_PATH ?? "ffmpeg";
  if (path.isAbsolute(ffmpegPath) && !fs.existsSync(ffmpegPath)) throw new Error("未找到 FFmpeg，请设置 FFMPEG_PATH");
  encoder = spawn(ffmpegPath, [
    "-y", "-v", "error", "-f", "image2pipe", "-framerate", "5", "-vcodec", "mjpeg", "-i", "pipe:0",
    "-an", "-c:v", "libvpx-vp9", "-b:v", "1200k", "-deadline", "good", "-cpu-used", "4", partialVideoPath,
  ], { stdio: ["pipe", "ignore", "pipe"] });
  encoder.on("error", (error) => { encoderError = error.message; });
  encoder.stdin.on("error", (error) => { encoderError = error.message; });
  encoder.on("close", (code) => { if (code !== 0 && !encoderError) encoderError = `FFmpeg exit ${code}`; });
  encoder.stderr.on("data", (chunk) => { encoderError = `${encoderError}${chunk}`.slice(-2000); });
  await send("Page.startScreencast", { format: "jpeg", quality: 68, maxWidth: 1440, maxHeight: 1000, everyNthFrame: 1 });
  capturePromise = captureLoop();

  await navigate(`${base}/`);
  await waitFor("[...document.querySelectorAll('button')].some((item) => item.textContent.includes('一键载入演示活动与偏好'))", "首页演示按钮");
  await clickText("一键载入演示活动与偏好");
  await waitFor("location.pathname.startsWith('/a/') && document.body.innerText.includes('重新开启收集') && [...document.querySelectorAll('button')].some((item) => item.textContent.trim() === '生成调整建议' && !item.disabled)", "一键演示载入到偏好关闭停点");
  assert.equal(await evaluate("document.querySelectorAll('.a-plan-table tbody tr').length"), 3);
  assert.equal(await evaluate("document.body.innerText.includes('8 / 100 份回答')"), true);
  assert.equal(await evaluate("document.body.innerText.includes('已锁定修订')"), false);
  assert.equal(await evaluate("document.body.innerText.includes('旧实验方案版本不支持读取')"), false);
  assert.equal(await evaluate("document.querySelectorAll('.review-issue').length"), 0);
  assert.equal(await evaluate("document.body.innerText.includes('硬冲突')"), true);
  assert.equal(await evaluate("document.body.innerText.includes('合成演示数据')"), true);
  await noOverflow("合成演示桌面端");
  await screenshot("acceptance-12-demo-desktop");
  await stage("完整演示载入到偏好关闭停点", { plans: 3, preferences: 8, reviewIssues: 0, finalPackSections: 0 });

  const demoResponse = await lastPostBody("/api/demo");
  const participantPath = `/p/${demoResponse.participantToken}`;
  await viewport(390, 844, true);
  await navigate(`${base}${participantPath}`);
  await waitFor("document.body.innerText.includes('收集已经结束')", "演示参与者链接关闭");
  assert.equal(await evaluate("document.body.innerText.includes('合成演示数据')"), true);
  await noOverflow("演示参与者移动端");
  await screenshot("acceptance-12-demo-mobile");
  await stage("手机查看偏好关闭状态");

  await viewport(390, 844, true);
  await navigate(`${base}/`);
  const future = new Date(Date.now() + 14 * 86_400_000 - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  const values = {
    "#name": "浏览器验收·新生合作实验室",
    "#dateTime": future,
    "#goal": "让 24 位同学通过两轮合作任务认识彼此，并共同产出一张班级活动地图。",
    "#participantCount": "24",
    "#budget": "300",
    "#durationHours": "2",
    "#venueType": "教学楼空教室",
    "#preparationDays": "3",
    "#organizerCount": "3",
  };
  for (const [selector, value] of Object.entries(values)) await setValue(selector, value);
  await clickText("创建活动并生成令牌");
  await waitFor("location.pathname.startsWith('/a/') && document.body.innerText.includes('尚未生成方案')", "浏览器创建活动");
  const liveOrganizerPath = await evaluate("location.pathname");
  const liveOrganizerApiPath = liveOrganizerPath.replace("/a/", "/api/activities/");
  const createResponse = await lastPostBody("/api/activities");
  const liveParticipantPath = `/p/${createResponse.participantToken}`;
  await noOverflow("手机创建简报");
  assert.equal(await evaluate("document.body.innerText.includes('合成演示数据')"), false);
  await screenshot("acceptance-12-create-mobile");
  await stage("手机创建简报");
  await viewport(1440, 1000);

  await clickText("生成三个方案");
  await waitFor("document.querySelectorAll('.a-plan-table tbody tr').length === 3 && ![...document.querySelectorAll('button')].some((item) => item.textContent.includes('AI 生成中'))", "真实 AI 三方案", 240_000);
  assert.equal(await evaluate("document.querySelectorAll('.a-plan-table tbody tr').length"), 3);
  await noOverflow("三方案桌面端");
  await screenshot("acceptance-12-real-plans");
  await stage("真实 AI 生成三方案", { opportunityCostRows: 3 });

  await clickText("选择高参与版");
  await waitFor("document.body.innerText.includes('当前 v1')", "选择方案版本");
  await clickText("开启偏好收集");
  await waitFor("[...document.querySelectorAll('button')].some((item) => item.textContent.trim() === '关闭收集')", "开启偏好收集");

  await viewport(390, 844, true);
  await navigate(`${base}${liveParticipantPath}`);
  await waitFor("document.querySelectorAll('input[type=checkbox]').length >= 4 && !document.querySelector('fieldset').disabled", "参与者表单");
  await evaluate("document.querySelectorAll('input[type=checkbox]')[0].click()");
  await evaluate("[...document.querySelectorAll('input[type=checkbox]')].find((item) => item.parentElement.textContent.includes('互动游戏')).click()");
  await setValue("#dietary", "花生过敏");
  await setValue("#notes", "希望有材料准备和记录角色可选。");
  await noOverflow("参与者表单移动端");
  await clickText("提交匿名偏好");
  await waitFor("document.body.innerText.includes('回答已匿名提交')", "匿名偏好提交");
  await screenshot("acceptance-12-participant-mobile");
  await stage("手机匿名提交偏好", { dietaryConflict: true });

  await viewport(1440, 1000);
  await navigate(`${base}${liveOrganizerPath}`);
  await waitFor("document.body.innerText.includes('当前 v1') && document.body.innerText.includes('1 / 100 份回答')", "组织者查看偏好");
  await clickText("刷新统计");
  await waitFor("document.body.innerText.includes('1 / 100 份回答')", "刷新偏好统计");
  assert.equal(await evaluate("document.body.innerText.includes('花生过敏')"), true);
  await stage("组织者接收偏好信号", { responses: 1 });

  await clickText("关闭收集");
  await waitFor("document.body.innerText.includes('偏好收集已关闭') && [...document.querySelectorAll('button')].some((item) => item.textContent.trim() === '重新开启收集')", "关闭偏好收集");
  await stage("偏好收集关闭");

  await clickText("编辑当前方案");
  await waitFor("!!document.querySelector('form.structured-plan-form')", "结构化方案编辑表单");
  await clickText("添加风险预案");
  await evaluate(`(() => {
    const risks = [...document.querySelectorAll('input')].filter((item) => item.getAttribute('aria-label')?.endsWith('触发条件'));
    const index = risks.length;
    for (const [suffix, value] of [['触发条件', '参与者花生过敏'], ['应对动作', '采购前逐项核对配料表，不提供含花生食品'], ['负责人', '后勤组']]) {
      const input = document.querySelector('input[aria-label="风险 ' + index + ' ' + suffix + '"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    return index;
  })()`);
  await evaluate(`(() => {
    const select = document.querySelector("select[aria-label='饮食限制覆盖动作']");
    select.value = select.options[select.options.length - 1].value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  await new Promise((resolve) => setTimeout(resolve, 200));
  await clickText("确认关联");
  await waitFor("document.body.innerText.includes('饮食限制 · 已覆盖')", "结构化冲突关联");
  await clickText("保存为新版本");
  await waitFor("document.body.innerText.includes('当前 v2') && document.body.innerText.includes('硬冲突已处理')", "保存方案并解除硬冲突", 30_000);
  await stage("方案修订解决硬冲突", { version: 2, conflictLink: true });

  await clickText("生成红队评审");
  await waitFor("document.querySelectorAll('.review-issue').length >= 4 && ![...document.querySelectorAll('button')].some((item) => item.textContent.includes('评审中'))", "真实 AI 红队评审", 240_000);
  const issueCount = await evaluate("document.querySelectorAll('.review-issue').length");
  assert.ok(issueCount >= 4);
  await screenshot("acceptance-12-real-review");
  await stage("真实 AI 红队评审", { issueCount });

  const hasP2 = await evaluate(`!!document.querySelector('${openIssueSelector} .pill.yellow')`);
  let acceptedP2 = false;
  while (await evaluate(`document.querySelectorAll('${openIssueSelector}').length > 0`)) {
    const accept = !acceptedP2 && await evaluate(`!!document.querySelector('${openIssueSelector}')?.querySelector('.pill.yellow')`);
    await evaluate(`(() => {
      const card = document.querySelector('${openIssueSelector}');
      const textarea = card.querySelector('textarea');
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(textarea, ${JSON.stringify(accept ? "接受现场轮换风险，由主持人为少数偏好同学提供材料员与记录员角色。" : "已按红队建议调整执行细节，并完成人工核实。")});
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await new Promise((resolve) => setTimeout(resolve, 200));
    const before = await evaluate(`document.querySelectorAll('${openIssueSelector}').length`);
    await evaluate(`(() => {
      const card = document.querySelector('${openIssueSelector}');
      const button = [...card.querySelectorAll('button')].find((item) => item.textContent.trim() === ${JSON.stringify(accept ? "接受风险" : "标记已解决")});
      if (!button) throw new Error('当前问题卡片缺少处理按钮');
      button.click();
    })()`);
    await waitFor(`document.querySelectorAll('${openIssueSelector}').length < ${before}`, "红队问题处理刷新");
    if (accept) acceptedP2 = true;
  }
  assert.equal(acceptedP2, hasP2, "P2 接受风险路径与评审结果不一致");
  await waitFor("document.body.innerText.includes('当前版本已满足定稿条件')", "红队问题全部处理");
  await stage("红队问题闭环", { issueCount, acceptedP2 });

  await clickText("定稿并生成执行包");
  await waitFor("document.body.innerText.includes('已锁定修订')", "定稿执行包");
  const packState = await api(`${liveOrganizerApiPath}/final-pack`);
  assert.equal(Object.keys(packState.pack.sections).length, 10);
  assert.equal(packState.readiness.canFinalize, true);
  assert.equal(packState.pack.synthetic, false);
  const jsonExport = await api(`${liveOrganizerApiPath}/final-pack/export?format=json`);
  assert.equal(jsonExport.id, packState.pack.id);
  assert.equal(jsonExport.planVersion.id, packState.pack.planVersion.id);
  assert.equal(jsonExport.review.id, packState.pack.review.id);
  const markdownResponse = await fetch(`${base}${liveOrganizerApiPath}/final-pack/export?format=markdown`);
  assert.equal(markdownResponse.status, 200);
  const markdownExport = await markdownResponse.text();
  assert.equal(markdownExport.includes(packState.pack.sections.overview.name), true);
  assert.equal((markdownExport.match(/^## \d+\./gm) ?? []).length, 10);
  await noOverflow("定稿编排台桌面端");
  await stage("定稿与一致导出", { sections: 10, exports: ["web", "markdown", "json"] });

  await clickText("查看完整执行包");
  await waitFor("location.pathname.endsWith('/pack') && document.querySelectorAll('.pack-section').length === 10", "执行包页面");
  assert.equal(await evaluate("document.querySelectorAll('.pack-section').length"), 10);
  assert.equal(await evaluate(`document.body.innerText.includes(${JSON.stringify(jsonExport.sections.finalPlan.name)})`), true);
  await noOverflow("执行包桌面端");
  await screenshot("acceptance-12-pack-desktop");
  await send("Emulation.setEmulatedMedia", { media: "print" });
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.no-print')).display"), "none");
  const pdf = await send("Page.printToPDF", { printBackground: true, paperWidth: 8.27, paperHeight: 11.69 });
  const pdfBuffer = Buffer.from(pdf.data, "base64");
  assert.equal(pdfBuffer.subarray(0, 5).toString("ascii"), "%PDF-");
  assert.ok(pdfBuffer.length > 10_000);
  fs.writeFileSync(pdfPath, pdfBuffer);
  await send("Emulation.setEmulatedMedia", { media: "screen" });
  await stage("打印样式与 PDF 导出", { pdfBytes: pdfBuffer.length });
  await viewport(390, 844, true);
  await noOverflow("执行包移动端");
  await screenshot("acceptance-12-pack-mobile");
  await navigate(`${base}${liveParticipantPath}`);
  await waitFor("document.body.innerText.includes('收集已经结束')", "真实活动参与者链接关闭");
  assert.equal(await evaluate("document.querySelectorAll('input').length"), 0);
  assert.equal(await evaluate("document.body.innerText.includes('合成演示数据')"), false);
  await noOverflow("定稿参与者移动端");
  await stage("桌面手机导出与链接关闭");

  assert.deepEqual(exceptions, []);
  assert.deepEqual(serverErrors, []);
  await stopRecording();
  await validateRecording();
  const durationMs = Date.now() - startedAt;
  assert.ok(durationMs < 600_000, `录屏超过 10 分钟：${durationMs}ms`);
  const report = {
    verifiedAt: new Date().toISOString(),
    realAi: true,
    syntheticDemo: true,
    syntheticDemoStop: "preferences_closed",
    plans: 3,
    opportunityCostRows: 3,
    submittedPreferences: 1,
    hardConflictResolved: true,
    reviewIssueCount: issueCount,
    acceptedP2,
    finalPackSections: 10,
    exportSnapshotIdsMatch: true,
    markdownSections: 10,
    printPdf: { path: "evaluation/demo-execution-pack.pdf", bytes: fs.statSync(pdfPath).size },
    participantLinkClosed: true,
    desktopOverflow: false,
    mobileOverflow: false,
    browserExceptions: exceptions.length,
    serverErrors: serverErrors.length,
    durationMs,
    video: { path: "evaluation/demo-recording.webm", bytes: fs.statSync(videoPath).size, frames, fps: 5, durationMs: frames * 200, decodeVerified: true },
    screenshots: fs.readdirSync(outputDirectory).filter((name) => name.startsWith("acceptance-12-") && name.endsWith(".png")),
    stages,
  };
  fs.writeFileSync(path.resolve("evaluation", "acceptance-12.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
} catch (error) {
  console.error(error);
  recording = false;
  try { await stopRecording(); } catch (cleanupError) { console.error(cleanupError); }
  await capturePromise?.catch(() => {});
  process.exitCode = 1;
} finally {
  recording = false;
  if (encoder && encoder.exitCode === null) encoder.kill();
  socket?.close();
  chrome.kill();
}
