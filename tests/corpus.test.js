import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { copyFile, mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { APPROVED_CONTEXT_DOCUMENTS, APPROVED_REPOSITORIES, loadManifest, syncCorpus } from "../src/corpus.js";
import { chunkCorpus, legacyChunkCorpus } from "../src/guide.js";

test("manifest admits seven product/API repositories and only approved org context documents", async () => {
  const manifest = await loadManifest();
  assert.ok(manifest.sources.length >= 160 && manifest.sources.length <= 250);
  const reposPresent = new Set(manifest.sources.map((source) => source.repository));
  assert.deepEqual(reposPresent, new Set([...APPROVED_REPOSITORIES, ...APPROVED_CONTEXT_DOCUMENTS.keys()]));
  assert.equal(APPROVED_REPOSITORIES.has("dinkuskit/.github"), false, "context admission must not expand frozen repository coverage");
  assert.deepEqual(
    manifest.sources.filter((source) => source.repository === "dinkuskit/.github").map((source) => source.path).sort(),
    ["ROADMAP.md", "VISION.md"]
  );
  assert.ok(manifest.sources.every((source) => /^[a-f0-9]{40}$/.test(source.commit)));
  assert.ok(manifest.sources.every((source) => ["dinkuskit", "emdash", "transition"].includes(source.layer)));
  assert.ok(manifest.sources.every((source) => ["active", "retired"].includes(source.status)));
  assert.ok(manifest.sources.every((source) => source.repository !== "dinkuskit/blocks"));
  assert.ok(manifest.sources.every((source) => !source.path.includes("docs/website/")));
  assert.ok(manifest.sources.every((source) => source.path !== "docs/documentation-authoring.md"));
  assert.ok(manifest.sources.every((source) => source.path !== "docs/updates/README.md"));

  const v1Ids = [
    "kit-readme", "kit-getting-started", "kit-commerce-reference",
    "commerce-readme", "commerce-docs", "commerce-demo-checkout",
    "payments-readme", "payments-stripe-test-mode",
    "ship-readme", "ship-contract",
    "template-readme", "template-setup", "template-blocks-transition",
    "emdash-readme", "emdash-getting-started"
  ];
  const manifestIds = new Set(manifest.sources.map((source) => source.id));
  for (const id of v1Ids) assert.ok(manifestIds.has(id), `missing preserved v1 source id: ${id}`);
});

test("org context admission rejects other files from the same repository", async () => {
  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), "dinkus-context-reject-"));
  try {
    await mkdir(path.join(temporaryRoot, "src"));
    await mkdir(path.join(temporaryRoot, "corpus"));
    await copyFile(new URL("../src/corpus.js", import.meta.url), path.join(temporaryRoot, "src", "corpus.js"));
    const baseManifest = JSON.parse(await readFile(new URL("../corpus/manifest.json", import.meta.url), "utf8"));
    for (const documentPath of ["CONTRIBUTING.md", "LICENSE-DOCUMENTS.md", "profile/README.md", "docs/VISION.md"]) {
      const manifest = structuredClone(baseManifest);
      const source = manifest.sources.find((entry) => entry.repository === "dinkuskit/.github");
      source.path = documentPath;
      source.provenance = `https://github.com/${source.repository}/blob/${source.commit}/${source.path}`;
      await writeFile(path.join(temporaryRoot, "corpus", "manifest.json"), JSON.stringify(manifest));
      const isolated = await import(`${pathToFileURL(path.join(temporaryRoot, "src", "corpus.js")).href}?context=${encodeURIComponent(documentPath)}`);
      await assert.rejects(isolated.loadManifest(), /invalid manifest source/);
    }
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
});

test("manifest rejects mismatched layer or invalid status metadata", async () => {
  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), "dinkus-layer-reject-"));
  try {
    await mkdir(path.join(temporaryRoot, "src"));
    await mkdir(path.join(temporaryRoot, "corpus"));
    await copyFile(new URL("../src/corpus.js", import.meta.url), path.join(temporaryRoot, "src", "corpus.js"));
    const baseManifest = JSON.parse(await readFile(new URL("../corpus/manifest.json", import.meta.url), "utf8"));

    for (const [label, override] of [
      ["emdash-as-dinkus", { repository: "emdash-cms/emdash", layer: "dinkuskit" }],
      ["dinkus-as-emdash", { repository: "dinkuskit/commerce", layer: "emdash" }],
      ["bad-status", { status: "draft" }]
    ]) {
      const candidate = structuredClone(baseManifest);
      const entry = candidate.sources[0];
      if (override.repository) {
        entry.repository = override.repository;
        entry.provenance = `https://github.com/${entry.repository}/blob/${entry.commit}/${entry.path}`;
      }
      if (override.layer) entry.layer = override.layer;
      if (override.status) entry.status = override.status;
      await writeFile(path.join(temporaryRoot, "corpus", "manifest.json"), JSON.stringify(candidate));
      const isolated = await import(`${pathToFileURL(path.join(temporaryRoot, "src", "corpus.js")).href}?${label}=${Date.now()}`);
      await assert.rejects(isolated.loadManifest(), /invalid manifest source/);
    }
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
});

test("manifest rejects retired dinkuskit/blocks repository entries", async () => {
  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), "dinkus-blocks-reject-"));
  try {
    await mkdir(path.join(temporaryRoot, "src"));
    await mkdir(path.join(temporaryRoot, "corpus"));
    await copyFile(new URL("../src/corpus.js", import.meta.url), path.join(temporaryRoot, "src", "corpus.js"));
    const manifest = JSON.parse(await readFile(new URL("../corpus/manifest.json", import.meta.url), "utf8"));
    manifest.sources[manifest.sources.length - 1] = {
      id: "blocks-retirement",
      repository: "dinkuskit/blocks",
      commit: "694e4b4ff5ba76a04cc707a05188b164836d1a96",
      path: "README.md",
      sha256: "c14735a28fc193a9e3a7f2f2ce3d38ec300639c33ba433bad083491033ed9cd3",
      license: "MIT",
      provenance: "https://github.com/dinkuskit/blocks/blob/694e4b4ff5ba76a04cc707a05188b164836d1a96/README.md"
    };
    await writeFile(path.join(temporaryRoot, "corpus", "manifest.json"), JSON.stringify(manifest));
    const isolated = await import(`${pathToFileURL(path.join(temporaryRoot, "src", "corpus.js")).href}?blocks-test=${Date.now()}`);
    await assert.rejects(isolated.loadManifest(), /invalid manifest source: blocks-retirement/);
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
});

test("sync rejects redirects before accepting content", async () => {
  await assert.rejects(
    syncCorpus({ fetchImpl: async () => Response.redirect("https://example.invalid", 302) }),
    /redirects are not allowed/
  );
});

test("sync rejects content with a wrong hash", async () => {
  await assert.rejects(
    syncCorpus({ fetchImpl: async () => new Response("untrusted content") }),
    /sha256 mismatch/
  );
});

test("sync enforces the bounded download before hashing", async () => {
  const oversized = new Uint8Array(1_000_001);
  await assert.rejects(
    syncCorpus({ fetchImpl: async () => new Response(oversized) }),
    /exceeds 1000000 bytes/
  );
});

test("root decodes spaces and non-ASCII file URLs", async () => {
  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), "dinkus guide é "));
  try {
    await mkdir(path.join(temporaryRoot, "src"));
    await copyFile(new URL("../src/corpus.js", import.meta.url), path.join(temporaryRoot, "src", "corpus.js"));
    const isolated = await import(`${pathToFileURL(path.join(temporaryRoot, "src", "corpus.js")).href}?root-test=${Date.now()}`);
    assert.equal(isolated.root, await realpath(temporaryRoot));
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
});

test("embeddings cache syncs in batches, verifies corpusHash/symlinks, and recovers on resync", async () => {
  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), "dinkus-embeddings-cache-"));
  try {
    await mkdir(path.join(temporaryRoot, "bin"));
    await mkdir(path.join(temporaryRoot, "src"));
    await mkdir(path.join(temporaryRoot, "corpus"));
    await copyFile(new URL("../bin/dinkus-guide", import.meta.url), path.join(temporaryRoot, "bin", "dinkus-guide"));
    await copyFile(new URL("../src/guide.js", import.meta.url), path.join(temporaryRoot, "src", "guide.js"));
    await copyFile(new URL("../src/corpus.js", import.meta.url), path.join(temporaryRoot, "src", "corpus.js"));
    const commit = "0123456789012345678901234567890123456789";
    const sources = [];
    const bodies = new Map();
    for (let idx = 1; idx <= 10; idx += 1) {
      const id = `doc-${idx}`;
      const body = `# Doc ${idx}\n\nParagraph content for document ${idx}.\n`;
      const sha256 = createHash("sha256").update(body).digest("hex");
      const url = `https://raw.githubusercontent.com/dinkuskit/commerce/${commit}/docs/${id}.md`;
      bodies.set(url, body);
      sources.push({
        id,
        repository: "dinkuskit/commerce",
        layer: "dinkuskit",
        status: "active",
        commit,
        path: `docs/${id}.md`,
        sha256,
        license: "MIT",
        provenance: `https://github.com/dinkuskit/commerce/blob/${commit}/docs/${id}.md`
      });
    }
    await writeFile(path.join(temporaryRoot, "corpus", "manifest.json"), JSON.stringify({ version: 1, sources }));
    const isolated = await import(`${pathToFileURL(path.join(temporaryRoot, "src", "corpus.js")).href}?embed-cache=${Date.now()}`);

    const batchSizes = [];
    const synced = await isolated.syncCorpus({
      fetchImpl: async (url) => new Response(bodies.get(url)),
      chunkCorpusImpl: chunkCorpus,
      embedTransport: async ({ inputs }) => {
        batchSizes.push(inputs.length);
        return {
          model: "qwen3-embedding:0.6b",
          requestedModel: "qwen3-embedding",
          vectors: inputs.map((_, i) => [1, (i + 1) * 0.1, 0.5])
        };
      }
    });
    assert.ok(batchSizes.length >= 1);
    assert.equal(synced.embeddings.modelIdentity, "qwen3-embedding:0.6b");
    assert.equal(synced.embeddings.dimensions, 3);
    assert.equal(synced.embeddings.vectors.size, 10);

    // Provider/output failures during syncCorpusEmbeddings propagate exit code 4
    await assert.rejects(
      isolated.syncCorpusEmbeddings(synced, {
        chunkCorpusImpl: chunkCorpus,
        batchSize: 4,
        embedTransport: (() => {
          let batch = 0;
          return async ({ inputs }) => ({
            model: (batch++ === 0) ? "qwen3-embedding:0.6b" : "qwen3-embedding:drifted",
            vectors: inputs.map(() => [1, 0.2, 0.5])
          });
        })()
      }),
      (err) => err.code === 4 && /changed model identity mid-sync/.test(err.message)
    );
    await assert.rejects(
      isolated.syncCorpusEmbeddings(synced, {
        chunkCorpusImpl: chunkCorpus,
        embedTransport: async () => ({ model: "qwen3-embedding:0.6b", vectors: [] })
      }),
      (err) => err.code === 4 && /invalid batch response/.test(err.message)
    );
    await assert.rejects(
      isolated.syncCorpusEmbeddings(synced, {
        chunkCorpusImpl: chunkCorpus,
        embedTransport: async ({ inputs }) => ({
          model: "qwen3-embedding:0.6b",
          vectors: inputs.map(() => [0, 0, 0])
        })
      }),
      (err) => err.code === 4 && /invalid vector/.test(err.message)
    );
    await assert.rejects(
      isolated.syncCorpusEmbeddings(synced, {
        chunkCorpusImpl: chunkCorpus,
        maxEmbeddingsBytes: 128,
        embedTransport: async ({ inputs }) => ({
          model: "qwen3-embedding:0.6b",
          vectors: inputs.map(() => [1, 0.2, 0.5])
        })
      }),
      (err) => err.code === 4 && /exceeds size limit/.test(err.message)
    );

    // Corrupt embeddings.json fails closed on verifyCorpus, and recovers cleanly on normal syncCorpus without embedTransport
    await writeFile(isolated.embeddingsCachePath, "{corrupt-json", "utf8");
    await assert.rejects(isolated.verifyCorpus(), /embeddings cache is not valid JSON/);
    const offlineRecovered = await isolated.syncCorpus({
      fetchImpl: async (url) => new Response(bodies.get(url))
    });
    assert.equal(offlineRecovered.embeddings, null);
    const verifiedAfterOfflineRecovery = await isolated.verifyCorpus();
    assert.equal(verifiedAfterOfflineRecovery.embeddings, null);

    // Corrupt embeddings.json also recovers cleanly on syncCorpus with embedTransport
    await writeFile(isolated.embeddingsCachePath, JSON.stringify({ version: 99, broken: true }), "utf8");
    await assert.rejects(isolated.verifyCorpus(), /embeddings cache has invalid schema/);
    const recovered = await isolated.syncCorpus({
      fetchImpl: async (url) => new Response(bodies.get(url)),
      chunkCorpusImpl: chunkCorpus,
      embedTransport: async ({ inputs }) => ({
        model: "qwen3-embedding:0.6b",
        requestedModel: "qwen3-embedding",
        vectors: inputs.map(() => [0.6, 0.8, 0.0])
      })
    });
    assert.equal(recovered.embeddings.vectors.size, 10);

    // Empty chunks array or out-of-date chunk keys/chunkSetHash under the same corpusHash fail closed on verifyCorpus
    const validRawCached = JSON.parse(await readFile(isolated.embeddingsCachePath, "utf8"));
    await writeFile(
      isolated.embeddingsCachePath,
      JSON.stringify({ ...validRawCached, chunks: [] }),
      "utf8"
    );
    await assert.rejects(isolated.verifyCorpus(), /embeddings cache has invalid schema/);

    await writeFile(
      isolated.embeddingsCachePath,
      JSON.stringify({ ...validRawCached, chunks: validRawCached.chunks.slice(0, -1) }),
      "utf8"
    );
    await assert.rejects(
      isolated.verifyCorpus(),
      (err) => err.code === 3 && /out of date for current chunking/.test(err.message)
    );

    const driftedKeyCached = structuredClone(validRawCached);
    driftedKeyCached.chunks[0].key = "doc-1:999-1000";
    await writeFile(isolated.embeddingsCachePath, JSON.stringify(driftedKeyCached), "utf8");
    await assert.rejects(
      isolated.verifyCorpus(),
      (err) => err.code === 3 && /out of date for current chunking/.test(err.message)
    );

    await writeFile(
      isolated.embeddingsCachePath,
      JSON.stringify({ ...validRawCached, chunkSetHash: "a".repeat(64) }),
      "utf8"
    );
    await assert.rejects(
      isolated.verifyCorpus(),
      (err) => err.code === 3 && /out of date for current chunking/.test(err.message)
    );

    // Stale corpusHash returns null embeddings for offline BM25, while CLI corpus verify with configured embed endpoint fails closed
    const rawCached = structuredClone(validRawCached);
    rawCached.corpusHash = "f".repeat(64);
    await writeFile(isolated.embeddingsCachePath, JSON.stringify(rawCached), "utf8");
    const staleVerified = await isolated.verifyCorpus();
    assert.equal(staleVerified.embeddings, null);
    const { spawn } = await import("node:child_process");
    const cliVerifyWithEmbedEnv = await new Promise((resolve) => {
      const child = spawn(process.execPath, [path.join(temporaryRoot, "bin", "dinkus-guide"), "corpus", "verify", "--json"], {
        cwd: temporaryRoot,
        env: { PATH: process.env.PATH, DINKUS_GUIDE_EMBED_BASE_URL: "http://127.0.0.1:8787" }
      });
      let stdout = "";
      child.stdout.on("data", (chunk) => { stdout += chunk; });
      child.on("close", (code) => resolve({ code, value: JSON.parse(stdout) }));
    });
    assert.equal(cliVerifyWithEmbedEnv.code, 3);
    assert.match(cliVerifyWithEmbedEnv.value.error, /corpus embeddings cache is missing/);

    // Symlinked embeddings.json is rejected
    await rm(isolated.embeddingsCachePath, { force: true });
    const outsideTarget = path.join(temporaryRoot, "outside-embeddings.json");
    await writeFile(outsideTarget, "{}", "utf8");
    await symlink(outsideTarget, isolated.embeddingsCachePath);
    await assert.rejects(isolated.verifyCorpus(), /not a directory|not a regular file/);
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
});

test("a pre-split embeddings.json loads through verify, ask, and service startup", async () => {
  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), "dinkus-legacy-embeddings-"));
  const commit = "0123456789012345678901234567890123456789";
  const modelIdentity = "qwen3-embedding:legacy";
  let embedServer;
  let serviceChild;
  try {
    await mkdir(path.join(temporaryRoot, "bin"));
    await mkdir(path.join(temporaryRoot, "src"));
    await mkdir(path.join(temporaryRoot, "corpus"));
    await mkdir(path.join(temporaryRoot, ".cache", "dinkus-guide", "sources"), { recursive: true });
    for (const [from, to] of [
      ["../bin/dinkus-guide", "bin/dinkus-guide"],
      ["../bin/dinkus-guide-serve", "bin/dinkus-guide-serve"],
      ["../src/guide.js", "src/guide.js"],
      ["../src/corpus.js", "src/corpus.js"],
      ["../src/ask-service.js", "src/ask-service.js"]
    ]) {
      await copyFile(new URL(from, import.meta.url), path.join(temporaryRoot, to));
    }

    const sources = [];
    for (let index = 1; index <= 9; index += 1) {
      const id = `note-${index}`;
      const body = `# Note ${index}\n\nCatalog paragraph ${index} describes ordinary storefront copy.\n`;
      sources.push({ id, body });
    }
    const longBody = `alpha ${"x ".repeat(800)}webhook`;
    sources.push({ id: "long-note", body: longBody });
    const manifestSources = sources.map(({ id, body }) => ({
      id,
      repository: "dinkuskit/commerce",
      layer: "dinkuskit",
      status: "active",
      commit,
      path: `docs/${id}.md`,
      sha256: createHash("sha256").update(body).digest("hex"),
      license: "MIT",
      provenance: `https://github.com/dinkuskit/commerce/blob/${commit}/docs/${id}.md`
    }));
    await writeFile(path.join(temporaryRoot, "corpus", "manifest.json"), JSON.stringify({ version: 1, sources: manifestSources }));
    for (const source of sources) {
      await writeFile(path.join(temporaryRoot, ".cache", "dinkus-guide", "sources", `${source.id}.md`), source.body);
    }

    const isolated = await import(`${pathToFileURL(path.join(temporaryRoot, "src", "corpus.js")).href}?legacy-cache=${Date.now()}`);
    const askService = await import(`${pathToFileURL(path.join(temporaryRoot, "src", "ask-service.js")).href}?legacy-cache=${Date.now()}`);
    const sourceOnly = await isolated.verifyCorpus({ includeEmbeddings: false });
    const legacyChunks = legacyChunkCorpus(sourceOnly);
    const currentChunks = chunkCorpus(sourceOnly);
    const longLegacy = legacyChunks.filter((chunk) => chunk.sourceId === "long-note");
    const longCurrent = currentChunks.filter((chunk) => chunk.sourceId === "long-note");
    assert.equal(longLegacy.length, 1);
    assert.equal(longLegacy[0].key, "long-note:1-1");
    assert.match(longLegacy[0].embedText, /alpha/);
    assert.match(longLegacy[0].embedText, /webhook/);
    assert.ok(longCurrent.length > 1);
    assert.ok(longCurrent.every((chunk) => chunk.key.startsWith("long-note:1-1:")));
    assert.equal(longCurrent.some((chunk) => chunk.embedText.includes("alpha") && chunk.embedText.includes("webhook")), false);
    const chunkSetHash = createHash("sha256")
      .update(JSON.stringify(legacyChunks.map((chunk) => [chunk.key, chunk.embedText])))
      .digest("hex");
    const currentHash = createHash("sha256")
      .update(JSON.stringify(currentChunks.map((chunk) => [chunk.key, chunk.embedText])))
      .digest("hex");
    assert.notEqual(chunkSetHash, currentHash);

    const persisted = {
      version: 1,
      corpusHash: sourceOnly.corpusHash,
      chunkSetHash,
      requestedModel: "qwen3-embedding",
      modelIdentity,
      dimensions: 2,
      chunks: legacyChunks.map((chunk) => ({
        key: chunk.key,
        vector: chunk.sourceId === "long-note" ? [1, 0] : [0, 1]
      }))
    };
    await writeFile(isolated.embeddingsCachePath, JSON.stringify(persisted));
    const persistedBytes = await readFile(isolated.embeddingsCachePath);
    assert.match(persistedBytes.toString("utf8"), /"key":"long-note:1-1"/);
    assert.equal(persistedBytes.toString("utf8").includes("long-note:1-1:"), false);

    const loaded = await isolated.verifyCorpus();
    assert.equal(loaded.embeddings.chunkSetHash, chunkSetHash);
    assert.equal(loaded.embeddings.modelIdentity, modelIdentity);
    assert.equal(loaded.embeddings.vectors.size, currentChunks.length);
    for (const chunk of longCurrent) {
      assert.deepEqual(Array.from(loaded.embeddings.vectors.get(chunk.key)), [1, 0]);
    }
    for (const chunk of currentChunks) {
      if (chunk.sourceId === "long-note") continue;
      assert.deepEqual(Array.from(loaded.embeddings.vectors.get(chunk.key)), [0, 1]);
    }
    assert.deepEqual(await readFile(isolated.embeddingsCachePath), persistedBytes);

    const runCommand = (binName, args, env = {}) => new Promise((resolve) => {
      const child = spawn(process.execPath, [path.join(temporaryRoot, "bin", binName), ...args], {
        cwd: temporaryRoot,
        env: { PATH: process.env.PATH, ...env }
      });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk) => { stdout += chunk; });
      child.stderr.on("data", (chunk) => { stderr += chunk; });
      child.on("close", (code) => {
        let value = null;
        try { value = JSON.parse(stdout); } catch { value = null; }
        resolve({ code, stdout, stderr, value });
      });
    });

    const extractive = await runCommand("dinkus-guide", ["ask", "webhook", "--json", "--mode", "extractive"]);
    assert.equal(extractive.code, 0, extractive.stderr || extractive.stdout);
    assert.equal(extractive.value.status, "answered");
    assert.ok(extractive.value.evidence.some((item) => item.sourceId === "long-note" && item.excerpt.includes("webhook")));

    const embedRequests = [];
    embedServer = createServer(async (req, res) => {
      const parts = [];
      for await (const part of req) parts.push(part);
      const body = JSON.parse(Buffer.concat(parts).toString("utf8") || "{}");
      embedRequests.push({ url: req.url, inputs: body.input });
      const data = (body.input ?? []).map((_, index) => ({ index, embedding: [1, 0] }));
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ model: modelIdentity, data }));
    });
    await new Promise((resolve) => embedServer.listen(0, "127.0.0.1", resolve));
    const embedBaseUrl = `http://127.0.0.1:${embedServer.address().port}/v1`;
    const retrieval = await runCommand(
      "dinkus-guide",
      ["ask", "webhook", "--json", "--mode", "extractive"],
      { DINKUS_GUIDE_EMBED_BASE_URL: embedBaseUrl, DINKUS_GUIDE_EMBED_MODEL: "qwen3-embedding" }
    );
    assert.equal(retrieval.code, 0, retrieval.stderr || retrieval.stdout);
    assert.equal(retrieval.value.status, "answered");
    assert.ok(retrieval.value.evidence.some((item) => item.sourceId === "long-note" && item.excerpt.includes("webhook")));
    assert.ok(embedRequests.some((request) => request.url === "/v1/embeddings" && request.inputs?.length === 1));

    const providerEnv = {
      DINKUS_GUIDE_EMBED_BASE_URL: embedBaseUrl,
      DINKUS_GUIDE_EMBED_MODEL: "qwen3-embedding",
      DINKUS_GUIDE_BASE_URL: embedBaseUrl,
      DINKUS_GUIDE_MODEL: "nemotron-3.5-super-vl",
      DINKUS_GUIDE_API_KEY: "local-test"
    };
    const runner = await askService.createWarmGuideRunner({
      env: providerEnv,
      fetchImpl: async (url, init) => {
        const target = String(url);
        const requestBody = JSON.parse(init?.body ?? "{}");
        if (target.endsWith("/embeddings")) {
          return new Response(JSON.stringify({
            model: modelIdentity,
            data: requestBody.input.map((_, index) => ({ index, embedding: [1, 0] }))
          }), { status: 200, headers: { "content-type": "application/json" } });
        }
        return new Response(JSON.stringify({
          model: "nemotron-3.5-super-vl",
          choices: [{
            message: {
              content: JSON.stringify({
                status: "answered",
                answer: "Webhook delivery is documented in the pinned catalog note.",
                citationIds: ["E1"]
              })
            }
          }]
        }), { status: 200, headers: { "content-type": "application/json" } });
      }
    });
    assert.ok(runner.manifest.sources.some((source) => source.id === "long-note"));
    const warmed = await runner("webhook");
    assert.equal(warmed.status, "answered");
    assert.match(warmed.answer, /Webhook delivery/);
    assert.ok(warmed.evidence.some((item) => item.sourceId === "long-note"));

    const servicePort = await new Promise((resolve, reject) => {
      const probe = createServer();
      probe.once("error", reject);
      probe.listen(0, "127.0.0.1", () => {
        const { port } = probe.address();
        probe.close(() => resolve(port));
      });
    });
    serviceChild = spawn(process.execPath, [path.join(temporaryRoot, "bin", "dinkus-guide-serve")], {
      cwd: temporaryRoot,
      env: {
        PATH: process.env.PATH,
        DINKUS_GUIDE_SERVICE_TOKEN: "synthetic-test-token-with-at-least-32-characters",
        DINKUS_GUIDE_SERVICE_PORT: String(servicePort),
        ...providerEnv
      }
    });
    const startup = await new Promise((resolve, reject) => {
      let stdout = "";
      let stderr = "";
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error(`service startup timed out\n${stdout}\n${stderr}`));
      }, 5000);
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn(value);
      };
      serviceChild.stdout.on("data", (chunk) => {
        stdout += chunk;
        if (stdout.includes("listening on loopback")) finish(resolve, { stdout, stderr });
      });
      serviceChild.stderr.on("data", (chunk) => { stderr += chunk; });
      serviceChild.on("close", (code) => finish(reject, new Error(`service exited ${code}: ${stderr || stdout}`)));
    });
    assert.match(startup.stdout, /listening on loopback/);
    assert.deepEqual(await readFile(isolated.embeddingsCachePath), persistedBytes);

    const writeCache = (value) => writeFile(
      isolated.embeddingsCachePath,
      typeof value === "string" ? value : JSON.stringify(value)
    );
    await writeCache("{");
    await assert.rejects(isolated.verifyCorpus(), /embeddings cache is not valid JSON/);

    await writeCache({ ...persisted, chunkSetHash: "a".repeat(64) });
    await assert.rejects(
      isolated.verifyCorpus(),
      (err) => err.code === 3 && /out of date for current chunking/.test(err.message)
    );

    const renamed = structuredClone(persisted);
    renamed.chunks = renamed.chunks.map((row) => (
      row.key === "long-note:1-1" ? { ...row, key: "long-note:9-9" } : row
    ));
    await writeCache(renamed);
    await assert.rejects(
      isolated.verifyCorpus(),
      (err) => err.code === 3 && /out of date for current chunking/.test(err.message)
    );

    const zeroVector = structuredClone(persisted);
    zeroVector.chunks = zeroVector.chunks.map((row) => (
      row.key === "long-note:1-1" ? { ...row, vector: [0, 0] } : row
    ));
    await writeCache(zeroVector);
    await assert.rejects(isolated.verifyCorpus(), /invalid chunk vector/);

    const droppedHash = { ...persisted };
    delete droppedHash.chunkSetHash;
    await writeCache(droppedHash);
    await assert.rejects(
      isolated.verifyCorpus(),
      (err) => err.code === 3 && /out of date for current chunking/.test(err.message)
    );

    const foreign = { ...persisted, corpusHash: "f".repeat(64) };
    await writeCache(foreign);
    const foreignLoaded = await isolated.verifyCorpus();
    assert.equal(foreignLoaded.embeddings, null);
    const foreignAsk = await runCommand(
      "dinkus-guide",
      ["ask", "webhook", "--json", "--mode", "extractive"],
      { DINKUS_GUIDE_EMBED_BASE_URL: embedBaseUrl, DINKUS_GUIDE_EMBED_MODEL: "qwen3-embedding" }
    );
    assert.equal(foreignAsk.code, 3);
    assert.match(foreignAsk.value.error, /embeddings cache is missing/);
    await assert.rejects(
      askService.createWarmGuideRunner({ env: providerEnv }),
      (err) => err.publicCode === "unavailable"
    );
  } finally {
    if (serviceChild) {
      serviceChild.kill("SIGTERM");
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          serviceChild.kill("SIGKILL");
          resolve();
        }, 1000);
        serviceChild.once("close", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    if (embedServer) await new Promise((resolve) => embedServer.close(resolve));
    await rm(temporaryRoot, { recursive: true, force: true });
  }
});
