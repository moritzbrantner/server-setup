import "@/test-utils/dom-environment";

import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { cleanup, configure, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import type {
  DomainRecordsDocument,
  EditableConfigDocument,
  GithubSecretsDocument,
} from "@/lib/control";
import type { DashboardSnapshot, SiteCheck } from "@/lib/status";
import { Dashboard } from "./dashboard";

const TOKEN_KEY = "status-webapp-admin-token";
const TOKEN = "secret-token";
const CONFIG_RAW = '{"sites":["web","api"]}';
const POLL_MS = 30_000;
// Long enough for the request loop of issue #69 to issue dozens of requests with the 2 ms
// latency below, short enough to keep the suite fast.
const IDLE_MS = 500;

// Waits end as soon as the awaited state shows; the limit only has to outlast a busy CI runner.
configure({ asyncUtilTimeout: 5000 });

const ADMIN_READS = ["/api/config", "/api/github-secrets", "/api/domain-records"] as const;

type SiteBranches = { web: string; api: string };

function site(name: string, branch: string): SiteCheck {
  return {
    name,
    domain: `${name}.example.com`,
    url: `https://${name}.example.com`,
    checkUrl: `http://127.0.0.1/${name}/healthz`,
    timeoutSeconds: 5,
    runtimeMode: "service",
    serviceName: `${name}.service`,
    deploy: {},
    lastFailureReason: null,
    lastHealthMessage: null,
    lastDeployTimestamp: null,
    tlsDomains: [`${name}.example.com`],
    repoUrl: `https://github.com/example/${name}.git`,
    webhookRepo: `example/${name}`,
    branch,
    checkoutPath: `/srv/apps/${name}`,
    dnsProvider: "porkbun",
    dnsZone: "example.com",
    ok: true,
    statusCode: 200,
    latencyMs: 12,
    error: null,
    serviceStatus: "active",
  };
}

function snapshot(hostname: string, branches: SiteBranches): DashboardSnapshot {
  return {
    generatedAt: "2026-11-03T12:00:00Z",
    summary: {
      totalSites: 2,
      healthySites: 2,
      degradedSites: 0,
      managedServices: 2,
      activeServices: 2,
    },
    alerts: [],
    setup: { overallStatus: "ok", categories: [] },
    system: {
      hostname,
      load: { oneMinute: 0.1, fiveMinutes: 0.2, fifteenMinutes: 0.3 },
      disk: { totalGb: 100, usedGb: 30, usedPercent: 30 },
      memory: { totalMb: 2048, usedMb: 1024, usedPercent: 50 },
      services: { nginx: "active", docker: "active" },
    },
    applications: [site("web", branches.web), site("api", branches.api)],
  };
}

const INITIAL_SNAPSHOT = snapshot("host-initial", { web: "main", api: "main" });

const CONFIG_DOCUMENT: EditableConfigDocument = {
  path: "/etc/server-setup/sites.json",
  kind: "registry",
  raw: CONFIG_RAW,
};

const SECRETS_DOCUMENT: GithubSecretsDocument = {
  siteName: "api",
  repo: "example/api",
  checkoutPath: "/srv/apps/api",
  envFilePath: "/srv/apps/api/.env",
  workflowFiles: [],
  secrets: [
    { name: "DEPLOY_KEY", configured: true, presentInEnvFile: true, requiredByWorkflows: [] },
  ],
  fetchedAt: "2026-11-03T12:00:00Z",
};

const DOMAIN_RECORDS_DOCUMENT: DomainRecordsDocument = {
  siteName: "api",
  domain: "api.example.com",
  provider: "porkbun",
  zone: "example.com",
  records: [{ id: "1", type: "A", name: "api", content: "203.0.113.10", ttl: 600, prio: null }],
  fetchedAt: "2026-11-03T12:00:00Z",
};

// Stands in for the webapp's API routes. `overview` is what the next poll or Refresh returns.
function mockApi(t: TestContext) {
  const requests: string[] = [];
  const api = {
    overview: INITIAL_SNAPSHOT,
    count: (pathname: string) => requests.filter((entry) => entry === pathname).length,
    adminReads: () => Object.fromEntries(ADMIN_READS.map((pathname) => [pathname, api.count(pathname)])),
  };
  const documents: Record<string, () => unknown> = {
    "/api/overview": () => api.overview,
    "/api/config": () => CONFIG_DOCUMENT,
    "/api/github-secrets": () => SECRETS_DOCUMENT,
    "/api/domain-records": () => DOMAIN_RECORDS_DOCUMENT,
  };

  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const { pathname } = new URL(String(input), "http://localhost/");
    requests.push(pathname);
    await new Promise((resolve) => setTimeout(resolve, 2));
    const document = documents[pathname];
    return document ? Response.json(document()) : new Response(null, { status: 404 });
  });

  return api;
}

function renderDashboard(t: TestContext, { storedToken }: { storedToken: boolean }) {
  t.after(() => {
    cleanup();
    window.localStorage.clear();
  });
  if (storedToken) {
    window.localStorage.setItem(TOKEN_KEY, TOKEN);
  }
  render(<Dashboard adminControlsEnabled={true} initialSnapshot={INITIAL_SNAPSHOT} />);
}

// The admin session is ready once the config, the secrets and the DNS records are on screen.
async function adminDataLoaded() {
  await screen.findByDisplayValue(CONFIG_RAW);
  await screen.findByRole("heading", { name: "DEPLOY_KEY" });
  await screen.findByText(/203\.0\.113\.10/);
}

// Not a wait for a result: the tests below assert that nothing more happens in this time.
async function idle() {
  await new Promise((resolve) => setTimeout(resolve, IDLE_MS));
}

function branchField(siteName: string): HTMLInputElement {
  const card = screen.getByRole("heading", { level: 3, name: siteName }).closest("article");
  assert.ok(card, `no card for ${siteName}`);
  return within(card).getByLabelText("Tracked branch");
}

const ONE_OF_EACH = { "/api/config": 1, "/api/github-secrets": 1, "/api/domain-records": 1 };

test("a stored admin token loads config, secrets and DNS records once", async (t) => {
  const api = mockApi(t);
  renderDashboard(t, { storedToken: true });

  await adminDataLoaded();
  await idle();

  assert.deepEqual(api.adminReads(), ONE_OF_EACH);
});

test("unlocking through the form loads config, secrets and DNS records once", async (t) => {
  const api = mockApi(t);
  const user = userEvent.setup();
  renderDashboard(t, { storedToken: false });

  await user.type(screen.getByLabelText("Admin token"), TOKEN);
  await user.click(screen.getByRole("button", { name: "Unlock" }));
  await adminDataLoaded();
  await idle();

  assert.equal(window.localStorage.getItem(TOKEN_KEY), TOKEN);
  assert.deepEqual(api.adminReads(), ONE_OF_EACH);
});

test("edits in the config editor and the token field stay after unlocking", async (t) => {
  mockApi(t);
  const user = userEvent.setup();
  renderDashboard(t, { storedToken: true });
  await adminDataLoaded();

  const configEditor = screen.getByDisplayValue<HTMLTextAreaElement>(CONFIG_RAW);
  const tokenField = screen.getByLabelText<HTMLInputElement>("Admin token");
  await user.type(configEditor, " edited");
  await user.type(tokenField, "-next");
  await idle();

  assert.equal(configEditor.value, `${CONFIG_RAW} edited`);
  assert.equal(tokenField.value, `${TOKEN}-next`);
});

test("a poll or Refresh keeps an edited site's draft and updates untouched sites", async (t) => {
  const api = mockApi(t);
  t.mock.timers.enable({ apis: ["setInterval"] });
  const user = userEvent.setup();
  renderDashboard(t, { storedToken: true });
  await adminDataLoaded();

  await user.clear(branchField("web"));
  await user.type(branchField("web"), "feature");

  api.overview = snapshot("host-polled", { web: "release", api: "develop" });
  t.mock.timers.tick(POLL_MS);
  await screen.findByText("host-polled");

  assert.equal(branchField("web").value, "feature");
  assert.equal(branchField("api").value, "develop");

  api.overview = snapshot("host-refreshed", { web: "release", api: "hotfix" });
  await user.click(screen.getByRole("button", { name: "Refresh now" }));
  await screen.findByText("host-refreshed");

  assert.equal(branchField("web").value, "feature");
  assert.equal(branchField("api").value, "hotfix");
  assert.equal(api.count("/api/overview"), 2);
});

test("the overview poll fires every 30 seconds while the dashboard re-renders", async (t) => {
  const api = mockApi(t);
  t.mock.timers.enable({ apis: ["setInterval"] });
  const user = userEvent.setup();
  renderDashboard(t, { storedToken: true });
  await adminDataLoaded();

  // A render in the middle of the interval must not start the 30 seconds again.
  t.mock.timers.tick(POLL_MS / 2);
  await user.type(screen.getByDisplayValue(CONFIG_RAW), " edited");
  api.overview = snapshot("host-first-poll", { web: "main", api: "main" });
  t.mock.timers.tick(POLL_MS / 2);
  await screen.findByText("host-first-poll");
  assert.equal(api.count("/api/overview"), 1);

  api.overview = snapshot("host-second-poll", { web: "main", api: "main" });
  t.mock.timers.tick(POLL_MS);
  await screen.findByText("host-second-poll");
  assert.equal(api.count("/api/overview"), 2);
});
