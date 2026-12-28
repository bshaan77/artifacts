import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { buffer } from "node:stream/consumers";

test("custom object stores receive the original bytes with no streaming trailers", async t => {
  const directory = await mkdtemp(join(tmpdir(), "artifacts-store-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const data = randomBytes(128 * 1024 + 1);
  const path = join(directory, "sample.bin");
  await writeFile(path, data);

  // Emulate an object store that persists each HTTP request body verbatim.
  let stored;
  const server = createServer(async (req, res) => {
    if (req.method === "PUT") stored = await buffer(req);
    res.end(req.method === "GET" ? stored : undefined);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  Object.assign(process.env, {
    S3_BUCKET: "test-bucket",
    S3_ENDPOINT: "http://127.0.0.1:" + server.address().port,
    AWS_REGION: "us-east-1",
    AWS_ACCESS_KEY_ID: "test",
    AWS_SECRET_ACCESS_KEY: "test",
    AWS_SESSION_TOKEN: "",
  });

  const { store, read } = await import("../build/server/storage.js");
  const key = randomUUID();
  await store(key, { path, size: data.length });
  const result = await buffer(await read(key));
  assert.equal(result.length, data.length);
  assert.ok(result.equals(data));
});
