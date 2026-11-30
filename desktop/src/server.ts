import { spawn, type ChildProcess } from "node:child_process";
import { createServer as createNetServer } from "node:net";
import path from "node:path";

export interface DesktopServerOptions {
  nodePath: string;
  serverDirectory: string;
  preferredPort: number;
  hostname?: "127.0.0.1" | "0.0.0.0";
  env?: NodeJS.ProcessEnv;
  startupTimeoutMs?: number;
}

export interface DesktopServerStatus {
  origin: string;
  port: number;
}

function probePort(port: number, hostname: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const server = createNetServer();
    server.once("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "EADDRINUSE") resolve(false);
      else reject(error);
    });
    server.listen(port, hostname, () => server.close(() => resolve(true)));
  });
}

export async function findAvailablePort(preferredPort: number, hostname = "127.0.0.1"): Promise<number> {
  for (let port = preferredPort; port < preferredPort + 25; port += 1) {
    if (await probePort(port, hostname)) return port;
  }
  throw new Error("本地服务端口被占用，请关闭其他实例后重试");
}

async function waitForHealth(origin: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(750) });
      if (response.ok) return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error("本地服务启动超时");
}

export class DesktopServer {
  private readonly options: DesktopServerOptions;
  private child: ChildProcess | null = null;
  private currentPort: number | null = null;

  constructor(options: DesktopServerOptions) {
    this.options = options;
  }

  get origin(): string {
    if (!this.currentPort) throw new Error("本地服务尚未启动");
    return `http://127.0.0.1:${this.currentPort}`;
  }

  get port(): number {
    if (!this.currentPort) throw new Error("本地服务尚未启动");
    return this.currentPort;
  }

  async start(): Promise<DesktopServerStatus> {
    if (this.child) return { origin: this.origin, port: this.port };
    const hostname = this.options.hostname ?? "127.0.0.1";
    const port = await findAvailablePort(this.options.preferredPort, hostname);
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ...this.options.env,
      PORT: String(port),
      HOSTNAME: hostname,
      NODE_PATH: path.join(this.options.serverDirectory, "dependencies"),
      NEXT_TELEMETRY_DISABLED: "1",
    };
    const child = spawn(this.options.nodePath, ["server.js"], {
      cwd: this.options.serverDirectory,
      env,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    this.child = child;
    this.currentPort = port;

    let output = "";
    const capture = (chunk: Buffer) => {
      output = `${output}${chunk.toString("utf8")}`.slice(-8000);
    };
    child.stdout?.on("data", capture);
    child.stderr?.on("data", capture);

    const exited = new Promise<never>((_resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (code, signal) => {
        reject(new Error(`本地服务提前退出（${code ?? signal ?? "unknown"}）${output ? `：${output}` : ""}`));
      });
    });
    const timeout = new Promise<never>((_resolve, reject) => {
      setTimeout(() => reject(new Error("本地服务启动超时")), this.options.startupTimeoutMs ?? 15_000).unref();
    });

    try {
      await Promise.race([waitForHealth(this.origin, this.options.startupTimeoutMs ?? 15_000), exited, timeout]);
      return { origin: this.origin, port };
    } catch (error) {
      await this.stop();
      throw error;
    }
  }

  async stop(): Promise<void> {
    const child = this.child;
    this.child = null;
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
        resolve();
      }, 3000);
      child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
      child.kill();
    });
  }
}
