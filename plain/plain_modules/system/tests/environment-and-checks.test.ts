// conformance tests of system:node-support
// conformance tests of system:core-identity
// conformance tests of system:report-checks

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

const buildRoot = path.resolve(process.cwd());
const systemEntryUrl = pathToFileURL(
  path.join(buildRoot, "src/system/index.ts"),
).href;
const environmentEntryUrl = pathToFileURL(
  path.join(buildRoot, "src/system/environment.ts"),
).href;

const { nodeVersionOk, verdictOf, describeChecks } = await import(
  systemEntryUrl
);

function readInstalledPackageVersion(
  fromDir: string,
  packageName: string,
): string {
  const parts = packageName.split("/");
  let dir = path.resolve(fromDir);
  while (true) {
    const manifestPath = path.join(
      dir,
      "node_modules",
      ...parts,
      "package.json",
    );
    if (fs.existsSync(manifestPath)) {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as {
        name?: string;
        version?: string;
      };
      if (
        manifest.name === packageName &&
        typeof manifest.version === "string" &&
        manifest.version.length > 0
      ) {
        return manifest.version;
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      throw new Error(
        `Could not locate installed manifest for ${packageName} from ${fromDir}`,
      );
    }
    dir = parent;
  }
}

// conformance scenario minimum of system:node-support
test("conformance scenario minimum of system:node-support", () => {
  assert.strictEqual(nodeVersionOk("22.18.99"), false);
  assert.strictEqual(nodeVersionOk("22.19.0"), true);
  assert.strictEqual(nodeVersionOk("23.0.0"), true);
});

// conformance scenario loaded-package of system:core-identity
test("conformance scenario loaded-package of system:core-identity", () => {
  const pkgManifest = JSON.parse(
    fs.readFileSync(path.join(buildRoot, "package.json"), "utf8"),
  ) as {
    version: string;
  };
  const expectedVersion = pkgManifest.version;
  assert.strictEqual(typeof expectedVersion, "string");
  assert.ok(expectedVersion.length > 0);

  const expectedPiVersion = readInstalledPackageVersion(
    buildRoot,
    "@earendil-works/pi-coding-agent",
  );
  assert.ok(expectedPiVersion.length > 0);

  let expectedCommit: string | null = null;
  let expectedDirty: boolean | null = null;
  if (fs.existsSync(path.join(buildRoot, ".git"))) {
    const head = spawnSync("git", ["rev-parse", "HEAD"], {
      cwd: buildRoot,
      encoding: "utf8",
    });
    if (head.status === 0 && head.stdout.trim().length > 0) {
      expectedCommit = head.stdout.trim();
    }
    const status = spawnSync(
      "git",
      ["status", "--porcelain", "--untracked-files=no"],
      {
        cwd: buildRoot,
        encoding: "utf8",
      },
    );
    if (status.status === 0) {
      expectedDirty = status.stdout.trim().length > 0;
    }
  }

  const outsideDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "turri-core-id-outside-"),
  );
  try {
    const callerVersion = `${expectedVersion}-caller-fixture`;
    const callerManifestPath = path.join(outsideDir, "package.json");
    fs.writeFileSync(
      callerManifestPath,
      JSON.stringify(
        { name: "caller-fixture", version: callerVersion },
        null,
        2,
      ),
      "utf8",
    );

    execFileSync("git", ["init"], { cwd: outsideDir, stdio: "ignore" });
    execFileSync("git", ["config", "user.name", "Caller Fixture"], {
      cwd: outsideDir,
      stdio: "ignore",
    });
    execFileSync("git", ["config", "user.email", "caller@example.com"], {
      cwd: outsideDir,
      stdio: "ignore",
    });
    execFileSync("git", ["add", "package.json"], {
      cwd: outsideDir,
      stdio: "ignore",
    });
    execFileSync("git", ["commit", "-m", "caller fixture commit"], {
      cwd: outsideDir,
      stdio: "ignore",
    });
    const callerCommit = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: outsideDir,
      encoding: "utf8",
    }).trim();
    assert.ok(callerCommit.length > 0);
    fs.appendFileSync(callerManifestPath, "\n", "utf8");

    const script = `
      const sys = await import(process.env.SYSTEM_ENTRY_URL);
      const envMod = await import(process.env.ENV_ENTRY_URL);
      process.stdout.write(JSON.stringify({
        packageRoot: sys.PACKAGE_ROOT,
        identity: sys.coreIdentity(),
        version: sys.coreVersion(),
        pi: envMod.piVersion(),
      }));
    `;

    const stdout = execFileSync(
      process.execPath,
      ["--input-type=module", "-e", script],
      {
        cwd: outsideDir,
        encoding: "utf8",
        env: {
          ...process.env,
          SYSTEM_ENTRY_URL: systemEntryUrl,
          ENV_ENTRY_URL: environmentEntryUrl,
        },
      },
    );

    const result = JSON.parse(stdout) as {
      packageRoot: string;
      identity: {
        version: string | null;
        git_commit: string | null;
        git_dirty: boolean | null;
      };
      version: {
        version: string | null;
        commit: string | null;
        changed: boolean | null;
        pi: string | null;
      };
      pi?: string;
    };

    assert.strictEqual(
      fs.realpathSync(result.packageRoot),
      fs.realpathSync(buildRoot),
    );
    assert.notStrictEqual(result.identity.version, callerVersion);
    assert.notStrictEqual(result.identity.git_commit, callerCommit);
    assert.notStrictEqual(result.version.commit, callerCommit);
    assert.deepStrictEqual(result.identity, {
      version: expectedVersion,
      git_commit: expectedCommit,
      git_dirty: expectedDirty,
    });
    assert.deepStrictEqual(result.version, {
      version: expectedVersion,
      commit: expectedCommit,
      changed: expectedDirty,
      pi: expectedPiVersion,
    });
    assert.strictEqual(result.pi, expectedPiVersion);
  } finally {
    fs.rmSync(outsideDir, { recursive: true, force: true });
  }
});

// conformance scenario missing-wins of system:report-checks
test("conformance scenario missing-wins of system:report-checks", () => {
  const checks = [
    { level: "limited", name: "Shell", detail: "slow" },
    { level: "missing", name: "Git", detail: "absent", fix: "install" },
  ];

  assert.deepStrictEqual(verdictOf(checks), {
    ready: false,
    limited: false,
    text: "Not ready: 1 thing to fix (✗ above).",
  });
  assert.strictEqual(
    describeChecks(checks),
    "! Shell: slow\n✗ Git: absent\n    → install\n\nNot ready: 1 thing to fix (✗ above).",
  );
});

// conformance scenario limits-only of system:report-checks
test("conformance scenario limits-only of system:report-checks", () => {
  assert.deepStrictEqual(
    verdictOf([{ level: "limited", name: "Shell", detail: "slow" }]),
    {
      ready: true,
      limited: true,
      text: "Ready, with limits (! above).",
    },
  );
  assert.deepStrictEqual(verdictOf([]), {
    ready: true,
    limited: false,
    text: "Ready.",
  });
});
