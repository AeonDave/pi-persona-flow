import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

function json(relative: string) {
	return JSON.parse(readFileSync(new URL(relative, import.meta.url), "utf8"));
}

test("the dashboard qualifies Pi 1.0 and ships its web UI without host copies", () => {
	const manifest = json("../package.json");
	const lock = json("../package-lock.json");
	assert.equal(manifest.name, "@aeondave/pi-persona-flow");
	assert.equal(lock.name, manifest.name);
	assert.equal(lock.packages[""].name, manifest.name);
	assert.equal(manifest.publishConfig.access, "public");
	assert.ok(manifest.keywords.includes("pi-package"));
	assert.equal(manifest.engines.node, ">=22.19.0");
	assert.equal(lock.version, manifest.version);
	assert.equal(lock.packages[""].version, manifest.version);
	assert.equal(manifest.peerDependencies["@earendil-works/pi-coding-agent"], "*");
	assert.equal(manifest.peerDependenciesMeta["@earendil-works/pi-coding-agent"].optional, true);
  assert.equal(manifest.devDependencies["@earendil-works/pi-coding-agent"], "1.0.0");
  for (const host of ["pi-ai", "pi-agent-core", "pi-coding-agent", "pi-tui"]) assert.equal(manifest.devDependencies[`@earendil-works/${host}`], "1.0.0");
	assert.equal(manifest.dependencies?.["@earendil-works/pi-coding-agent"], undefined);
	assert.deepEqual(manifest.pi.extensions, ["./src/extension.ts"]);
	assert.ok(manifest.files.includes("dist/web"));
	assert.ok(manifest.files.includes("dist/service.mjs"), "npm installs need a native JavaScript service");
	assert.match(manifest.scripts.test, /--import \.\/test\/setup\/hermetic-env\.ts/);
});

test("web keeps React and its renderer on the same release", () => {
  const lock = json("../web/package-lock.json");
  const react = lock.packages["node_modules/react"].version;
  assert.ok(react);
  assert.equal(lock.packages["node_modules/react-dom"].version, react);
});

test("CI covers all desktop platforms with audit, backend, frontend and build gates", () => {
	const workflow = readFileSync(new URL("../.github/workflows/test.yml", import.meta.url), "utf8");
	const actions = [...workflow.matchAll(/uses:\s+[^\s@]+@([^\s]+)/g)];
	assert.ok(actions.length >= 2);
	for (const action of actions) assert.match(action[1]!, /^[a-f0-9]{40}$/);
	for (const platform of ["ubuntu-latest", "windows-latest", "macos-latest"]) assert.ok(workflow.includes(platform));
	assert.match(workflow, /permissions:\s*\n\s+contents: read/);
  assert.match(workflow, /persist-credentials: false/);
  assert.match(workflow, /node-version: 22\.19\.0/);
  assert.match(workflow, /^\s+npm install .*@earendil-works\/pi-coding-agent@1\.12\.0\s*$/m);
  assert.match(workflow, /node --import tsx scripts\/qualify-host\.mjs/);
  assert.match(workflow, /scripts\/qualify-package\.ts .*node_modules\/@aeondave\/pi-persona-flow\/src\/extension\.ts/);
  assert.match(workflow, /node-version: 26\./);
  assert.match(workflow, /repository: AeonDave\/pi-persona\s+ref: [a-f0-9]{40}\b/);
  assert.match(workflow, /scripts\/qualify-host\.mjs .*pi-persona\/src\/extension\.ts/);
	for (const command of ["npm audit --audit-level=low", "npm --prefix web audit --audit-level=low", "npm run typecheck:all", "npm run test:all", "npm run build"]) assert.ok(workflow.includes(command));
});
