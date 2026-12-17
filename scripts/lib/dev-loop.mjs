/**
 * The dev loop a generated site runs as `npm run dev`, checked in a compat
 * app: `graft dev -- <dev server>` serves a page, an edit to its content file
 * shows on the next request with no restart, and Ctrl+C stops both.
 *
 * Shared by the sdk-next, sdk-nuxt and sdk-sveltekit compat smokes, after
 * their production checks. Linux and macOS only: it stops graft dev with
 * SIGINT, which Windows has no way to send.
 */
import { spawn } from "node:child_process";
import { readFileSync, readdirSync, readlinkSync, realpathSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The page without the comment markers frameworks put inside elements. */
async function page(url, until = Date.now() + 10_000) {
  try {
    // A server that accepts a request and stalls must not hold the smoke past its deadline.
    const left = Math.max(1, Math.min(10_000, until - Date.now()));
    const response = await fetch(url, { signal: AbortSignal.timeout(left) });
    let html = await response.text();
    let previous;
    do {
      previous = html;
      html = previous.replace(/<!--[\s\S]*?-->/g, "");
    } while (html !== previous);
    return html;
  } catch {
    return "";
  }
}

/**
 * Whether any process in the group led by `pgid` is still running. graft dev
 * runs in its own group, and the dev server and its workers join it.
 */
function groupAlive(pgid) {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (error) {
    // EPERM: a member exists but belongs to someone else. ESRCH: none left.
    return error.code === "EPERM";
  }
}

/**
 * Waits until every process in the group has exited or the time `until` (in
 * ms) passes, then reports whether they did in time. A dev server's workers
 * can outlive graft dev by a few seconds while they flush their cache to
 * disk, and removing the site under them fails with ENOTEMPTY. Whatever is
 * left at the deadline is killed.
 */
async function groupExited(pgid, until) {
  while (groupAlive(pgid) && Date.now() < until) await sleep(100);
  if (!groupAlive(pgid)) return true;
  try {
    process.kill(-pgid, "SIGKILL");
  } catch (error) {
    // The last one exited after the check above: the group is empty.
    if (error.code === "ESRCH") return true;
    throw error;
  }
  return false;
}

/**
 * Processes that escaped the dev server's group and still use `dir`: run from
 * inside it, or given a path in it, and neither this script's ancestors nor
 * its children. Next's dev server starts its telemetry flush in a group of its
 * own, with the site as an argument, whatever the telemetry setting, and the
 * flush deletes a file in the site's cache when it ends. Reads /proc, so on
 * macOS it finds none.
 */
function escaped(dir) {
  const roots = [...new Set([dir, realpathSync(dir)])];
  const inside = (path) => roots.some((root) => path === root || path.startsWith(`${root}/`));
  let pids;
  try {
    pids = readdirSync("/proc")
      .filter((name) => /^\d+$/.test(name))
      .map(Number);
  } catch {
    return [];
  }
  const parent = new Map();
  for (const pid of pids) {
    try {
      // The parent is the second field after the name, which can hold spaces.
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
      parent.set(pid, Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]));
    } catch {
      // Exited while being read.
    }
  }
  const ours = new Set();
  for (let pid = process.pid; pid > 0 && !ours.has(pid); pid = parent.get(pid) ?? 0) ours.add(pid);
  const descends = (pid) => {
    for (let at = parent.get(pid); at > 0; at = parent.get(at)) if (at === process.pid) return true;
    return false;
  };
  const found = [];
  for (const pid of parent.keys()) {
    if (ours.has(pid) || descends(pid)) continue;
    try {
      const args = readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0");
      if (inside(readlinkSync(`/proc/${pid}/cwd`)) || args.some(inside)) found.push(pid);
    } catch {
      // Exited while being read, or someone else's: either way not ours to wait for.
    }
  }
  return found;
}

/**
 * Waits until no escaped process uses `dir` or the time `until` passes, then
 * reports whether none did. Whatever is left is killed.
 */
async function released(dir, until) {
  while (escaped(dir).length > 0 && Date.now() < until) await sleep(100);
  const left = escaped(dir);
  for (const pid of left) {
    try {
      const args = readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").join(" ");
      console.log(`still running after the deadline, killed: ${pid} ${args}`);
      process.kill(pid, "SIGKILL");
    } catch (error) {
      // It exited after the check above.
      if (error.code !== "ESRCH" && error.code !== "ENOENT") throw error;
    }
  }
  return left.length === 0;
}

/** Polls until `url` shows `text`, the time is up, or `gone()` says the process has exited. */
async function waitFor(url, text, seconds, gone = () => false) {
  const until = Date.now() + seconds * 1000;
  while (Date.now() < until && !gone()) {
    if ((await page(url, until)).includes(text)) return true;
    await sleep(250);
  }
  return false;
}

/**
 * @param {object} options
 * @param {string} options.appDir The compat app, with its content already compiled.
 * @param {string[]} options.devServer The dev server command, as the generated dev script names it.
 * @param {string} options.url A page that shows `before`.
 * @param {string} options.file The content file, relative to appDir.
 * @param {[string, string]} options.edit The text in `file` to replace, and what with.
 * @param {string} options.before What `url` shows before the edit.
 * @param {string} options.after What it shows after.
 * @param {(ok: boolean, what: string) => void} options.check
 * @param {number} [options.studioPort] Run `graft dev --studio` with Studio on this
 *   port, as a generated site's dev script does, and check Studio answers next to the site.
 */
export async function checkDevLoop(options) {
  const { appDir, devServer, url, file, edit, before, after, studioPort } = options;
  const studioUrl = studioPort === undefined ? undefined : `http://127.0.0.1:${studioPort}`;
  if (process.platform === "win32") {
    console.log(
      "skip the dev loop check: it stops graft dev with SIGINT, which Windows cannot send",
    );
    return;
  }
  let failed = false;
  const check = (ok, what) => {
    if (!ok) failed = true;
    options.check(ok, what);
  };
  const cliDir = realpathSync(join(appDir, "node_modules/@usegraft/cli"));
  const { bin } = JSON.parse(readFileSync(join(cliDir, "package.json"), "utf8"));
  const cli = join(cliDir, typeof bin === "string" ? bin : bin.graft);
  const path = join(appDir, file);
  const original = readFileSync(path, "utf8");
  const output = [];
  const graftArgs = studioUrl ? ["dev", "--studio"] : ["dev"];
  // As `npm run dev` would: the app's own binaries first on PATH.
  const env = {
    ...process.env,
    PATH: `${join(appDir, "node_modules/.bin")}${delimiter}${process.env.PATH}`,
  };
  if (studioUrl) env.GRAFT_STUDIO_PORT = String(studioPort);
  const dev = spawn(process.execPath, [cli, ...graftArgs, "--", ...devServer], {
    cwd: appDir,
    env,
    stdio: ["ignore", "pipe", "pipe"],
    // Its own process group, so the last-resort kill below takes the dev server too.
    detached: true,
  });
  for (const stream of [dev.stdout, dev.stderr]) stream.on("data", (chunk) => output.push(chunk));
  let gone = false;
  const exited = new Promise((resolve) =>
    dev.once("exit", (code) => {
      gone = true;
      resolve(code);
    }),
  );
  try {
    const up = await waitFor(url, before, 180, () => gone);
    check(up, `graft ${graftArgs.join(" ")} -- ${devServer.join(" ")} serves the page`);
    if (!up) return;
    if (studioUrl) {
      // fetch follows Studio's redirect to /?branch=main.
      const studio = await fetch(`${studioUrl}/`, { signal: AbortSignal.timeout(10_000) }).then(
        (response) => response.status,
        () => 0,
      );
      check(studio === 200, `Studio answers at ${studioUrl} next to the site (got ${studio})`);
      check(
        Buffer.concat(output).toString().includes(`Studio: ${studioUrl}/`),
        "graft dev prints Studio's address",
      );
    }
    writeFileSync(path, original.replace(edit[0], edit[1]));
    const started = Date.now();
    const shown = await waitFor(url, after, 30, () => gone);
    check(
      shown,
      `an edit to ${file} shows on the next request, no restart${shown ? ` (${Date.now() - started} ms)` : ""}`,
    );
  } finally {
    writeFileSync(path, original);
    // Exited on its own before Ctrl+C: a failure, but not a failed Ctrl+C.
    if (gone) {
      check(false, `graft dev exited on its own, with ${dev.exitCode ?? dev.signalCode}`);
      console.log(`graft dev printed:\n${Buffer.concat(output).toString().slice(-4000)}`);
      // Its dev server may still be running without it.
      const until = Date.now() + 5_000;
      await groupExited(dev.pid, until);
      await released(appDir, until);
      return;
    }
    // One deadline for graft dev and everything it started.
    const shutdown = Date.now() + 30_000;
    dev.kill("SIGINT");
    let timer;
    const code = await Promise.race([
      exited,
      new Promise((resolve) => {
        timer = setTimeout(() => resolve("running"), shutdown - Date.now());
      }),
    ]);
    clearTimeout(timer);
    check(code === 0, `Ctrl+C stops graft dev with 0 (got ${code})`);
    if (code === "running") process.kill(-dev.pid, "SIGKILL");
    // Both run, so whatever is left of either is killed.
    const groupDone = await groupExited(dev.pid, shutdown);
    const siteReleased = await released(appDir, shutdown);
    check(groupDone && siteReleased, "and every process it started, within 30 seconds of Ctrl+C");
    check(!(await page(url)), "and the dev server with it");
    if (studioUrl) {
      const stillUp = await fetch(`${studioUrl}/`).then(
        () => true,
        () => false,
      );
      check(!stillUp, "and Studio with it");
    }
    if (failed) console.log(`graft dev printed:\n${Buffer.concat(output).toString().slice(-4000)}`);
  }
}
