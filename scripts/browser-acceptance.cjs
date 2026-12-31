// Open the URL printed by test-results/serve-fixture.mts, then run with playwright-cli run-code.
async (page) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    window.__flowRAF = 0;
    const request = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (callback) => {
      window.__flowRAF += 1;
      return request(callback);
    };
  });
  await page.reload();
  const worker = page.getByRole("button", { name: /^agent Dewglass, waiting/ });
  await worker.waitFor();
  await worker.click();
  const inspector = page.getByRole("complementary", { name: "Selected node inspector" });
  if (!(await inspector.getByRole("heading", { name: "Dewglass", exact: true }).isVisible())) throw new Error("worker alias not shown");
  const route = inspector.locator('[title="scout → supervisor"]');
  if ((await route.innerText()) !== "OUT → Alpha") throw new Error("route aliases or direction incorrect");
  await page.getByRole("button", { name: /^instance Alpha,/ }).first().click();
  if (!(await inspector.getByText("OUT → Remote", { exact: true }).isVisible())) throw new Error("exocom alias not shown");
  await inspector.getByRole("button", { name: /unverified.*async:run-1/i }).click();
  const review = inspector.getByRole("region", { name: "Critic review" });
  if (!(await review.getByText("1 open", { exact: true }).isVisible()) ||
      !(await review.getByText("No valid check for round 2").isVisible())) throw new Error("review history missing or mislabeled");
  await inspector.getByRole("button", { name: "Back to overview" }).click();
  const search = page.getByRole("searchbox", { name: "Find a session, agent or tool" });
  await search.fill("Worker 10");
  await search.press("Enter");
  await inspector.getByRole("heading", { name: "Worker 10", exact: true }).waitFor();
  await search.press("Escape");
  if (await search.inputValue()) throw new Error("Esc did not reset search");
  const attention = page.getByRole("button", { name: /Needs attention/ });
  await attention.click();
  const alerts = page.getByRole("complementary", { name: "Needs attention" });
  const targets = await page.locator(".node-agent strong").allTextContents();
  if (targets.sort().join(",") !== "Dewglass,Worker 10,critic-loop") throw new Error("attention lost a failed council or kept unrelated branches");
  await page.screenshot({ path: "test-results/flow-attention.png" });
  await alerts.getByRole("button", { name: /Acknowledge alert: Agent failed/ }).click();
  if (await page.locator(".node-agent").count() !== 2) throw new Error("acknowledged branch remained in active view");
  await alerts.getByRole("button", { name: /Acknowledged/ }).click();
  await alerts.getByRole("button", { name: /Restore alert/ }).click();
  await alerts.getByRole("button", { name: /^Active/ }).click();
  await alerts.locator("article").filter({ hasText: "Dewglass" }).getByRole("button", { name: "Traffic" }).click();
  if (await page.locator(".route").count() !== 1) throw new Error("Traffic should show only this worker");
  await page.getByRole("button", { name: "Clear activity focus" }).click();
  await page.getByRole("button", { name: "Map", exact: true }).click();
  await attention.click();
  await alerts.getByRole("button", { name: "Trace", exact: true }).click();
  if (await page.locator("button.trace-row").count() !== 1) throw new Error("Unrelated trace rows");
  await page.getByRole("button", { name: "Map", exact: true }).click();
  await attention.click();
  await attention.click();
  await page.getByRole("combobox", { name: "Stream" }).selectOption("pi-persona::alpha");
  if (await page.locator(".node-instance").count() !== 1 || await page.locator(".node-agent").count() !== 1) throw new Error("stream filter not scoped");
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await worker.click();
  // From a node to its own rows and back, without touching the reader's filters.
  await inspector.getByRole("group", { name: "Open this node in" }).getByRole("button", { name: "Traffic" }).click();
  if (await page.locator(".route").count() !== 1) throw new Error("node link should show only this worker's traffic");
  await page.getByRole("button", { name: "Back to Map" }).click();
  if (!(await inspector.getByRole("heading", { name: "Dewglass", exact: true }).isVisible())) throw new Error("return lost the selected node");
  const text = await page.locator("body").innerText();
  if (/CANARY|cat \/etc\/shadow/.test(text)) throw new Error("unsafe payload reached DOM");
  await page.getByRole("button", { name: "REVIEW", exact: true }).click();
  await page.getByRole("slider", { name: "Replay event position in recorded order", exact: true }).press("Home");
  const slider = page.getByRole("slider", { name: "Replay event position in recorded order", exact: true });
  await page.getByRole("button", { name: "Next event", exact: true }).click();
  if (await slider.inputValue() !== "1") throw new Error("next event did not advance one step");
  await page.getByRole("button", { name: "Previous event", exact: true }).click();
  if (await slider.inputValue() !== "0") throw new Error("previous event did not step back");
  await page.getByRole("button", { name: "Play replay", exact: true }).click();
  await page.getByRole("button", { name: "Pause replay", exact: true }).click();
  await page.getByRole("button", { name: "Return to live", exact: true }).click();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await worker.waitFor();
  // A keep-alive SSE comment does not warrant animation; allow isolated redraws, not a RAF loop.
  const before = await page.evaluate(() => window.__flowRAF);
  await page.waitForTimeout(1500);
  const idleRAF = await page.evaluate((previous) => window.__flowRAF - previous, before);
  if (idleRAF > 10) throw new Error(`idle RAF loop: ${idleRAF} callbacks in 1.5s`);
  const api = page.url().replace("/?", "/api/snapshot?");
  const response = await page.request.get(api);
  if (response.status() !== 200 || /CANARY|cat \/etc\/shadow/.test(await response.text())) throw new Error("API projection failed");
  if (errors.length) throw new Error(errors.join("\n"));
  return { waitingAlias: "Dewglass", intercomRoute: "OUT → Alpha", exocomRoute: "OUT → Remote", replay: "passed", searchAndAttention: "passed", idleRAF, pageErrors: errors.length };
}
