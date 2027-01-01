// Photographs the provisioned Grafana dashboard with a local browser.
const { chromium } = require("playwright-core");
(async () => {
  const b = await chromium.launch({
    executablePath: process.env.CHROME || "/usr/bin/google-chrome",
    args: ["--no-sandbox"],
  });
  const p = await b.newPage({ viewport: { width: 1500, height: 1250 } });
  const base = process.env.GRAFANA_URL || "http://127.0.0.1:3100";
  await p.request.post(base + "/login", {
    data: { user: "admin", password: process.env.GRAFANA_PASSWORD },
  });
  await p.goto(base + "/d/parallax/parallax?from=now-10m&to=now&kiosk");
  await p.waitForTimeout(9000);
  await p.screenshot({ path: process.argv[2] || "evidence/grafana.png" });
  await b.close();
})();
