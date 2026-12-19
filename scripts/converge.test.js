import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

const repoRoot = path.resolve(import.meta.dirname, "..");

function executable(file, body) {
  fs.writeFileSync(file, body, { mode: 0o755 });
}

function fixture(branch = "test") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "crabbox-converge-"));
  const log = path.join(dir, "calls.log");
  const state = path.join(dir, "remote-state");
  const transport = path.join(dir, "transport");
  const cli = path.join(dir, "crabbox");
  fs.mkdirSync(state);
  executable(path.join(dir, "scp"), "#!/usr/bin/env bash\nexit 91\n");
  executable(
    transport,
    `#!/usr/bin/env bash
printf 'transport argc=%s command=%s\\n' "$#" "$*" >>"$CRABBOX_TEST_LOG"
if [[ "$#" != 1 ]]; then exit 43; fi
if [[ "$1" == 'cat > /tmp/seed.'*'.bundle' ]]; then
  cat >"$CRABBOX_TEST_STATE/uploaded.bundle"
  if [[ "\${CRABBOX_TEST_EXEC_REMOTE:-0}" == 1 ]]; then
    # state/uploads names what happens to the next uploads, one per line: ok or cut.
    upload=ok
    if [[ -s "$CRABBOX_TEST_STATE/uploads" ]]; then
      read -r upload <"$CRABBOX_TEST_STATE/uploads"
      sed -i 1d "$CRABBOX_TEST_STATE/uploads"
    fi
    if [[ "$upload" == cut ]]; then
      head -c 120 "$CRABBOX_TEST_STATE/uploaded.bundle" >"\${1#cat > }"
    else
      cp "$CRABBOX_TEST_STATE/uploaded.bundle" "\${1#cat > }"
    fi
  fi
  exit
fi
eval "set -- $1"
script="\${3:-}"
if [[ "\${CRABBOX_TEST_EXEC_REMOTE:-0}" == 1 ]]; then
  if [[ "$script" == *'tar -xzf'* && "\${CRABBOX_TEST_FAIL_MARKER:-0}" == 1 ]]; then
    mkdir -p "\${7}.tmp.$$"
  fi
  if [[ "$script" == *'mktemp "$target.tmp.XXXXXX"'* && "\${CRABBOX_TEST_FAIL_CONFIG_TRANSFER:-0}" == 1 ]]; then
    head -c 1 | "$@"
    exit $?
  fi
  if [[ "$script" == *'git for-each-ref'* && "\${CRABBOX_TEST_TIPS_FAIL:-0}" == 1 ]]; then
    "$@"
    exit 255
  fi
  exec "$@"
fi
if [[ "$script" == *'cat "$1"'* ]]; then
  [[ -f "$CRABBOX_TEST_STATE/sibling-hash" ]] &&
    [[ "\$(cat "$CRABBOX_TEST_STATE/sibling-hash")" == "\${6:-}" ]]
  exit
fi
if [[ "$script" == *'tar -xzf'* ]]; then
  cat >/dev/null
  [[ "\${CRABBOX_TEST_SIBLING_FAIL:-0}" == 1 ]] && exit 44
  printf '%s' "\${8:-}" >"$CRABBOX_TEST_STATE/sibling-hash"
  exit
fi
if [[ "$script" == *'git symbolic-ref --short'* ]]; then
  if [[ -f "$CRABBOX_TEST_STATE/remote-head" ]]; then
    read -r remote_branch <"$CRABBOX_TEST_STATE/remote-branch"
    read -r remote_head <"$CRABBOX_TEST_STATE/remote-head"
    printf '%s %s' "$remote_branch" "$remote_head"
    if [[ -n "\${6:-}" && -f "$CRABBOX_TEST_STATE/remote-base" ]]; then
      read -r remote_base <"$CRABBOX_TEST_STATE/remote-base"
      printf ' %s' "$remote_base"
    fi
    if [[ -n "\${7:-}" && -f "$CRABBOX_TEST_STATE/remote-origin" ]]; then
      read -r remote_origin <"$CRABBOX_TEST_STATE/remote-origin"
      printf ' %s' "$remote_origin"
    fi
    printf '\\n'
  fi
  exit
fi
if [[ "$script" == *'git rev-parse --verify'* ]]; then
  [[ -f "$CRABBOX_TEST_STATE/remote-ref" ]] && cat "$CRABBOX_TEST_STATE/remote-ref"
  exit
fi
if [[ "$script" == *'git update-ref "refs/heads/'* ]]; then
  [[ "\${CRABBOX_TEST_REMOTE_FAIL:-0}" == 1 ]] && exit 41
  printf '%s\\n' "\${6:-}" >"$CRABBOX_TEST_STATE/remote-branch"
  printf '%s\\n' "\${7:-}" >"$CRABBOX_TEST_STATE/remote-ref"
  printf '%s\\n' "\${7:-}" >"$CRABBOX_TEST_STATE/remote-head"
  if [[ -n "\${9:-}" ]]; then
    printf '%s\\n' "\${9:-}" >"$CRABBOX_TEST_STATE/remote-base"
  fi
  if [[ -n "\${10:-}" ]]; then
    printf '%s\\n' "\${10:-}" >"$CRABBOX_TEST_STATE/remote-origin"
  fi
  exit
fi
cat >/dev/null
`,
  );
  executable(
    cli,
    `#!/usr/bin/env bash
printf 'crabbox %s\\n' "$*" >>"$CRABBOX_TEST_LOG"
case "$1" in
  warmup) printf '%s\\n' "\${CRABBOX_TEST_WARMUP:-ready
leased cbx_fresh slug=fresh-box}" ;;
  ssh) printf '%q\\n' "$CRABBOX_TEST_TRANSPORT" ;;
  run)
    if [[ "$*" == *"bootstrap.sh"* && "\${CRABBOX_TEST_FAIL:-0}" == 1 ]]; then exit 37; fi
    if [[ "$*" == *"mix deps.get"* && "\${CRABBOX_TEST_DEPS_FAIL:-0}" == 1 ]]; then
      printf 'deps failed\\n' >&2
      exit 45
    fi
    if [[ "\${CRABBOX_TEST_NO_WORKROOT:-0}" == 1 ]]; then
      printf 'ssh=crabbox@192.0.2.1\\n'
    else
      printf 'ssh=crabbox@192.0.2.1 workdir=%s\\n' "\${CRABBOX_TEST_WORKROOT:-/tmp/work/cbx_fresh/project}"
    fi
    ;;
  stop|job) ;;
  *) exit 98 ;;
esac
`,
  );
  fs.writeFileSync(path.join(dir, "bootstrap.sh"), "");
  fs.mkdirSync(path.join(dir, "sibling"));
  fs.writeFileSync(path.join(dir, "sibling", "source.txt"), "first\n");
  spawnSync("git", ["init", "-q", "-b", branch], { cwd: dir });
  spawnSync("git", ["config", "user.email", "test@example.com"], { cwd: dir });
  spawnSync("git", ["config", "user.name", "Test"], { cwd: dir });
  spawnSync("git", ["add", "bootstrap.sh"], { cwd: dir });
  spawnSync("git", ["commit", "-qm", "fixture"], { cwd: dir });
  return { dir, log, state, transport, cli };
}

function invoke(f, extraArgs = [], env = {}, cwd = f.dir) {
  return spawnSync(
    "bash",
    [path.join(repoRoot, "ops/converge.sh"), "--bootstrap", "bootstrap.sh", ...extraArgs],
    {
      cwd,
      encoding: "utf8",
      env: {
        ...process.env,
        ...env,
        HOME: path.join(f.dir, "empty-home"),
        PATH: `${f.dir}${path.delimiter}${process.env.PATH ?? ""}`,
        TMPDIR: f.dir,
        CRABBOX: f.cli,
        CRABBOX_TEST_LOG: f.log,
        CRABBOX_TEST_STATE: f.state,
        CRABBOX_TEST_TRANSPORT: f.transport,
      },
    },
  );
}

function git(cwd, args) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  return result.stdout.trim();
}

function addOrigin(f, branch = "main") {
  const origin = path.join(f.dir, "origin.git");
  git(f.dir, ["init", "--bare", "-q", origin]);
  git(f.dir, ["remote", "add", "origin", origin]);
  git(f.dir, ["push", "-q", "origin", `HEAD:refs/heads/${branch}`]);
  return origin;
}

function advanceOrigin(f, origin, branch = "main") {
  const writer = path.join(f.dir, `writer-${Date.now()}`);
  git(f.dir, ["clone", "-q", "--branch", branch, origin, writer]);
  git(writer, ["config", "user.email", "test@example.com"]);
  git(writer, ["config", "user.name", "Test"]);
  fs.writeFileSync(path.join(writer, "advance.txt"), `${Date.now()}\\n`);
  git(writer, ["add", "advance.txt"]);
  git(writer, ["commit", "-qm", "advance origin"]);
  git(writer, ["push", "-q", "origin", branch]);
  return git(writer, ["rev-parse", "HEAD"]);
}

function realTarget(f) {
  const root = `${f.dir}-remote`;
  const target = path.join(root, "project");
  fs.mkdirSync(target, { recursive: true });
  return {
    root,
    target,
    env: { CRABBOX_TEST_EXEC_REMOTE: "1", CRABBOX_TEST_WORKROOT: target },
  };
}

function cleanupRealTarget(f, remote) {
  fs.rmSync("/tmp/seed.bundle", { force: true });
  fs.rmSync(remote.root, { recursive: true, force: true });
  fs.rmSync(f.dir, { recursive: true, force: true });
}

function configPath(remote) {
  return path.join(remote.target, ".dev_tools", "config.toml");
}

function writeConfig(root, content) {
  const file = path.join(root, ".dev_tools", "config.toml");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}

function converge(extraArgs = [], env = {}) {
  const f = fixture(env.CRABBOX_TEST_BRANCH);
  const result = invoke(f, extraArgs, env);
  const calls = fs.existsSync(f.log) ? fs.readFileSync(f.log, "utf8") : "";
  const leftovers = fs.readdirSync(f.dir).filter((name) => name.startsWith("crabbox-converge."));
  fs.rmSync(f.dir, { recursive: true, force: true });
  return { result, calls, leftovers };
}

test("--slug and --lease must be supplied together", () => {
  for (const args of [["--slug", "given-box"], ["--lease", "cbx_given"]]) {
    const { result, calls } = converge(args);
    assert.equal(result.status, 2, result.stdout + result.stderr);
    assert.match(result.stderr, /--slug and --lease must be supplied together/);
    assert.doesNotMatch(calls, /warmup|stop/);
  }
});

test("a fresh successful lease uses CLI SSH access and remains live", () => {
  const { result, calls, leftovers } = converge();
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(calls, /crabbox ssh --id fresh-box/);
  assert.match(calls, /run --id fresh-box --no-sync --no-hydrate -- true/);
  assert.match(calls, /transport argc=1 command=cat > \/tmp\/seed\.crabbox-converge\.\w+\.bundle/);
  assert.doesNotMatch(calls, /crabbox stop/);
  assert.deepEqual(leftovers, []);
});

test("malformed fresh output is stopped by whichever identifier was reported", () => {
  for (const [output, id] of [
    ["leased cbx_fresh", "cbx_fresh"],
    ["ready slug=fresh-box", "fresh-box"],
  ]) {
    const { result, calls } = converge([], { CRABBOX_TEST_WARMUP: output });
    assert.equal(result.status, 2, result.stdout + result.stderr);
    assert.match(calls, new RegExp(`crabbox stop --id ${id}`));
  }
});

test("remote workroot and branch arguments remain shell-quoted", () => {
  const { result, calls } = converge([], {
    CRABBOX_TEST_BRANCH: "test;false",
    CRABBOX_TEST_WORKROOT: "/tmp/work/root;false/project",
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(calls, /root\\;false/);
  assert.match(calls, /test\\;false/);
});

test("missing workroot fails before transport and cleans a fresh lease", () => {
  const { result, calls } = converge([], { CRABBOX_TEST_NO_WORKROOT: "1" });
  assert.equal(result.status, 2, result.stdout + result.stderr);
  assert.match(result.stderr, /did not report an absolute workdir/);
  assert.doesNotMatch(calls, /crabbox ssh|transport/);
  assert.match(calls, /crabbox stop --id fresh-box/);
});

test("fresh failures are cleaned up without replacing the failing status", () => {
  const { result, calls } = converge([], { CRABBOX_TEST_FAIL: "1" });
  assert.equal(result.status, 37, result.stdout + result.stderr);
  assert.match(calls, /crabbox stop --id fresh-box/);
});

test("a supplied lease is never cleaned up on failure", () => {
  const { result, calls } = converge(["--slug", "given-box", "--lease", "cbx_given"], {
    CRABBOX_TEST_FAIL: "1",
  });
  assert.equal(result.status, 37, result.stdout + result.stderr);
  assert.doesNotMatch(calls, /crabbox (warmup|stop)/);
});

test("seed failures clean local and remote bundles before preserving status", () => {
  const { result, calls, leftovers } = converge([], { CRABBOX_TEST_REMOTE_FAIL: "1" });
  assert.equal(result.status, 41, result.stdout + result.stderr);
  assert.match(calls, /transport argc=1 command=rm -f \/tmp\/seed\.crabbox-converge\.\w+\.bundle/);
  assert.deepEqual(leftovers, []);
});

test("sibling hashes skip excluded changes and replace changed content", () => {
  const f = fixture();
  try {
    const args = [
      "--slug",
      "given-box",
      "--lease",
      "cbx_given",
      "--sibling",
      "sibling",
      "--gate-job",
      "gate",
    ];
    const first = invoke(f, args);
    for (const excluded of ["_build", "deps", ".git", "node_modules"]) {
      fs.mkdirSync(path.join(f.dir, "sibling", excluded));
      fs.writeFileSync(path.join(f.dir, "sibling", excluded, "ignored"), "changed\n");
    }
    fs.utimesSync(path.join(f.dir, "sibling"), new Date(0), new Date(0));
    const excluded = invoke(f, args);
    fs.writeFileSync(path.join(f.dir, "sibling", "source.txt"), "second\n");
    const changed = invoke(f, args);
    assert.equal(first.status, 0, first.stdout + first.stderr);
    assert.match(first.stdout, /sibling sibling: placing content/);
    assert.match(excluded.stdout, /sibling sibling: unchanged, skipping/);
    assert.match(changed.stdout, /sibling sibling: placing content/);
    const order = [
      "== bootstrap ==",
      "== sibling",
      "== git seed ==",
      "== config.toml ==",
      "== deps.get",
      "== gate job",
    ].map((part) => first.stdout.indexOf(part));
    assert.deepEqual(order, [...order].sort((a, b) => a - b));
  } finally {
    fs.rmSync(f.dir, { recursive: true, force: true });
  }
});

test("sibling hashes track symlink targets without dereferencing them", () => {
  const f = fixture();
  try {
    const sibling = path.join(f.dir, "sibling");
    fs.writeFileSync(path.join(sibling, "target-a"), "same\n");
    fs.writeFileSync(path.join(sibling, "target-b"), "same\n");
    fs.symlinkSync("target-a", path.join(sibling, "selected"));
    const args = ["--slug", "given-box", "--lease", "cbx_given", "--sibling", "sibling"];
    const first = invoke(f, args);
    fs.unlinkSync(path.join(sibling, "selected"));
    fs.symlinkSync("target-b", path.join(sibling, "selected"));
    const retargeted = invoke(f, args);
    fs.unlinkSync(path.join(sibling, "selected"));
    fs.symlinkSync("missing", path.join(sibling, "selected"));
    const broken = invoke(f, args);
    assert.equal(first.status, 0, first.stdout + first.stderr);
    assert.equal(retargeted.status, 0, retargeted.stdout + retargeted.stderr);
    assert.equal(broken.status, 0, broken.stdout + broken.stderr);
    assert.match(retargeted.stdout, /sibling sibling: placing content/);
    assert.match(broken.stdout, /sibling sibling: placing content/);
  } finally {
    fs.rmSync(f.dir, { recursive: true, force: true });
  }
});

test("reused zero-sibling runs skip matching git seed but always rerun the gate", () => {
  const f = fixture();
  try {
    const args = ["--slug", "given-box", "--lease", "cbx_given", "--gate-job", "gate"];
    const first = invoke(f, args);
    const second = invoke(f, args);
    const calls = fs.readFileSync(f.log, "utf8");
    assert.equal(first.status, 0, first.stdout + first.stderr);
    assert.equal(second.status, 0, second.stdout + second.stderr);
    assert.match(second.stdout, /git seed: unchanged, skipping/);
    assert.equal(calls.match(/crabbox job run --id given-box gate/g)?.length, 2);
    assert.equal(calls.match(/command=cat > \/tmp\/seed\.crabbox-converge\.\w+\.bundle/g)?.length, 1);
    const order = ["== bootstrap ==", "== git seed ==", "== deps.get", "== gate job"].map((part) =>
      second.stdout.indexOf(part),
    );
    assert.deepEqual(order, [...order].sort((a, b) => a - b));
  } finally {
    fs.rmSync(f.dir, { recursive: true, force: true });
  }
});

test("failed sibling staging retains its marker, skips the gate, and cleans a fresh lease", () => {
  const f = fixture();
  try {
    const supplied = ["--slug", "given-box", "--lease", "cbx_given", "--sibling", "sibling"];
    assert.equal(invoke(f, supplied).status, 0);
    const marker = fs.readFileSync(path.join(f.state, "sibling-hash"), "utf8");
    fs.writeFileSync(path.join(f.dir, "sibling", "source.txt"), "replacement\n");
    const failed = invoke(f, ["--sibling", "sibling", "--gate-job", "gate"], {
      CRABBOX_TEST_SIBLING_FAIL: "1",
    });
    const calls = fs.readFileSync(f.log, "utf8");
    assert.equal(failed.status, 44, failed.stdout + failed.stderr);
    assert.equal(fs.readFileSync(path.join(f.state, "sibling-hash"), "utf8"), marker);
    assert.doesNotMatch(calls, /crabbox job run gate/);
    assert.match(calls, /crabbox stop --id fresh-box/);
  } finally {
    fs.rmSync(f.dir, { recursive: true, force: true });
  }
});

test("post-swap marker failure restores the prior remote sibling", () => {
  const f = fixture();
  try {
    const root = path.join(f.state, "remote", "lease");
    const target = path.join(root, "sibling");
    const nameHash = spawnSync("git", ["hash-object", "--stdin"], {
      cwd: f.dir,
      encoding: "utf8",
      input: "sibling",
    }).stdout.trim();
    const marker = path.join(root, ".crabbox-converge", "siblings", nameHash);
    fs.mkdirSync(target, { recursive: true });
    fs.mkdirSync(path.dirname(marker), { recursive: true });
    fs.writeFileSync(path.join(target, "source.txt"), "old remote\n");
    fs.writeFileSync(marker, "old-marker\n");
    const failed = invoke(f, ["--sibling", "sibling", "--gate-job", "gate"], {
      CRABBOX_TEST_EXEC_REMOTE: "1",
      CRABBOX_TEST_FAIL_MARKER: "1",
      CRABBOX_TEST_WORKROOT: path.join(root, "project"),
    });
    const calls = fs.readFileSync(f.log, "utf8");
    assert.notEqual(failed.status, 0, failed.stdout + failed.stderr);
    assert.equal(fs.readFileSync(path.join(target, "source.txt"), "utf8"), "old remote\n");
    assert.equal(fs.readFileSync(marker, "utf8"), "old-marker\n");
    assert.deepEqual(
      fs.readdirSync(root).filter((name) => name.startsWith(".crabbox-converge-")),
      [],
    );
    assert.doesNotMatch(calls, /crabbox job run gate/);
    assert.match(calls, /crabbox stop --id fresh-box/);
  } finally {
    fs.rmSync(f.dir, { recursive: true, force: true });
  }
});

test("git seed does not trust a stale branch ref across A to B to A", () => {
  const f = fixture();
  try {
    const args = ["--slug", "given-box", "--lease", "cbx_given"];
    const commitA = spawnSync("git", ["rev-parse", "HEAD"], { cwd: f.dir, encoding: "utf8" }).stdout.trim();
    assert.equal(invoke(f, args).status, 0);
    fs.writeFileSync(path.join(f.dir, "bootstrap.sh"), "change\n");
    spawnSync("git", ["commit", "-qam", "B"], { cwd: f.dir });
    assert.equal(invoke(f, args).status, 0);
    spawnSync("git", ["update-ref", "refs/heads/test", commitA], { cwd: f.dir });
    fs.writeFileSync(path.join(f.state, "remote-ref"), `${commitA}\n`);
    const returned = invoke(f, args);
    assert.equal(returned.status, 0, returned.stdout + returned.stderr);
    assert.match(returned.stdout, /git seed: placing/);
  } finally {
    fs.rmSync(f.dir, { recursive: true, force: true });
  }
});

test("git seed carries main for remote comparison gates", () => {
  const f = fixture();
  try {
    const main = spawnSync("git", ["rev-parse", "HEAD"], {
      cwd: f.dir,
      encoding: "utf8",
    }).stdout.trim();
    spawnSync("git", ["branch", "main", main], { cwd: f.dir });
    const result = invoke(f, ["--slug", "given-box", "--lease", "cbx_given"]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(fs.readFileSync(path.join(f.state, "remote-base"), "utf8").trim(), main);
    const heads = spawnSync("git", ["bundle", "list-heads", path.join(f.state, "uploaded.bundle")], {
      encoding: "utf8",
    });
    assert.equal(heads.status, 0, heads.stderr);
    assert.match(heads.stdout, new RegExp(`${main} refs/heads/main`));
  } finally {
    fs.rmSync(f.dir, { recursive: true, force: true });
  }
});

test("host fetch bundles and imports an ahead origin ref with its objects", () => {
  const f = fixture("main");
  const origin = addOrigin(f);
  const localBase = git(f.dir, ["rev-parse", "refs/heads/main"]);
  const fetchedBase = advanceOrigin(f, origin);
  const remote = realTarget(f);
  try {
    assert.notEqual(
      spawnSync("git", ["cat-file", "-e", `${fetchedBase}^{commit}`], { cwd: f.dir }).status,
      0,
    );
    const result = invoke(f, ["--slug", "given-box", "--lease", "cbx_given"], remote.env);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(git(remote.target, ["rev-parse", "refs/heads/main"]), localBase);
    assert.equal(git(remote.target, ["rev-parse", "refs/remotes/origin/main"]), fetchedBase);
    git(remote.target, ["cat-file", "-e", `${fetchedBase}^{commit}`]);

    const uploaded = path.join(f.state, "uploaded.bundle");
    assert.ok(
      fs.existsSync(uploaded),
      JSON.stringify({ calls: fs.readFileSync(f.log, "utf8"), state: fs.readdirSync(f.state) }),
    );
    const heads = git(f.dir, ["bundle", "list-heads", uploaded]);
    assert.match(heads, new RegExp(`${fetchedBase} refs/remotes/origin/main`));
  } finally {
    cleanupRealTarget(f, remote);
  }
});

test("host fetch failure warns once and keeps the ordinary local seed usable", () => {
  const f = fixture("main");
  const remote = realTarget(f);
  try {
    const result = invoke(f, ["--slug", "given-box", "--lease", "cbx_given"], remote.env);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(result.stderr.match(/warning:.*origin\/main.*skipped/g)?.length, 1);
    assert.equal(
      spawnSync("git", ["rev-parse", "--verify", "refs/remotes/origin/main"], {
        cwd: remote.target,
      }).status,
      128,
    );
    assert.equal(
      git(remote.target, ["rev-parse", "refs/heads/main"]),
      git(f.dir, ["rev-parse", "refs/heads/main"]),
    );
  } finally {
    cleanupRealTarget(f, remote);
  }
});

test("host fetch failure removes a previously seeded ref before running the gate", () => {
  const f = fixture("main");
  addOrigin(f);
  const remote = realTarget(f);
  const args = ["--slug", "given-box", "--lease", "cbx_given", "--gate-job", "gate"];
  try {
    const seeded = invoke(f, args, remote.env);
    assert.equal(seeded.status, 0, seeded.stdout + seeded.stderr);
    git(remote.target, ["rev-parse", "--verify", "refs/remotes/origin/main"]);
    git(f.dir, ["remote", "set-url", "origin", path.join(f.dir, "missing-origin.git")]);

    const offline = invoke(f, args, remote.env);
    assert.equal(offline.status, 0, offline.stdout + offline.stderr);
    assert.equal(offline.stderr.match(/warning:.*origin\/main.*skipped/g)?.length, 1);
    assert.equal(
      spawnSync("git", ["rev-parse", "--verify", "refs/remotes/origin/main"], {
        cwd: remote.target,
      }).status,
      128,
    );
  } finally {
    cleanupRealTarget(f, remote);
  }
});

test("origin movement invalidates reuse while an unchanged origin keeps the fast path", () => {
  const f = fixture("main");
  const origin = addOrigin(f);
  const remote = realTarget(f);
  const args = ["--slug", "given-box", "--lease", "cbx_given"];
  try {
    const first = invoke(f, args, remote.env);
    const second = invoke(f, args, remote.env);
    const advanced = advanceOrigin(f, origin);
    const third = invoke(f, args, remote.env);
    const fourth = invoke(f, args, remote.env);
    const calls = fs.readFileSync(f.log, "utf8");

    for (const result of [first, second, third, fourth]) {
      assert.equal(result.status, 0, result.stdout + result.stderr);
    }
    assert.match(second.stdout, /git seed: unchanged, skipping/);
    assert.match(third.stdout, /git seed: placing/);
    assert.match(fourth.stdout, /git seed: unchanged, skipping/);
    assert.equal(git(remote.target, ["rev-parse", "refs/remotes/origin/main"]), advanced);
    assert.equal(calls.match(/command=cat > \/tmp\/seed\.crabbox-converge\.\w+\.bundle/g)?.length, 2);
  } finally {
    cleanupRealTarget(f, remote);
  }
});

test("config reconciliation restores, skips identical bytes, and overwrites changes", () => {
  const f = fixture("main");
  const remote = realTarget(f);
  const args = ["--slug", "given-box", "--lease", "cbx_given"];
  try {
    writeConfig(f.dir, "host config v1\n");
    const restored = invoke(f, args, remote.env);
    assert.equal(restored.status, 0, restored.stdout + restored.stderr);
    assert.equal(fs.readFileSync(configPath(remote), "utf8"), "host config v1\n");

    const before = fs.statSync(configPath(remote));
    const identical = invoke(f, args, remote.env);
    const after = fs.statSync(configPath(remote));
    assert.equal(identical.status, 0, identical.stdout + identical.stderr);
    assert.match(identical.stdout, /config\.toml: unchanged, skipping/);
    assert.equal(after.ino, before.ino);
    assert.equal(after.mtimeMs, before.mtimeMs);

    fs.writeFileSync(configPath(remote), "stale box config\n");
    const overwritten = invoke(f, args, remote.env);
    assert.equal(overwritten.status, 0, overwritten.stdout + overwritten.stderr);
    assert.equal(fs.readFileSync(configPath(remote), "utf8"), "host config v1\n");
  } finally {
    cleanupRealTarget(f, remote);
  }
});

test("missing host config removes stale box config", () => {
  const f = fixture("main");
  const remote = realTarget(f);
  try {
    writeConfig(remote.target, "stale box config\n");
    const result = invoke(f, ["--slug", "given-box", "--lease", "cbx_given"], remote.env);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /config\.toml: stale file removed/);
    assert.equal(fs.existsSync(configPath(remote)), false);
  } finally {
    cleanupRealTarget(f, remote);
  }
});

test("linked worktrees use main config fallback and prefer a local override", () => {
  const f = fixture("main");
  const linked = `${f.dir}-linked`;
  const remote = realTarget(f);
  const args = ["--slug", "given-box", "--lease", "cbx_given"];
  try {
    writeConfig(f.dir, "main checkout config\n");
    git(f.dir, ["worktree", "add", "-q", "-b", "linked", linked]);
    const fallback = invoke(f, args, remote.env, linked);
    assert.equal(fallback.status, 0, fallback.stdout + fallback.stderr);
    assert.equal(fs.readFileSync(configPath(remote), "utf8"), "main checkout config\n");

    writeConfig(linked, "linked override\n");
    const overridden = invoke(f, args, remote.env, linked);
    assert.equal(overridden.status, 0, overridden.stdout + overridden.stderr);
    assert.equal(fs.readFileSync(configPath(remote), "utf8"), "linked override\n");
  } finally {
    spawnSync("git", ["worktree", "remove", "--force", linked], { cwd: f.dir });
    fs.rmSync(linked, { recursive: true, force: true });
    cleanupRealTarget(f, remote);
  }
});

test("failed config transfer removes its temp file and preserves the previous target", () => {
  const f = fixture("main");
  const remote = realTarget(f);
  try {
    writeConfig(f.dir, "replacement config\n");
    writeConfig(remote.target, "previous box config\n");
    const result = invoke(
      f,
      ["--slug", "given-box", "--lease", "cbx_given", "--gate-job", "gate"],
      { ...remote.env, CRABBOX_TEST_FAIL_CONFIG_TRANSFER: "1" },
    );
    const calls = fs.readFileSync(f.log, "utf8");
    assert.notEqual(result.status, 0, result.stdout + result.stderr);
    assert.equal(fs.readFileSync(configPath(remote), "utf8"), "previous box config\n");
    assert.deepEqual(
      fs.readdirSync(path.dirname(configPath(remote))).filter((name) => name.startsWith("config.toml.tmp.")),
      [],
    );
    assert.doesNotMatch(calls, /mix deps\.get|crabbox job run/);
  } finally {
    cleanupRealTarget(f, remote);
  }
});

test("base movement invalidates reuse and explicit non-main bases are bundled", () => {
  const f = fixture();
  try {
    const oldBase = spawnSync("git", ["rev-parse", "HEAD"], {
      cwd: f.dir,
      encoding: "utf8",
    }).stdout.trim();
    spawnSync("git", ["branch", "trunk", oldBase], { cwd: f.dir });
    const args = [
      "--slug",
      "given-box",
      "--lease",
      "cbx_given",
      "--base-ref",
      "trunk",
    ];
    assert.equal(invoke(f, args).status, 0);
    fs.writeFileSync(path.join(f.dir, "base.txt"), "moved\n");
    spawnSync("git", ["add", "base.txt"], { cwd: f.dir });
    spawnSync("git", ["commit", "-qm", "move base"], { cwd: f.dir });
    const newBase = spawnSync("git", ["rev-parse", "HEAD"], {
      cwd: f.dir,
      encoding: "utf8",
    }).stdout.trim();
    spawnSync("git", ["update-ref", "refs/heads/trunk", newBase], { cwd: f.dir });
    spawnSync("git", ["reset", "--hard", "-q", oldBase], { cwd: f.dir });
    const moved = invoke(f, args);
    assert.equal(moved.status, 0, moved.stdout + moved.stderr);
    assert.match(moved.stdout, /git seed: placing/);
    assert.equal(fs.readFileSync(path.join(f.state, "remote-base"), "utf8").trim(), newBase);
    const heads = spawnSync("git", ["bundle", "list-heads", path.join(f.state, "uploaded.bundle")], {
      encoding: "utf8",
    });
    assert.match(heads.stdout, new RegExp(`${newBase} refs/heads/trunk`));
  } finally {
    fs.rmSync(f.dir, { recursive: true, force: true });
  }
});

test("repos without a base ref ignore stale remote main and converge", () => {
  const f = fixture();
  try {
    const args = ["--slug", "given-box", "--lease", "cbx_given"];
    assert.equal(invoke(f, args).status, 0);
    fs.writeFileSync(path.join(f.state, "remote-base"), "deadbeef\n");
    const reused = invoke(f, args);
    assert.equal(reused.status, 0, reused.stdout + reused.stderr);
    assert.match(reused.stdout, /git seed: unchanged, skipping/);
  } finally {
    fs.rmSync(f.dir, { recursive: true, force: true });
  }
});

test("main branch bundles one ref and reuses cleanly", () => {
  const f = fixture("main");
  try {
    const args = ["--slug", "given-box", "--lease", "cbx_given"];
    const first = invoke(f, args);
    const second = invoke(f, args);
    assert.equal(first.status, 0, first.stdout + first.stderr);
    assert.equal(second.status, 0, second.stdout + second.stderr);
    assert.match(second.stdout, /git seed: unchanged, skipping/);
    const heads = spawnSync("git", ["bundle", "list-heads", path.join(f.state, "uploaded.bundle")], {
      encoding: "utf8",
    });
    assert.equal(heads.stdout.trim().split("\n").length, 1);
    assert.match(heads.stdout, /refs\/heads\/main/);
  } finally {
    fs.rmSync(f.dir, { recursive: true, force: true });
  }
});

test("real seed transaction permits former scratch branch names", () => {
  const f = fixture("_seed");
  const remote = path.join(f.dir, "remote");
  try {
    const head = spawnSync("git", ["rev-parse", "HEAD"], {
      cwd: f.dir,
      encoding: "utf8",
    }).stdout.trim();
    spawnSync("git", ["branch", "_base_seed", head], { cwd: f.dir });
    fs.mkdirSync(remote);
    const args = [
      "--slug",
      "given-box",
      "--lease",
      "cbx_given",
      "--base-ref",
      "_base_seed",
    ];
    const env = { CRABBOX_TEST_EXEC_REMOTE: "1", CRABBOX_TEST_WORKROOT: remote };
    const first = invoke(f, args, env);
    const second = invoke(f, args, env);
    assert.equal(first.status, 0, first.stdout + first.stderr);
    assert.equal(second.status, 0, second.stdout + second.stderr);
    assert.match(second.stdout, /git seed: unchanged, skipping/);
    for (const branch of ["_seed", "_base_seed"]) {
      const actual = spawnSync("git", ["rev-parse", `refs/heads/${branch}`], {
        cwd: remote,
        encoding: "utf8",
      });
      assert.equal(actual.stdout.trim(), head);
    }
  } finally {
    fs.rmSync("/tmp/seed.bundle", { force: true });
    fs.rmSync(f.dir, { recursive: true, force: true });
  }
});

test("dependency failure is emitted once and prevents the gate", () => {
  const { result, calls } = converge(["--gate-job", "gate"], { CRABBOX_TEST_DEPS_FAIL: "1" });
  assert.equal(result.status, 45, result.stdout + result.stderr);
  assert.match(result.stderr, /deps failed/);
  assert.equal(calls.match(/mix deps.get/g)?.length, 1);
  assert.match(calls, /run --id fresh-box --no-sync --no-hydrate -- bash -lc \[ ! -f mix\.exs \] \|\| mix deps\.get/);
  assert.doesNotMatch(calls, /crabbox job run gate/);
});

const BOX_ARGS = ["--slug", "given-box", "--lease", "cbx_given"];

function commitFile(dir, name, content) {
  fs.writeFileSync(path.join(dir, name), content);
  git(dir, ["add", name]);
  git(dir, ["commit", "-qm", name]);
  return git(dir, ["rev-parse", "HEAD"]);
}

// Branch `work` beside `main`, with a 200 KB file in their shared history, and a box that has both.
// Each `main` and `work` also hold a file of their own, so each tip has a blob only it reaches.
function seededBox(t, { origin = false } = {}) {
  const f = fixture("main");
  const remote = realTarget(f);
  t.after(() => cleanupRealTarget(f, remote));
  const shared = commitFile(f.dir, "big.bin", randomBytes(200_000));
  git(f.dir, ["checkout", "-qb", "work"]);
  commitFile(f.dir, "work.txt", "work\n");
  git(f.dir, ["checkout", "-q", "main"]);
  const base = commitFile(f.dir, "base.txt", "base\n");
  if (origin) addOrigin(f);
  git(f.dir, ["checkout", "-q", "work"]);
  const run = (extra = []) => invoke(f, [...BOX_ARGS, ...extra], remote.env);
  const first = run();
  assert.equal(first.status, 0, first.stdout + first.stderr);
  return { f, remote, shared, base, run, first: sent(first) };
}

function sent(result) {
  const match = result.stdout.match(/^git seed: sent (full|changes) bytes=(\d+) seconds=\d+$/m);
  assert.ok(match, result.stdout + result.stderr);
  return { kind: match[1], bytes: Number(match[2]) };
}

function assertBoxRefs(box, refs) {
  for (const [ref, oid] of Object.entries(refs)) {
    assert.equal(git(box.remote.target, ["rev-parse", ref]), oid, ref);
  }
  git(box.remote.target, ["fsck", "--connectivity-only"]);
}

// Loses one object of the box's repository, as a damaged lane folder would.
function loseObject(box, spec) {
  const oid = git(box.f.dir, ["rev-parse", spec]);
  const objects = path.join(box.remote.target, ".git", "objects");
  const packs = path.join(objects, "pack");
  for (const name of fs.readdirSync(packs).filter((file) => file.endsWith(".pack"))) {
    const pack = fs.readFileSync(path.join(packs, name));
    for (const ext of ["pack", "idx", "rev"]) {
      fs.rmSync(path.join(packs, name.replace(/pack$/, ext)), { force: true });
    }
    const unpacked = spawnSync("git", ["unpack-objects", "-q"], {
      cwd: box.remote.target,
      input: pack,
    });
    assert.equal(unpacked.status, 0, String(unpacked.stderr));
  }
  fs.rmSync(path.join(objects, oid.slice(0, 2), oid.slice(2)));
  return oid;
}

function planUploads(box, ...uploads) {
  fs.writeFileSync(path.join(box.f.state, "uploads"), uploads.map((upload) => `${upload}\n`).join(""));
}

function assertNoSeedFiles(box) {
  const calls = fs.readFileSync(box.f.log, "utf8");
  for (const [, file] of calls.matchAll(/cat > (\/tmp\/seed\.\S+\.bundle)/g)) {
    assert.equal(fs.existsSync(file), false, file);
  }
  const local = fs.readdirSync(box.f.dir).filter((name) => name.startsWith("crabbox-converge."));
  assert.deepEqual(local, []);
}

test("CV-1: a new commit sends only its own objects", (t) => {
  const box = seededBox(t);
  assert.equal(box.first.kind, "full");
  const head = commitFile(box.f.dir, "next.txt", "next\n");
  const result = box.run();
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, new RegExp(`git seed: placing ${head}`));
  const { kind, bytes } = sent(result);
  assert.equal(kind, "changes");
  assert.ok(bytes > 0 && bytes * 10 < box.first.bytes, `${bytes} of ${box.first.bytes}`);
  assertBoxRefs(box, { HEAD: head, "refs/heads/work": head, "refs/heads/main": box.base });
  assertNoSeedFiles(box);
});

test("CV-2: a branch moved back to a commit the box has sends no bundle", (t) => {
  const box = seededBox(t);
  git(box.f.dir, ["reset", "-q", "--hard", box.shared]);
  fs.rmSync(path.join(box.f.state, "uploaded.bundle"));
  const result = box.run();
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.deepEqual(sent(result), { kind: "changes", bytes: 0 });
  assert.equal(fs.existsSync(path.join(box.f.state, "uploaded.bundle")), false);
  assertBoxRefs(box, { HEAD: box.shared, "refs/heads/main": box.base });
});

test("CV-3: a box that shares no commit gets the full history", (t) => {
  const f = fixture("main");
  const remote = realTarget(f);
  t.after(() => cleanupRealTarget(f, remote));
  git(remote.target, ["init", "-q", "-b", "other"]);
  git(remote.target, ["config", "user.email", "other@example.com"]);
  git(remote.target, ["config", "user.name", "Other"]);
  commitFile(remote.target, "other.txt", "other\n");
  const head = git(f.dir, ["rev-parse", "HEAD"]);
  const result = invoke(f, BOX_ARGS, remote.env);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(sent(result).kind, "full");
  assert.doesNotMatch(result.stdout, /changes not applied/);
  assertBoxRefs({ remote }, { HEAD: head });
});

test("CV-4: a blob the box's head lost comes back with the full history", (t) => {
  const box = seededBox(t);
  const blob = loseObject(box, "work:work.txt");
  const same = box.run();
  assert.equal(same.status, 0, same.stdout + same.stderr);
  assert.match(same.stdout, /git seed: unchanged, skipping/);

  const head = commitFile(box.f.dir, "next.txt", "next\n");
  const result = box.run();
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /git seed: changes not applied, sending the full history/);
  assert.equal(sent(result).kind, "full");
  git(box.remote.target, ["cat-file", "-e", blob]);
  assertBoxRefs(box, { HEAD: head });
});

test("CV-5: a cut small bundle falls back to the full one; a cut full one stops the converge", (t) => {
  const box = seededBox(t);
  const head = commitFile(box.f.dir, "next.txt", "next\n");
  planUploads(box, "cut");
  const recovered = box.run();
  assert.equal(recovered.status, 0, recovered.stdout + recovered.stderr);
  assert.equal(sent(recovered).kind, "full");
  assert.ok(sent(recovered).bytes > box.first.bytes);
  assertBoxRefs(box, { HEAD: head });
  assertNoSeedFiles(box);

  commitFile(box.f.dir, "later.txt", "later\n");
  planUploads(box, "cut", "cut");
  const refused = box.run(["--gate-job", "gate"]);
  assert.notEqual(refused.status, 0, refused.stdout + refused.stderr);
  assert.doesNotMatch(fs.readFileSync(box.f.log, "utf8"), /crabbox job run/);
  assertBoxRefs(box, { HEAD: head });
  assertNoSeedFiles(box);
});

for (const origin of [false, true]) {
  test(`CV-6: an unmoved base stays right on the box (origin ref: ${origin})`, (t) => {
    const box = seededBox(t, { origin });
    const head = commitFile(box.f.dir, "next.txt", "next\n");
    const result = box.run();
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(sent(result).kind, "changes");
    const refs = { HEAD: head, "refs/heads/main": box.base };
    if (origin) refs["refs/remotes/origin/main"] = box.base;
    assertBoxRefs(box, refs);
  });
}

for (const [shape, move] of [
  ["small bundle", (box) => commitFile(box.f.dir, "next.txt", "next\n")],
  ["refs only", (box) => git(box.f.dir, ["reset", "-q", "--hard", box.shared])],
]) {
  test(`CV-7: a blob only the base lost comes back with the full history (${shape})`, (t) => {
    const box = seededBox(t);
    const blob = loseObject(box, "main:base.txt");
    move(box);
    const result = box.run();
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(sent(result).kind, "full");
    git(box.remote.target, ["cat-file", "-e", blob]);
    assertBoxRefs(box, { HEAD: git(box.f.dir, ["rev-parse", "HEAD"]), "refs/heads/main": box.base });
  });

  test(`CV-8: a box that cannot be repaired keeps its refs and runs no gate (${shape})`, (t) => {
    const box = seededBox(t);
    const before = git(box.remote.target, ["for-each-ref"]);
    loseObject(box, "main:base.txt");
    move(box);
    planUploads(box, ...(shape === "refs only" ? ["cut"] : ["ok", "cut"]));
    const result = box.run(["--gate-job", "gate"]);
    assert.notEqual(result.status, 0, result.stdout + result.stderr);
    assert.doesNotMatch(fs.readFileSync(box.f.log, "utf8"), /crabbox job run/);
    assert.equal(git(box.remote.target, ["for-each-ref"]), before);
    assertNoSeedFiles(box);
  });
}

test("CV-9: a tip query that fails after printing tips sends the full history", (t) => {
  const box = seededBox(t);
  const head = commitFile(box.f.dir, "next.txt", "next\n");
  box.remote.env.CRABBOX_TEST_TIPS_FAIL = "1";
  const result = box.run();
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(sent(result).kind, "full");
  assert.doesNotMatch(result.stdout, /changes not applied/);
  assertBoxRefs(box, { HEAD: head });
  assertNoSeedFiles(box);
});
