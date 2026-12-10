import { spawnSync } from "node:child_process";

const staged = spawnSync(
  "git",
  ["diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"],
  { encoding: "utf8" }
);

if (staged.status !== 0) process.exit(staged.status ?? 1);

const files = staged.stdout
  .split("\0")
  .filter((file) => /\.(?:cjs|css|html|js|json|md|mjs|ts|tsx|yml|yaml)$/.test(file));

if (files.length === 0) process.exit(0);

const format = spawnSync("npx", ["prettier", "--write", "--", ...files], {
  stdio: "inherit",
  shell: process.platform === "win32"
});

if (format.status !== 0) process.exit(format.status ?? 1);

const add = spawnSync("git", ["add", "--", ...files], { stdio: "inherit" });
process.exit(add.status ?? 1);
