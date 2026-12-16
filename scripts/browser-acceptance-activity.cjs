// With test-results/serve-fixture.mts running, use playwright-cli run-code.
async (page) => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const click = name => page.getByRole("button", { name, exact: true }).click();
  const expectText = async (selector, pattern) => {
    const value = await page.locator(selector).innerText();
    if (!pattern.test(value)) throw new Error(`Missing ${pattern}: ${value}`);
  };
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.reload();
  await page.locator(".node-agent").first().waitFor();
  await expectText(".inspector", /16,269/);
  await expectText(".usage-chip", /16.3K tok/);
  const finished = page.getByRole("checkbox", { name: "Finished agents" });
  await finished.check();
  await page.getByRole("button", { name: /^agent critic-loop, failed/ }).waitFor();
  await page.screenshot({ path: "test-results/flow-map.png" });
  await finished.uncheck();
  if (await page.getByRole("button", { name: /^agent critic-loop,/ }).count()) throw new Error("Finished worker still present");
  await click("Usage");
  await expectText(".ledger", /\$0.0673 · partial/);
  await expectText(".ledger", /Tool results/);
  await page.getByRole("combobox", { name: "Instance" }).selectOption("other.plugin::alpha");
  await expectText(".ledger", /No usage reported/);
  await click("Reset");
  await click("REVIEW");
  await page.getByRole("slider").press("Home");
  await expectText(".ledger", /No usage reported/);
  await click("Return to live");
  await click("Map");
  await page.locator('.traffic-link[data-channel="exocom"]').click();
  if (await page.locator(".route").count() !== 2 || await page.locator('.route[data-channel="intercom"]').count()) throw new Error("Legend did not scope traffic");
  await click("Reset");
  await page.getByRole("searchbox", { name: "Search traffic" }).fill("wire-1");
  if (await page.locator(".route").count() !== 2) throw new Error("Wire and reply search did not return both observations");
  await page.locator(".route summary").first().click();
  await expectText(".ledger", /Reply to/);
  await page.locator(".route-path button").first().click();
  await expectText(".inspector", /Remote/);
  await page.screenshot({ path: "test-results/flow-routes.png" });
  await click("Trace");
  await click("Background");
  await expectText(".job-receipts", /timer-2/);
  if (await page.locator("button.trace-row").count() !== 3) throw new Error("Wrong background calls");
  await page.locator("button.trace-row").first().click();
  await expectText(".inspector", /wake-monitor/);
  await page.setViewportSize({ width: 360, height: 760 });
  for (const name of ["Trace", "Traffic", "Usage", "Map"]) {
    await click(name);
    if (await page.evaluate(() => [document.documentElement, ...document.querySelectorAll(".workspace,.ledger")].some(el => el.scrollWidth > el.clientWidth + 1))) throw new Error(`Mobile overflow: ${name}`);
    await page.screenshot({ path: `test-results/flow-${name}-narrow.png` });
  }
  if (errors.length) throw new Error(errors.join("\n"));
  return { usageScope: true, replay: true, wireAndReply: true, backgroundCalls: 3, narrowOverflow: false };
}
