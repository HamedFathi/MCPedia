import pc from "picocolors";

export type LogLevel = "debug" | "info" | "warn" | "error" | "silent";

const ORDER: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 99,
};

class Logger {
  private level: LogLevel = "info";

  setLevel(level: LogLevel): void {
    this.level = level;
  }

  private enabled(level: Exclude<LogLevel, "silent">): boolean {
    return ORDER[level] >= ORDER[this.level];
  }

  private write(prefix: string, msg: string): void {
    // Always stderr: keeps stdout reserved for results / MCP transport.
    process.stderr.write(`${prefix} ${msg}\n`);
  }

  debug(msg: string): void {
    if (this.enabled("debug")) this.write(pc.dim("○ debug"), pc.dim(msg));
  }

  info(msg: string): void {
    if (this.enabled("info")) this.write(pc.blue("ℹ"), msg);
  }

  success(msg: string): void {
    if (this.enabled("info")) this.write(pc.green("✔"), msg);
  }

  warn(msg: string): void {
    if (this.enabled("warn")) this.write(pc.yellow("⚠"), pc.yellow(msg));
  }

  error(msg: string): void {
    if (this.enabled("error")) this.write(pc.red("✖"), pc.red(msg));
  }

  /** A step counter for long operations, e.g. "[12/340] indexing …". */
  step(current: number, total: number, msg: string): void {
    if (this.enabled("info")) {
      this.write(pc.cyan(`[${current}/${total}]`), msg);
    }
  }
}

export const logger = new Logger();
