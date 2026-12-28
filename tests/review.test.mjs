import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const port = process.env.TEST_PORT || "48358";
const base = "http://localhost:" + port;
const project = "artifacts-test-" + randomUUID().slice(0, 8);

function compose(...args) {
  return execFileSync("docker", ["compose", "-p", project, ...args], {
    encoding: "utf8",
    env: { ...process.env, PORT: port, PUBLIC_URL: base },
  });
}

function request(cookie, route, method = "GET", data, headers = {}) {
  return fetch(base + "/api" + route, {
    method,
    headers: { Cookie: cookie, "X-Artifacts": "web", "Content-Type": "application/json", ...headers },
    body: JSON.stringify(data),
  });
}

async function json(cookie, route, method, data) {
  const response = await request(cookie, route, method, data);
  assert.ok(response.ok, route + " returned HTTP " + response.status);
  return response.json();
}

async function join(name, code) {
  const response = await request("", "/auth/register", "POST", {
    name,
    code,
    email: name + "@example.org",
    password: randomUUID(),
  });
  assert.equal(response.status, 200);
  return response.headers.get("set-cookie").split(";")[0];
}

async function call(client, name, args) {
  const result = await client.callTool({ name, arguments: args });
  assert.ok(!result.isError, result.isError ? result.content[0].text : "");
  return JSON.parse(result.content[0].text);
}

test("publish, review and revise in an isolated workspace", { timeout: 240000 }, async (t) => {
  t.after(() => compose("down", "--volumes"));
  compose("up", "-d", "--build", "--wait", "--wait-timeout", "90");
  const code = compose("logs", "--no-color", "app").match(/setup code: (\w+)/)[1];
  const owner = await join("alex", code);
  const invite = await json(owner, "/auth/invites", "POST");
  const member = await join("maya", invite.url.split("=")[1]);
  const { token } = await json(owner, "/auth/tokens", "POST", { label: "Design assistant" });
  const client = new Client({ name: "review-test", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(base + "/mcp"), {
      requestInit: { headers: { Authorization: "Bearer " + token } },
    }),
  );
  t.after(() => client.close());

  const original = readFileSync("public/example.html", "utf8");
  const file = await call(client, "publish_artifact", {
    title: "Growth",
    filename: "report.html",
    content: original,
  });
  const id = file.id;
  const route = "/artifacts/" + id;
  assert.equal(file.url, base + "/a/" + id);
  assert.equal((await request(member, route)).status, 404);
  assert.equal((await request("", route)).status, 401);
  await call(client, "update_artifact", { id, visibility: "workspace" });
  assert.equal((await request(member, route, "PATCH", { visibility: "private" })).status, 403);
  const snapshot = await json(owner, route + "/versions/1/share", "POST");
  const key = new URL(snapshot.url).hash.slice(5);
  const publicFile = () =>
    request("", "/shared/" + id + "/1/file", "GET", undefined, { "X-Artifact-Link": key });
  assert.equal(await (await publicFile()).text(), original);

  await t.test(
    "browser pins follow a chart control across viewport sizes and PDFs support page comments",
    async () => {
      const browser = await chromium.launch();
      try {
        const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
        page.setDefaultTimeout(10000);
        await page
          .context()
          .addCookies([{ url: base, name: "artifacts_session", value: member.split("=")[1] }]);
        await page.goto(file.url);
        const frame = page.frameLocator("iframe").frameLocator("iframe");
        const control = frame.getByText("7 days", { exact: true });
        await control.click();
        await frame.getByText("29,614").waitFor();
        const box = await control.boundingBox();
        await page.getByTitle("Place a pin").click();
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        await page.getByPlaceholder("Add a comment…").fill("Add year to date");
        await page.getByTitle("Send comment").click();
        await page.getByText("Add year to date", { exact: true }).waitFor();
        await page.setViewportSize({ width: 390, height: 844 });
        const pin = page.getByTitle("Add year to date");
        const target = await control.boundingBox();
        await page.waitForFunction(
          ({ x, y }) => {
            const bounds = document.querySelector(".pin")?.getBoundingClientRect();
            return bounds && Math.abs(bounds.x + 3 - x) < 4 && Math.abs(bounds.bottom - y) < 4;
          },
          { x: target.x + target.width / 2, y: target.y + target.height / 2 },
        );
        await pin.click();
        await page.getByText("Comments", { exact: true }).waitFor();

        await page.goto(base);
        const pdf = await page.pdf();
        await page.getByRole("button", { name: "Upload" }).click();
        await page
          .locator('input[type="file"]')
          .setInputFiles({ name: "report.pdf", mimeType: "application/pdf", buffer: pdf });
        await page.locator("dialog button.primary").click();
        await page.locator(".pdf canvas[width]").waitFor();
        await page.getByRole("button", { name: "Page 1", exact: true }).click();
        await page.getByText("Page 1 · v1").waitFor();
      } finally {
        await browser.close();
      }
    },
  );

  const [thread] = await call(client, "list_comments", { id });
  assert.equal(thread.version, 1);
  assert.equal(thread.anchor.tag, "button");
  const inputs = {
    artifact_id: id,
    base_version: 1,
    filename: "growth.html",
    content: "<h1>Year to date</h1>",
  };
  const revisions = await Promise.all(
    [1, 2].map(() => client.callTool({ name: "publish_artifact", arguments: inputs })),
  );
  assert.equal(revisions.filter((r) => !r.isError).length, 1);
  assert.match(revisions.find((r) => r.isError).content[0].text, /Another version/);
  await call(client, "reply_to_comment", { id, thread_id: thread.id, body: "Added in v2", resolved: true });
  assert.deepEqual(await call(client, "list_comments", { id }), []);
  const closed = await call(client, "list_comments", { id, open_only: false });
  assert.equal(closed[0].messages[1].agent, "Design assistant");
  assert.equal((await call(client, "read_artifact", { id, version: 2 })).content, inputs.content);
  assert.equal(await (await publicFile()).text(), original);
  await json(owner, route + "/versions/1/share", "DELETE");
  assert.equal((await publicFile()).status, 404);
  const restored = await json(owner, route + "/versions/1/restore", "POST", { baseVersion: 2 });
  assert.equal(restored.version, 3);
  assert.equal((await call(client, "read_artifact", { id, version: 3 })).content, original);

  await t.test("stdio file uploads preserve binary contents", async () => {
    const local = new Client({ name: "local-test", version: "1.0.0" });
    await local.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: ["build/server/stdio.js"],
        env: {
          ARTIFACTS_TOKEN: token,
          ARTIFACTS_URL: base,
          ARTIFACTS_DIR: "node_modules/@fontsource-variable/inter/files",
        },
      }),
    );
    try {
      const path = "inter-latin-wght-normal.woff2";
      const uploaded = await call(local, "publish_file", { path, title: "Typeface" });
      const found = await call(local, "search_artifacts", { query: "Typeface" });
      assert.equal(found.items[0].id, uploaded.id);
      const bytes = await call(local, "read_artifact", { id: uploaded.id, version: 1, encoding: "base64" });
      assert.equal(
        bytes.content,
        readFileSync("node_modules/@fontsource-variable/inter/files/" + path, "base64"),
      );
    } finally {
      await local.close();
    }
  });

  const [credential] = await json(owner, "/auth/tokens");
  await json(owner, "/auth/tokens/" + credential.id, "DELETE");
  const revoked = await request("", route, "GET", undefined, { Authorization: "Bearer " + token });
  assert.equal(revoked.status, 401);
});
