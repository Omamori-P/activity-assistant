import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const base = process.env.VERIFY_BASE_URL ?? "http://127.0.0.1:3000";
const debugPort = Number(process.env.CHROME_DEBUG_PORT ?? 9222);
const chromePath = process.env.CHROME_PATH ?? [
  process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Google", "Chrome", "Application", "chrome.exe"),
  process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, "Google", "Chrome", "Application", "chrome.exe"),
  process.env["ProgramFiles"] && path.join(process.env["ProgramFiles"], "Google", "Chrome", "Application", "chrome.exe"),
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
].find(Boolean);
if (!chromePath || !fs.existsSync(chromePath)) throw new Error("未找到 Chrome，请设置 CHROME_PATH");
const profile = path.resolve("data", "chrome-acceptance-19");
fs.rmSync(profile, { recursive: true, force: true });
const chrome = spawn(chromePath, [
  "--headless=new",
  "--remote-debugging-address=127.0.0.1",
  `--remote-debugging-port=${debugPort}`,
  `--user-data-dir=${profile}`,
  "--no-first-run",
  "--no-default-browser-check",
  "--disable-background-networking",
  "about:blank",
], { stdio: "ignore" });
const evidenceDirectory = path.resolve("evaluation", "screenshots");
fs.mkdirSync(evidenceDirectory, { recursive: true });
const evidence = [];
const errors = [];

async function api(path, options) {
  const response = await fetch(`${base}${path}`, options);
  const body = await response.json();
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${body.error}`);
  return body;
}

const debugDeadline = Date.now() + 20_000;
while (true) {
  try {
    await fetch(`http://127.0.0.1:${debugPort}/json/list`);
    break;
  } catch (error) {
    if (Date.now() >= debugDeadline) throw new Error("Chrome 调试端口启动超时");
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
}
const pages = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
const socket = new WebSocket(pages.find((page) => page.type === "page").webSocketDebuggerUrl);
await new Promise((resolve, reject) => { socket.addEventListener("open", resolve, { once: true }); socket.addEventListener("error", reject, { once: true }); });
let sequence = 0;
const pending = new Map();
function recordError(message) {
  if (!message.includes("favicon.ico") && !message.includes("net::ERR_ABORTED")) errors.push(message);
}
socket.addEventListener("message", (event) => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) {
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    message.error ? reject(new Error(JSON.stringify(message.error))) : resolve(message.result);
  }
  if (message.method === "Runtime.exceptionThrown") recordError(message.params.exceptionDetails.text);
  if (message.method === "Log.entryAdded" && message.params.entry.level === "error") recordError(`${message.params.entry.text} ${message.params.entry.url ?? ""}`);
  if (message.method === "Network.loadingFailed") recordError(`Network.loadingFailed ${message.params.errorText} ${message.params.type}`);
});

function cdp(method, params = {}) {
  const id = ++sequence;
  return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
}

async function evaluate(expression) {
  const result = await cdp("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
  return result.result.value;
}

async function waitFor(expression, timeout = 15000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    try {
      if (await evaluate(expression)) return;
    } catch (error) {
      if (!/context|null|Uncaught/i.test(error instanceof Error ? error.message : String(error))) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  const pageState = await evaluate(`({ url: location.href, readyState: document.readyState, text: document.body?.innerText?.slice(0, 2000) ?? '', scripts: [...document.scripts].map((script) => script.src), resources: performance.getEntriesByType('resource').map((entry) => entry.name).filter((name) => name.includes('_next')).slice(-20) })`).catch((error) => ({ diagnosticError: String(error) }));
  throw new Error(`等待超时: ${expression}\n页面状态: ${JSON.stringify(pageState)}\n浏览器错误: ${errors.join(" | ")}`);
}

async function viewport(width, height) {
  await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 500 });
}

async function screenshot(name) {
  const result = await cdp("Page.captureScreenshot", { format: "png", fromSurface: true, captureBeyondViewport: false });
  const file = path.join(evidenceDirectory, `${name}.png`);
  fs.writeFileSync(file, Buffer.from(result.data, "base64"));
  evidence.push(path.relative(process.cwd(), file).replaceAll("\\", "/"));
}

async function navigate(path) {
  await cdp("Page.navigate", { url: `${base}${path}` });
  await new Promise((resolve) => setTimeout(resolve, 1200));
}

async function clickText(text) {
  const found = await evaluate(`(() => { const button = [...document.querySelectorAll('button')].find((item) => item.textContent.trim() === ${JSON.stringify(text)}); if (!button) return false; button.scrollIntoView({ block: 'center', behavior: 'instant' }); return true; })()`);
  if (!found) throw new Error(`未找到按钮: ${text}`);
  await new Promise((resolve) => setTimeout(resolve, 150));
  const point = await evaluate(`(() => { const button = [...document.querySelectorAll('button')].find((item) => item.textContent.trim() === ${JSON.stringify(text)}); if (!button) return null; const rect = button.getBoundingClientRect(); const x = rect.x + rect.width / 2; const y = rect.y + rect.height / 2; const target = document.elementFromPoint(x, y); return { x, y, disabled: button.disabled, hitsButton: target === button || button.contains(target) }; })()`);
  if (!point) throw new Error(`未找到按钮: ${text}`);
  if (point.disabled) throw new Error(`按钮不可用: ${text}`);
  if (!point.hitsButton) throw new Error(`按钮被遮挡: ${text}`);
  await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x, y: point.y });
  await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x: point.x, y: point.y, button: "left", clickCount: 1 });
  await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: point.x, y: point.y, button: "left", clickCount: 1 });
}

async function clickSelector(selector, label = selector) {
  const point = await evaluate(`(() => { const element = document.querySelector(${JSON.stringify(selector)}); if (!element) return null; element.scrollIntoView({ block: 'center', behavior: 'instant' }); const rect = element.getBoundingClientRect(); const x = rect.x + rect.width / 2; const y = rect.y + rect.height / 2; const target = document.elementFromPoint(x, y); return { x, y, disabled: element.disabled, hits: target === element || element.contains(target) }; })()`);
  if (!point) throw new Error(`未找到元素: ${label}`);
  if (point.disabled) throw new Error(`元素不可用: ${label}`);
  if (!point.hits) throw new Error(`元素被遮挡: ${label}`);
  await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x, y: point.y });
  await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x: point.x, y: point.y, button: "left", clickCount: 1 });
  await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: point.x, y: point.y, button: "left", clickCount: 1 });
}

async function setInputValue(selector, value) {
  await evaluate(`(() => { const input = document.querySelector(${JSON.stringify(selector)}); if (!input) throw new Error('未找到输入框'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)}); input.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
}

async function generateAdjustment() {
  let lastError = "";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const label = await evaluate(`[...document.querySelectorAll('button')].some((item) => item.textContent.trim() === '重新生成建议') ? '重新生成建议' : '生成调整建议'`);
    await clickText(label);
    await waitFor(`document.body.innerText.includes('待确认建议') || document.body.innerText.includes('AI 调整建议生成失败') || document.body.innerText.includes('AI 输出') || document.body.innerText.includes('AI 建议仍包含') || Boolean(document.querySelector('#plan-version .form-error'))`, 130000);
    if (await evaluate(`document.body.innerText.includes('待确认建议')`)) return true;
    lastError = await evaluate(`document.querySelector('#plan-version .form-error')?.textContent || 'AI 调整失败'`);
    await screenshot(`acceptance-19-ai-failure-${attempt + 1}`);
    evidence.push(`真实 AI 第 ${attempt + 1} 次失败状态：${lastError}`);
  }
  throw new Error(lastError);
}

try {
  await cdp("Network.enable");
  await cdp("Page.enable");
  await cdp("Runtime.enable");
  await cdp("Log.enable");
  const demo = await api("/api/demo?reset=1", { method: "POST" });
  const token = demo.organizerToken;
  await viewport(1440, 1000);
  await navigate(`/a/${token}`);
  await waitFor(`document.body.innerText.includes('三种方案，三种代价') && document.body.innerText.includes('当前 v2')`, 60000);
  if (await evaluate(`Boolean(document.querySelector('#plan-details'))`)) throw new Error("仍存在 JSON 编辑器");
  if (!await evaluate(`document.body.innerText.includes('调整版对比与机会成本') && document.body.innerText.includes('全局最低成本') && document.body.innerText.includes('最短准备')`)) throw new Error("缺少机会成本或全局基线");
  await evaluate(`(() => { const summary = [...document.querySelectorAll('summary')].find((item) => item.textContent.trim() === '来源链与追溯'); if (!summary) throw new Error('缺少来源链入口'); summary.click(); return true; })()`);
  await waitFor(`document.body.innerText.includes('父版本 v1') && document.body.innerText.includes('偏好快照 #')`);
  await screenshot("acceptance-19-desktop");

  await clickText("查看「三人成队」执行细节");
  await waitFor(`document.querySelector('dialog.plan-detail-modal')?.open === true`);
  await screenshot("acceptance-19-detail-desktop");
  await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await waitFor(`!document.querySelector('dialog.plan-detail-modal')?.open`);
  if (!await evaluate(`document.activeElement?.textContent?.includes('查看「三人成队」执行细节')`)) throw new Error("弹窗关闭后焦点未返回原按钮");

  await api(`/api/activities/${token}/final-pack/revision`, { method: "POST" });
  await navigate(`/a/${token}`);
  await waitFor(`document.body.innerText.includes('当前 v3')`);

  await clickText("编辑当前方案");
  await waitFor(`Boolean(document.querySelector('form.structured-plan-form'))`);
  const budgetBefore = await evaluate(`(() => {
    const quantity = Number(document.querySelector('.budget-item input[aria-label="预算项 1 数量"]').value);
    const unitPrice = Number(document.querySelector('.budget-item input[aria-label="预算项 1 单价"]').value);
    const subtotal = Math.round(([...document.querySelectorAll('.budget-item')].reduce((sum, row) => sum + Number(row.querySelector('input[aria-label$="数量"]').value) * Number(row.querySelector('input[aria-label$="单价"]').value), 0) + Number.EPSILON) * 100) / 100;
    return { quantity, unitPrice, subtotal, totals: [...document.querySelectorAll('.budget-summary strong')].map((item) => item.textContent.trim()) };
  })()`);
  await setInputValue('.budget-item input[aria-label="预算项 1 数量"]', String(budgetBefore.quantity + 1));
  await waitFor(`Number(document.querySelector('.budget-item input[aria-label="预算项 1 数量"]').value) === ${budgetBefore.quantity + 1}`);
  const budgetAfter = await evaluate(`(() => ({ totals: [...document.querySelectorAll('.budget-summary strong')].map((item) => item.textContent.trim()) }))()`);
  const expectedSubtotal = Math.round((budgetBefore.subtotal + budgetBefore.unitPrice + Number.EPSILON) * 100) / 100;
  const expectedContingency = Math.round((expectedSubtotal * 0.1 + Number.EPSILON) * 100) / 100;
  const expectedTotal = Math.round((expectedSubtotal + expectedContingency + Number.EPSILON) * 100) / 100;
  if (JSON.stringify(budgetAfter.totals) !== JSON.stringify([`¥${expectedSubtotal}`, `¥${expectedContingency}`, `¥${expectedTotal}`])) throw new Error(`预算自动计算不正确: ${JSON.stringify({ budgetAfter, expectedSubtotal, expectedContingency, expectedTotal })}`);
  evidence.push("预算数量修改后小计、10% 预备金与总价自动重算通过");

  const beforeFailedSave = await api(`/api/activities/${token}/plan-version`);
  await setInputValue('#edit-plan-name', '');
  await clickText("保存为新版本");
  await waitFor(`document.querySelector('#edit-plan-name')?.getAttribute('aria-invalid') === 'true'`);
  if (!await evaluate(`document.activeElement?.id === 'edit-plan-name'`)) throw new Error("提交错误后未聚焦首个无效字段");
  const flowBefore = await evaluate(`document.querySelectorAll('input[aria-label^="流程第"]').length`);
  await clickText("添加流程步骤");
  const flowAfter = await evaluate(`document.querySelectorAll('input[aria-label^="流程第"]').length`);
  if (flowAfter !== flowBefore + 1) throw new Error("流程条目添加失败");
  const afterFailedSave = await api(`/api/activities/${token}/plan-version`);
  if (afterFailedSave.current.version !== beforeFailedSave.current.version || afterFailedSave.history.length !== beforeFailedSave.history.length) throw new Error("保存失败仍产生了新版本");
  evidence.push("无效字段提交未产生新版本，并聚焦首个错误字段");
  await clickText("取消");
  await waitFor(`!document.querySelector('form.structured-plan-form')`);

  await clickText("编辑当前方案");
  await waitFor(`Boolean(document.querySelector('form.structured-plan-form'))`);
  const conflictCount = await evaluate(`document.querySelectorAll('.conflict-card').length`);
  if (!conflictCount) throw new Error("合成演示缺少硬冲突覆盖验收数据");
  await clickSelector('.conflict-card .conflict-actions .text-button.danger', "取消首个硬冲突覆盖");
  await waitFor(`(() => { const card = document.querySelector('.conflict-card'); return card && !card.classList.contains('covered'); })()`);
  await evaluate(`(() => { const select = document.querySelector('.conflict-card:not(.covered) select'); const option = [...select.options].find((item) => item.value); if (!option) throw new Error('没有可选风险动作'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, option.value); select.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await clickSelector('.conflict-card:not(.covered) .conflict-actions .secondary-button', "确认硬冲突覆盖");
  await waitFor(`document.querySelectorAll('.conflict-card.covered').length === ${conflictCount} && document.querySelectorAll('.conflict-card:not(.covered)').length === 0`);
  evidence.push("硬冲突可取消覆盖、选择风险动作并重新确认");

  const originalFlow = await evaluate(`document.querySelector('input[aria-label="流程第 1 步"]').value`);
  const revisedFlow = `${originalFlow}（验收修订）`;
  await setInputValue('input[aria-label="流程第 1 步"]', revisedFlow);
  if (await evaluate(`document.querySelectorAll('input[aria-label^="流程第"]').length`) !== flowBefore) throw new Error("文本修订意外改变了流程条目数");
  await clickText("保存为新版本");
  await waitFor(`document.body.innerText.includes('当前 v4') && !document.querySelector('form.structured-plan-form')`);
  await evaluate(`(() => { const summary = [...document.querySelectorAll('details.trace-box > summary')].find((item) => item.textContent.includes('文本内容变化')); if (!summary) throw new Error('缺少文本内容变化入口'); summary.click(); return true; })()`);
  await waitFor(`Boolean(document.querySelector('.content-diff'))`);
  const diffText = await evaluate(`document.querySelector('.content-diff').textContent`);
  if (!diffText.includes(originalFlow) || !diffText.includes(revisedFlow)) throw new Error("相同条目数的流程文本差异未展示");
  await screenshot("acceptance-19-content-diff");
  evidence.push("相同条目数的流程文本变化以调整前/调整后展示");

  await clickText("开启偏好收集");
  await waitFor(`document.body.innerText.includes('偏好已变化，需重新协调') && document.body.innerText.includes('请先主动关闭偏好收集')`);
  await screenshot("acceptance-19-preference-changed");
  await clickText("关闭收集");
  await waitFor(`(() => { const button = [...document.querySelectorAll('button')].find((item) => item.textContent.trim() === '生成调整建议'); return Boolean(button && !button.disabled); })()`);

  await generateAdjustment();
  await clickText("预览并二次编辑");
  await waitFor(`Boolean(document.querySelector('.adjustment-compare'))`);
  await screenshot("acceptance-19-ai-preview");
  await evaluate(`(() => { const input = document.querySelector('#edit-plan-name'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '三人成队·AI 调整确认版'); input.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await clickText("确认建议并生成新版本");
  await waitFor(`document.body.innerText.includes('当前 v5') && document.body.innerText.includes('三人成队·AI 调整确认版') && !document.querySelector('form.structured-plan-form')`);
  evidence.push("真实 AI 调整建议二次编辑、确认并生成 v5 通过");
  await generateAdjustment();
  await clickText("丢弃建议");
  await waitFor(`!document.body.innerText.includes('待确认建议')`);
  evidence.push("真实 AI 调整建议重生成与丢弃通过");

  await cdp("Page.navigate", { url: "about:blank" });
  await new Promise((resolve) => setTimeout(resolve, 300));
  await api("/api/demo?reset=1", { method: "POST" });
  const finalDemo = await api("/api/demo", { method: "POST" });
  await viewport(390, 844);
  await navigate(`/a/${finalDemo.organizerToken}`);
  await waitFor(`document.body.innerText.includes('三种方案，三种代价')`);
  const overflow = await evaluate(`document.documentElement.scrollWidth - window.innerWidth`);
  if (overflow > 1) throw new Error(`手机页面横向溢出 ${overflow}px`);
  await screenshot("acceptance-19-mobile");
  await clickText("查看「三人成队」执行细节");
  await waitFor(`document.querySelector('dialog.plan-detail-modal')?.open === true`);
  const modalOverflow = await evaluate(`document.querySelector('dialog').scrollWidth - window.innerWidth`);
  if (modalOverflow > 1) throw new Error(`手机弹窗横向溢出 ${modalOverflow}px`);
  await screenshot("acceptance-19-detail-mobile");
  await clickText("关闭");
  await api(`/api/activities/${finalDemo.organizerToken}/final-pack/revision`, { method: "POST" });
  await navigate(`/a/${finalDemo.organizerToken}`);
  await waitFor(`document.body.innerText.includes('当前 v3')`);
  await clickText("编辑当前方案");
  await waitFor(`Boolean(document.querySelector('form.structured-plan-form'))`);
  if (await evaluate(`document.documentElement.scrollWidth > window.innerWidth`)) throw new Error("手机结构化表单横向溢出");
  await clickText("保存为新版本");
  await waitFor(`document.body.innerText.includes('当前 v4') && !document.querySelector('form.structured-plan-form')`);
  evidence.push("390px 手机结构化表单保存成功");
  const unlockedPackState = await api(`/api/activities/${finalDemo.organizerToken}/final-pack`);
  if (unlockedPackState.pack !== null || unlockedPackState.history.length !== 1) throw new Error("修订并编辑后旧执行包应仅保留在历史");
  evidence.push("修订并编辑后旧执行包退出当前状态并保留历史");
  await api("/api/demo?reset=1", { method: "POST" });
  const packDemo = await api("/api/demo", { method: "POST" });
  await navigate(`/a/${packDemo.organizerToken}/pack?print=1`);
  await waitFor(`document.body.innerText.includes('偏好协调')`);
  if (!await evaluate(`document.body.innerText.includes('来源链与偏好快照依据') && document.querySelectorAll('.pack-provenance li').length >= 2`)) throw new Error("执行包缺少来源链或偏好快照依据");
  const markdown = await (await fetch(`${base}/api/activities/${packDemo.organizerToken}/final-pack/export?format=markdown`)).text();
  if ((markdown.match(/^## \d+\./gm) ?? []).length !== 10 || !markdown.includes("来源链与偏好快照依据") || !markdown.includes("内容校验")) throw new Error("Markdown 追溯信息或十部分结构不正确");
  const packOverflow = await evaluate(`document.documentElement.scrollWidth - window.innerWidth`);
  if (packOverflow > 1) throw new Error(`手机执行包横向溢出 ${packOverflow}px`);
  await screenshot("acceptance-19-pack-mobile");
  if (errors.length) throw new Error(`浏览器异常: ${errors.join(" | ")}`);
  const report = {
    status: "passed",
    date: new Date().toISOString().slice(0, 10),
    command: "node scripts/verify-tickets-19.mjs",
    viewports: ["1440x1000", "390x844"],
    evidence,
    errors,
  };
  fs.writeFileSync(path.resolve("evaluation", "acceptance-19.json"), `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
} finally {
  await cdp("Browser.close").catch(() => {});
  chrome.kill();
  socket.close();
}
