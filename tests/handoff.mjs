import assert from "node:assert/strict";
import { chromium } from "playwright";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

export async function handoff(t, { owner, member, base, client, token, request, json, join, call }) {
  const invite = await json(owner, "/auth/invites", "POST");
  const viewer = await join("sam", invite.url.split("=")[1]);
  const key = await json(member, "/auth/tokens", "POST", { label: "Build assistant" });
  const editor = new Client({ name: "editor-test", version: "1.0.0" });
  await editor.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["build/server/stdio.js"],
      env: { ARTIFACTS_TOKEN: key.token, ARTIFACTS_URL: base },
    }),
  );
  t.after(() => editor.close());
  const { id, url } = await call(client, "publish_artifact", { filename: "brief.txt", content: "30 days" });
  const route = "/artifacts/" + id;
  const context = (who) => call(who, "get_artifact_context", { id });
  const find = (who, query) => call(who, "search_artifact_memory", { query });
  const first = {
    purpose: "Choose a reporting period",
    constraints: "Offline",
    decisions: [{ decision: "Default to 30 days", reason: "Compare monthly renewals" }],
    sources: "Initial brief",
    base_version: 1,
    base_revision: 0,
  };
  assert.equal((await context(client)).memory.revision, 0);
  const initial = await call(client, "update_artifact_memory", { id, ...first });
  assert.equal(initial.name, "alex");
  assert.equal(initial.agent, "Design assistant");
  assert.equal(initial.revision, 1);
  const share = await json(owner, route + "/versions/1/share", "POST", { allow_comments: true });
  const guest = { "X-Artifact-Link": new URL(share.url).hash.slice(5) };
  const guestPath = "/shared/" + id + "/1";
  assert.equal((await request("", guestPath + "/memory", "GET", undefined, guest)).status, 404);
  assert.equal((await request("", route + "/context", "GET", undefined, guest)).status, 401);
  assert.ok(!("memory" in (await (await request("", guestPath, "GET", undefined, guest)).json())));
  const feedback = await request(
    "",
    guestPath + "/threads",
    "POST",
    { name: "Guest", body: "Add 14 days" },
    guest,
  );
  assert.equal(feedback.status, 201);
  const editors = route + "/editors";
  const email = "MAYA@example.org";
  assert.equal(
    (await request("", editors, "POST", { email }, { Authorization: "Bearer " + token })).status,
    403,
  );
  assert.equal((await request(member, route + "/context")).status, 404);
  assert.deepEqual((await find(editor, "renewals")).items, []);
  const grant = await json(owner, editors, "POST", { email });
  assert.equal(grant.email, email.toLowerCase());
  assert.equal((await request(member, editors)).status, 403);
  assert.equal((await request(member, editors, "POST", { email: "sam@example.org" })).status, 403);
  assert.equal((await request(member, route, "PATCH", { visibility: "workspace" })).status, 403);
  assert.equal((await request(member, route + "/versions/1/share", "POST")).status, 403);
  assert.equal(
    (await request(member, route + "/versions/1/restore", "POST", { baseVersion: 1 })).status,
    403,
  );
  assert.equal((await request(viewer, route + "/memory")).status, 404);
  assert.equal((await json(viewer, "/artifacts/memory/search?q=renewals")).items.length, 0);
  const [hit] = (await find(editor, "MONTHLY renewals")).items;
  assert.equal(hit.id, id);
  assert.equal(hit.field, "reason");
  const packet = await context(editor);
  assert.equal(packet.can_edit, true);
  assert.equal(packet.url, url);
  assert.equal(packet.memory.decisions[0].reason, first.decisions[0].reason);
  assert.equal(packet.feedback[0].guest_thread, true);
  assert.equal(packet.feedback[0].text, "Add 14 days");
  assert.equal((await call(editor, "read_artifact", { id, version: packet.version })).content, "30 days");
  const upload = {
    artifact_id: id,
    filename: "brief.txt",
    content: "30 days or 14 days",
    base_version: packet.version,
  };
  const v2 = await call(editor, "publish_artifact", upload);
  assert.equal(v2.url, url);
  const item = await call(client, "get_artifact", { id });
  assert.equal(item.name, "alex");
  assert.equal(item.versions[0].publisher, "maya");
  assert.equal(item.versions[0].published_by, grant.id);
  assert.equal(item.versions[0].agent, "Build assistant");
  assert.equal(item.versions[1].publisher, "alex");
  await call(editor, "resolve_comment", { id, thread_id: packet.feedback[0].id, resolved: true });
  const next = { ...first, base_revision: 1, sources: "Reviewed v2" };
  assert.equal((await request(member, route + "/memory", "PUT", next)).status, 409);
  next.base_version = 2;
  const second = await call(editor, "update_artifact_memory", { id, ...next });
  assert.equal(second.name, "maya");
  assert.equal(second.agent, "Build assistant");
  assert.equal(second.version, 2);
  assert.equal((await find(client, "Initial brief")).items.length, 0);
  const third = { ...next, base_revision: 2 };
  const race = await Promise.all(
    [owner, member].map((session) =>
      request(session, route + "/memory", "PUT", {
        ...third,
        purpose: session === owner ? "Owner edit" : "Member edit",
      }),
    ),
  );
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
  const history = await json(member, route + "/memory");
  assert.deepEqual(
    history.items.map(({ revision }) => revision),
    [3, 2, 1],
  );
  assert.equal(history.items[2].sources, "Initial brief");
  assert.equal(
    (await request(member, route + "/memory", "PUT", { ...third, base_revision: 3, agent: "forged" })).status,
    400,
  );
  assert.equal(
    (
      await request(owner, route + "/memory", "PUT", {
        ...third,
        base_revision: 3,
        purpose: "x".repeat(2001),
      })
    ).status,
    400,
  );
  await json(owner, route + "/versions/1/restore", "POST", { baseVersion: 2 });
  const restored = await context(editor);
  assert.equal(restored.version, 3);
  assert.equal(restored.memory.version, 2);
  assert.equal(restored.memory.revision, 3);
  assert.equal(restored.open, 0);
  assert.deepEqual(restored.memory.decisions, first.decisions);
  const raceUploads = await Promise.all(
    [client, editor].map((agent) =>
      agent.callTool({ name: "publish_artifact", arguments: { ...upload, base_version: 3 } }),
    ),
  );
  assert.equal(raceUploads.filter((r) => !r.isError).length, 1);
  const stream = await request(member, route + "/events", "GET", undefined);
  const reader = stream.body.getReader();
  assert.equal((await reader.read()).done, false);
  await json(owner, editors + "/" + grant.id, "DELETE");
  assert.equal((await reader.read()).done, true);
  assert.equal((await request(member, route + "/events")).status, 404);
  assert.equal((await request(member, route + "/versions/2/file")).status, 404);
  assert.equal(
    (await request(member, route + "/memory", "PUT", { ...third, base_version: 4, base_revision: 3 })).status,
    404,
  );
  assert.equal((await editor.callTool({ name: "get_artifact_context", arguments: { id } })).isError, true);
  assert.deepEqual((await find(editor, "renewals")).items, []);
  await json(owner, route, "PATCH", { visibility: "workspace" });
  assert.equal((await context(editor)).can_edit, false);
  assert.equal(
    (await request(member, route + "/memory", "PUT", { ...third, base_version: 4, base_revision: 3 })).status,
    403,
  );
  assert.equal(
    (await editor.callTool({ name: "publish_artifact", arguments: { ...upload, base_version: 4 } })).isError,
    true,
  );
  assert.equal(
    (await json(viewer, route + "/context")).memory.decisions[0].reason,
    "Compare monthly renewals",
  );
  assert.ok((await json(member, "/auth/tokens")).find((k) => k.id === key.id).last_used);
  await json(owner, route, "PATCH", { visibility: "private" });
  await json(owner, editors, "POST", { email: "sam@example.org" });
  const sam = (await json(viewer, "/auth/me")).id;
  await json(owner, "/auth/members/" + sam.toUpperCase(), "PATCH", { active: false });
  assert.deepEqual(await json(owner, editors), []);
  assert.equal((await request(viewer, route)).status, 401);
  await json(member, "/auth/tokens/" + key.id, "DELETE");
  await t.test("review memory and connect a client in the browser", async () =>
    reviewHandoff({ base, url, owner, member, route, json, share }),
  );
}

async function reviewHandoff({ base, url, owner, member, route, json, share }) {
  const browser = await chromium.launch();
  try {
    const open = async (cookie, href, width) => {
      const page = await browser.newPage({ viewport: { width, height: 860 } });
      page.setDefaultTimeout(9000);
      if (cookie)
        await page
          .context()
          .addCookies([{ url: base, name: "artifacts_session", value: cookie.split("=")[1] }]);
      await page.goto(href);
      return page;
    };
    const guest = await open(null, share.url, 1200);
    await guest.getByText("No open comments", { exact: true }).waitFor();
    assert.equal(await guest.getByTitle("Memory", { exact: true }).count(), 0);
    const account = await open(owner, url, 1280);
    const shareButton = account.getByTitle("Share", { exact: true });
    await shareButton.click();
    await account.getByLabel("Editor email").fill("maya@example.org");
    await account.getByRole("button", { name: "Add editor" }).click();
    await account.getByText("maya@example.org", { exact: true }).waitFor();
    const page = await open(member, url, 390);
    const click = async (name) => page.getByRole("button", { name, exact: true }).click();
    const close = () => page.getByTitle("Close", { exact: true }).click();
    await page.getByTitle("Memory", { exact: true }).click();
    const modal = page.getByRole("dialog");
    await modal.getByText("Compare monthly renewals", { exact: true }).waitFor();
    await click("Edit memory");
    await modal.getByLabel("Purpose").fill("Reconciled report");
    const current = await json(owner, route + "/context");
    const { purpose, constraints, sources, decisions, revision } = current.memory;
    await json(owner, route + "/memory", "PUT", {
      base_version: current.version,
      base_revision: revision,
      purpose,
      constraints,
      decisions,
      sources: "Revised brief",
    });
    await modal.getByText("Revised brief", { exact: true }).waitFor();
    assert.equal(await modal.getByLabel("Purpose").inputValue(), "Reconciled report");
    assert.ok(await modal.getByRole("button", { name: "Save memory" }).isDisabled());
    await click("Use latest as base");
    await modal.getByLabel("Sources").fill("Revised brief");
    await click("Save memory");
    await modal.getByText("Reconciled report", { exact: true }).waitFor();
    await click("Memory history");
    await modal
      .getByText(/Revision 1 · file v1/)
      .first()
      .waitFor();
    await close();
    await page.getByTitle("Upload new version").click();
    await page
      .locator('input[type="file"]')
      .setInputFiles({ name: "v5.txt", mimeType: "text/plain", buffer: Buffer.from("new version") });
    await json(owner, route + "/versions/1/restore", "POST", { baseVersion: current.version });
    await modal.getByText(/Your upload is based on/).waitFor();
    assert.ok(await modal.getByRole("button", { name: /Publish version/ }).isDisabled());
    await close();
    const visibility = account.getByLabel("Workspace access");
    account.once("dialog", (dialog) => dialog.dismiss());
    await visibility.selectOption("workspace");
    assert.equal(await visibility.inputValue(), "private");
    account.once("dialog", (dialog) => dialog.accept());
    await visibility.selectOption("workspace");
    await account.getByText(/After removal, active members/).waitFor();
    await page.getByTitle("Upload new version").click();
    await modal.getByLabel("Version notes").fill("Preserve these notes");
    await account.getByRole("button", { name: "Remove editor" }).click();
    await modal.getByText(/no longer have edit access/).waitFor();
    assert.equal(await modal.getByLabel("Version notes").inputValue(), "Preserve these notes");
    await close();
    await visibility.selectOption("private");
    await page.getByText("Artifact or revision unavailable.").waitFor();

    await page.goto(base);
    await click("Connect agent");
    await modal.getByRole("combobox", { name: "Client" }).selectOption({ label: "Codex" });
    await click("Create token");
    await modal.getByText(/Never used/).waitFor();
    const token = await modal.locator(".notice input").inputValue();
    assert.ok(token.startsWith("art_"));
    const setup = await modal.locator("pre").textContent();
    assert.ok(setup.includes(base + "/mcp") && setup.includes("ARTIFACTS_TOKEN") && !setup.includes(token));
    const response = await fetch(base + "/api/artifacts", { headers: { Authorization: "Bearer " + token } });
    assert.equal(response.status, 200);
    await response.json();
    await close();
    await click("Connect agent");
    await click("Check activity");
    await modal.getByText(/Last used/).waitFor();
    assert.equal(await modal.locator(".notice input").count(), 0);
    await click("Revoke");
    await modal.getByText("No active tokens.", { exact: false }).waitFor();
    assert.equal(
      (await fetch(base + "/api/artifacts", { headers: { Authorization: "Bearer " + token } })).status,
      401,
    );
    await close();
    await click("Try an example");
    await page.getByTitle("Memory", { exact: true }).click();
    await modal.getByText("Show 30 days by default.").waitFor();
    assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true);
  } finally {
    await browser.close();
  }
}
