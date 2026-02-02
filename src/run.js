import { spawnSync } from "child_process";

export function runCommand({ cwd, cmd, args, env }) {
  const res = spawnSync(cmd, args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, ...(env || {}) },
    shell: process.platform === "win32", // makes npm work reliably on Windows
  });

  const stdout = res.stdout || "";
  const stderr = res.stderr || "";
  const code = typeof res.status === "number" ? res.status : 1;

  return { ok: code === 0, code, stdout, stderr };
}
