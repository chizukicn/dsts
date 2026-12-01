import { execFile } from "node:child_process";
import { cwd, env } from "node:process";

export function runBash(command: string, signal?: AbortSignal): Promise<{
  exitCode: number;
  stdout: string;
  stderr: string;
}> {
  signal?.throwIfAborted();
  const bash = env.BASH_PATH?.trim() || "bash";
  return new Promise((resolve, reject) => {
    const child = execFile(bash, ["--noprofile", "--norc", "-c", command], {
      cwd: cwd(),
      env: {
        PATH: env.PATH,
        SystemRoot: env.SystemRoot,
        TEMP: env.TEMP,
        TMP: env.TMP,
        LANG: env.LANG
      },
      signal,
      timeout: 15_000,
      maxBuffer: 32 * 1024,
      windowsHide: true
    }, (error, stdout, stderr) => {
      if (error && typeof error.code !== "number") {
        reject(error.code === "ENOENT"
          ? new Error("Bash not found. Set BASH_PATH to a Bash executable.")
          : new Error("Bash did not complete within the time or output limit."));
        return;
      }
      resolve({ exitCode: typeof error?.code === "number" ? error.code : 0, stdout, stderr });
    });
    child.stdin?.end();
  });
}
