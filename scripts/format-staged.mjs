import { spawnSync } from "node:child_process";
import { exit, platform } from "node:process";

const staged = spawnSync(
  "git",
  ["diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"],
  { encoding: "utf8" }
);

if (staged.status !== 0) exit(staged.status ?? 1);

const files = staged.stdout
  .split("\0")
  .filter((file) =>
    /\.(?:cjs|css|html|js|json|md|mjs|ts|tsx|yml|yaml)$/.test(file)
  );

if (files.length === 0) exit(0);

const format = spawnSync("npx", ["prettier", "--write", "--", ...files], {
  stdio: "inherit",
  shell: platform === "win32"
});

if (format.status !== 0) exit(format.status ?? 1);

const add = spawnSync("git", ["add", "--", ...files], { stdio: "inherit" });
exit(add.status ?? 1);
