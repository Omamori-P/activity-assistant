import { spawn } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
const outDir = resolve(root, 'test-results/prototype');
const profileDir = resolve(outDir, '.chrome-profile');
const chromePath = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const port = 9300 + (process.pid % 500);
const baseUrl = 'http://127.0.0.1:4173';

await mkdir(outDir, { recursive: true });
await rm(profileDir, { recursive: true, force: true });

const chrome = spawn(chromePath, [
  '--headless=new',
  `--remote-debugging-port=${port}`,
  `--user-data-dir=${profileDir}`,
  '--no-first-run',
  '--no-default-browser-check',
  'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms));

async function waitForChrome() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (response.ok) return;
    } catch {}
    await sleep(100);
  }
  throw new Error('Chrome DevTools endpoint did not start');
}

await waitForChrome();
const pageResponse = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' });
const page = await pageResponse.json();
const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolvePromise, reject) => {
  socket.addEventListener('open', resolvePromise, { once: true });
  socket.addEventListener('error', reject, { once: true });
});

let nextId = 1;
const pending = new Map();
const listeners = new Map();

socket.addEventListener('message', (event) => {
  const message = JSON.parse(event.data);
  if (message.id) {
    const entry = pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id);
    if (message.error) entry.reject(new Error(message.error.message));
    else entry.resolve(message.result);
    return;
  }
  const callbacks = listeners.get(message.method);
  if (callbacks) {
    listeners.delete(message.method);
    for (const callback of callbacks) callback(message.params);
  }
});

function send(method, params = {}) {
  const id = nextId++;
  nextId += 1;
  return new Promise((resolvePromise, reject) => {
    pending.set(id, { resolve: resolvePromise, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
}

function once(method) {
  return new Promise((resolvePromise) => {
    const callbacks = listeners.get(method) || [];
    callbacks.push(resolvePromise);
    listeners.set(method, callbacks);
  });
}

async function evaluate(expression) {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
  return result.result.value;
}

async function navigate(url) {
  const loaded = once('Page.loadEventFired');
  await send('Page.navigate', { url });
  await loaded;
  await sleep(120);
}

async function setViewport(width, height, mobile = false) {
  await send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile,
    screenWidth: width,
    screenHeight: height,
  });
}

async function screenshot(name) {
  const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  await writeFile(resolve(outDir, name), Buffer.from(result.data, 'base64'));
}

await send('Page.enable');
await send('Runtime.enable');

const report = { variants: [], keyboard: null, productionSwitcher: null };

for (const variant of ['A', 'B', 'C']) {
  for (const viewport of [{ name: 'desktop', width: 1440, height: 1000, mobile: false }, { name: 'mobile', width: 390, height: 844, mobile: true }]) {
    await setViewport(viewport.width, viewport.height, viewport.mobile);
    await navigate(`${baseUrl}/?variant=${variant}`);
    const state = await evaluate(`(() => {
      const visible = [...document.querySelectorAll('.variant')].find((element) => getComputedStyle(element).display !== 'none');
      return {
        variant: document.body.dataset.variant,
        title: document.title,
        visibleVariant: visible?.className || null,
        horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth,
        switcherVisible: !document.getElementById('prototype-switcher').hidden,
        heading: visible?.querySelector('h1,h2')?.innerText || null,
      };
    })()`);
    await screenshot(`${variant}-${viewport.name}.png`);
    report.variants.push({ variant, viewport: viewport.name, ...state });
  }
}

await setViewport(1440, 1000, false);
await navigate(`${baseUrl}/?variant=A`);
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
await sleep(100);
report.keyboard = await evaluate(`({ variant: document.body.dataset.variant, param: new URL(location.href).searchParams.get('variant') })`);

await navigate(`${baseUrl}/?variant=A&production=1`);
report.productionSwitcher = await evaluate(`({ hidden: document.getElementById('prototype-switcher').hidden })`);

await writeFile(resolve(outDir, 'report.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));

socket.close();
chrome.kill();
await sleep(200);
await rm(profileDir, { recursive: true, force: true });
