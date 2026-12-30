// conformance tests of project:project-paths
import path from "node:path";
import test from "node:test";
import { withTempDir, writeFixture } from "./support/plain.ts";
import { assertSamePath, loadProject } from "./support/project.ts";

// conformance scenario nested-module of project:project-paths
void test("nested-module: locates enclosing project by legacy config and returns module code, test and dist paths", async () => {
  const { buildDirUnder, distDirFor, modulesRoot, projectDirOf, testsDirUnder } = await loadProject();
  await withTempDir("project-paths-", (dir) => {
    writeFixture(dir, "config.old.yaml", "review: true\n");
    const apiPlain = writeFixture(dir, "src/api.plain", "***implementation reqs***\n- Node\n");

    const projectDir = projectDirOf(apiPlain);
    assertSamePath(projectDir, dir);

    const modRoot = modulesRoot(projectDir);
    assertSamePath(buildDirUnder(modRoot, "api"), path.join(dir, "plain_modules", "api", "code"));
    assertSamePath(testsDirUnder(modRoot, "api"), path.join(dir, "plain_modules", "api", "tests"));
    assertSamePath(distDirFor(projectDir, "api"), path.join(dir, "dist", "api"));
  });
});
