import { test } from "node:test";
import { handoff } from "./handoff.mjs";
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

  await client.listTools();
  assert.equal((await json(owner, "/auth/tokens"))[0].last_used, null);
  await t.test("hand off a private file between accounts and transports", async (t) =>
    handoff(t, { owner, member, base, client, token, request, json, join, call }),
  );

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

  await t.test("guest reviews, annotations, live cursors and version comparison", async () => {
    const guestRoute = "/shared/" + id + "/3/threads";
    const share = route + "/versions/3/share";
    const view = await json(owner, share, "POST");
    function asGuest(link, path = "", data) {
      return request("", guestRoute + path, data ? "POST" : "GET", data, {
        "X-Artifact-Link": new URL(link).hash.slice(5),
      });
    }
    const sample = { body: "Try a two-week view", name: "Jo" };
    assert.equal((await asGuest(view.url)).status, 404);
    assert.equal((await asGuest(view.url, "", sample)).status, 404);
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1440, height: 930 } });
      const reviewer = await browser.newPage({ viewport: { width: 1440, height: 930 } });
      const guest = await browser.newPage({ viewport: { width: 1440, height: 930 } });
      for (const tab of [page, reviewer, guest]) tab.setDefaultTimeout(6500);
      for (const [tab, cookie] of [
        [page, owner],
        [reviewer, member],
      ]) {
        await tab
          .context()
          .addCookies([{ url: base, name: "artifacts_session", value: cookie.split("=")[1] }]);
        await tab.goto(file.url);
        await tab.getByTitle("Live reviewers").waitFor();
      }
      const chart = (tab) => tab.frameLocator("iframe").frameLocator("iframe");
      await chart(reviewer).getByText("30 days", { exact: true }).hover();
      await page.locator(".pointer").getByText("maya", { exact: true }).waitFor();
      await page.getByTitle("Toggle comments").click();
      assert.equal(await page.locator("aside").isVisible(), false);
      await page.getByTitle("Toggle comments").click();
      await page.getByTitle("Share", { exact: true }).click();
      await page.getByLabel("New link access").selectOption("review");
      await page.getByText("Replace existing link").click();
      const link = await page.getByText("Preview as guest").getAttribute("href");
      await page.getByTitle("Close", { exact: true }).click();
      await guest.goto(link);
      await guest.getByText("No open comments").waitFor();
      assert.equal(await guest.getByTitle("Live reviewers").count(), 0);
      const box = await chart(guest).locator("#periods").boundingBox();
      await guest.getByTitle("Draw an area").click();
      await guest.mouse.move(box.x + 3, box.y + 2);
      await guest.mouse.down();
      await guest.mouse.move(box.x + box.width - 3, box.y + box.height - 2);
      await guest.mouse.up();
      await guest.getByText("Area · v3").waitFor();
      await guest.getByLabel("Your name").fill("Jo");
      await guest.getByLabel("Feedback type").selectOption("change");
      await guest.getByLabel("Priority").selectOption("important");
      await guest.getByPlaceholder("Add a comment…").fill(sample.body);
      await guest.getByTitle("Send comment").click();
      await page.getByText(sample.body, { exact: true }).waitFor();
      await reviewer.getByText(sample.body, { exact: true }).waitFor();
      const [item] = await call(client, "list_comments", { id });
      assert.equal(item.messages[0].guest, true);
      assert.equal(item.intent, "change");
      assert.equal(item.priority, "important");
      assert.ok(item.anchor.width > 0 && item.anchor.height > 0 && item.anchor.viewport.width > 0);
      assert.equal((await asGuest(link, "/" + thread.id, sample)).status, 404);
      assert.equal((await asGuest(link, "/" + item.id, { ...sample, resolved: true })).status, 403);
      assert.equal((await asGuest(link, "", { ...sample, version: 1 })).status, 404);
      assert.equal(
        (await asGuest(link, "", { ...sample, anchor: { x: 0.9, y: 0, width: 0.5, height: 0.1 } })).status,
        400,
      );
      await call(client, "point_at_artifact", {
        id,
        version: 3,
        point: item.anchor,
        activity: "Checking date range",
      });
      await page
        .locator(".pointer")
        .getByText(/Design assistant.*Checking date range/)
        .waitFor();
      assert.equal(await guest.locator(".pointer").count(), 0);
      await call(client, "reply_to_comment", { id, thread_id: item.id, body: "Working on that." });
      await guest.getByText("Working on that.").waitFor();
      await guest.getByRole("button", { name: "Reply", exact: true }).click();
      await guest.getByPlaceholder("Write a reply…").fill("Thanks!");
      await guest.getByTitle("Send reply").click();
      await page.getByText("Thanks!").waitFor();
      const [visible] = await (await asGuest(link)).json();
      assert.equal(visible.messages.length, 3);
      assert.ok(!("author" in visible.messages[1]));

      await page.getByTitle("Group pins").click();
      const target = await chart(page).locator("#stats").boundingBox();
      for (const f of [0.15, 0.45]) {
        await page.mouse.click(target.x + target.width * f, target.y + 25);
      }
      await page.getByText("Done", { exact: true }).click();
      await page.getByText("2 pins · v3").waitFor();
      await page.getByPlaceholder("Add a comment…").fill("Workspace only");
      await page.getByTitle("Send comment").click();
      await page.getByText("Workspace only", { exact: true }).waitFor();
      const internal = (await call(client, "list_comments", { id })).find((t) => !t.guest_thread);
      assert.equal(internal.anchor.points.length, 2);
      assert.equal((await (await asGuest(link)).json()).length, 1);
      await page.getByTitle("Quote selected text").click();
      const heading = await chart(page).locator("h1").boundingBox();
      await page.mouse.move(heading.x + 2, heading.y + 16);
      await page.mouse.down();
      await page.mouse.move(heading.x + heading.width - 1, heading.y + 16, { steps: 8 });
      await page.mouse.up();
      await page.getByText("Quote · v3").waitFor();
      await page.getByPlaceholder("Add a comment…").fill("Keep this draft");
      await call(client, "publish_artifact", { ...inputs, base_version: 3 });
      await reviewer.locator(".version").filter({ hasText: "v4" }).waitFor();
      await page.getByText("Go to latest (v4)").waitFor();
      assert.equal(await page.getByPlaceholder("Add a comment…").inputValue(), "Keep this draft");
      await page.getByTitle("Send comment").click();
      await page.getByText("Keep this draft", { exact: true }).waitFor();
      const quote = (await call(client, "list_comments", { id })).find((t) => t.anchor?.quote);
      assert.equal(quote.version, 3);
      assert.match(quote.anchor.quote, /rowth/);
      await call(client, "resolve_comment", { id, thread_id: item.id, resolved: true });
      await guest.getByText("No open comments").waitFor();
      assert.equal((await (await asGuest(link)).json())[0].resolved_version, null);
      const resolved = (await call(client, "list_comments", { id, open_only: false })).find(
        (t) => t.id === item.id,
      );
      assert.equal(resolved.resolved_version, 4);
      await page.getByTitle("Compare versions").click();
      const dialog = page.getByRole("dialog");
      await dialog
        .locator(".compare-pane")
        .last()
        .frameLocator("iframe")
        .frameLocator("iframe")
        .getByText("Year to date")
        .waitFor();
      assert.equal(await dialog.getByLabel("Before version").inputValue(), "3");
      await dialog.getByText("Overlay").click();
      await dialog.getByRole("slider").press("ArrowRight");
      assert.equal(await dialog.getByRole("slider").inputValue(), "51");
      await dialog.getByLabel("Before version", { exact: true }).selectOption("1");
      await page.getByTitle("Close comparison").click();
      const replacement = await json(owner, share, "POST", { allow_comments: true });
      await guest.getByText("This link is unavailable or has expired.").waitFor();
      assert.equal((await asGuest(link, "", sample)).status, 404);
      assert.deepEqual(await (await asGuest(replacement.url)).json(), []);
      assert.equal((await asGuest(replacement.url, "/" + item.id, sample)).status, 404);
      await json(owner, share, "DELETE");
      assert.equal((await asGuest(replacement.url)).status, 404);
      await json(owner, route, "PATCH", { visibility: "private" });
      await reviewer.getByText("Artifact or revision unavailable.").waitFor();
      assert.equal((await request(member, route + "/presence", "POST", { version: 4 })).status, 404);
    } finally {
      await browser.close();
    }
  });

  const [credential] = await json(owner, "/auth/tokens");
  assert.ok(credential.last_used);
  await json(owner, "/auth/tokens/" + credential.id, "DELETE");
  const revoked = await request("", route, "GET", undefined, { Authorization: "Bearer " + token });
  assert.equal(revoked.status, 401);
});
