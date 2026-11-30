# CLI contract

Node 24 native ESM (`node:sqlite` built-in), with no npm runtime dependencies.

```text
dinkus-guide corpus sync [--json]
dinkus-guide corpus embed [--json]
dinkus-guide corpus verify [--json]
dinkus-guide ask QUESTION [--json] [--mode extractive|model] [--limit 12]
dinkus-guide ask --json --mode model -- QUESTION
node bin/dinkus-guide-serve
dinkus-guide-eval run [--suite eval/cases.json] [--check-disjoint eval/cases.json] [--summary-only] [--json] [--mode extractive|model|retrieval|recall] [--k 12]
```

`--` ends CLI option parsing so a question beginning with `-` remains text.
The optional loopback HTTP service has its own authenticated, bounded
[ask-only contract](ask-service.md); it never exposes corpus or evaluator commands.

`sync` and `embed` are the only commands that write to disk
(`.cache/dinkus-guide/`). `sync` admits only exact manifest URLs, rejects
redirects, path traversal, symlinks, oversized files, NUL bytes, and SHA-256
mismatches, and verifies all cached sources. When `DINKUS_GUIDE_EMBED_BASE_URL`
is set during `corpus sync` — or when running `corpus embed` over an already
verified local source cache — the CLI computes chunk embeddings via
`/v1/embeddings` (`DINKUS_GUIDE_EMBED_MODEL`, default `qwen3-embedding`;
`DINKUS_GUIDE_EMBED_API_KEY` required on non-loopback HTTPS and optional on
loopback HTTP) and writes `.cache/dinkus-guide/embeddings.json` bound to the
exact `corpusHash` and returned `modelIdentity`. Running `corpus sync` without
`DINKUS_GUIDE_EMBED_BASE_URL` discards any existing `embeddings.json` so an
operator can always recover from a stale or corrupt embedding cache into offline
`BM25` mode. `verify` checks all source hashes and any cached embeddings.
Current chunk keys must match, or the cache keys and `chunkSetHash` must match
the pre-split line chunks of that same verified corpus. In that second case
each stored line vector is reused for the fragments of its line. Tampered,
corrupt, and other-corpus caches are rejected. When
`DINKUS_GUIDE_EMBED_BASE_URL` is set, `verify` requires an accepted embeddings
cache. `ask` never writes to disk.

When `DINKUS_GUIDE_EMBED_BASE_URL` is unset, `ask` runs pure offline `FTS5`
`BM25` retrieval with zero network requests in `extractive` mode. When
`DINKUS_GUIDE_EMBED_BASE_URL` is set during `ask`, `ask` embeds the query and
fuses `FTS5` `BM25` with cached chunk vectors via Reciprocal Rank Fusion
(`RRF`), failing closed if the embeddings cache is missing, not accepted for
this corpus, or mismatched in dimensions or `modelIdentity`.

Extractive answers return ranked passages with immutable GitHub line citations,
or `insufficient_evidence` when the corpus does not support an answer. Model
mode sends bounded `E1..En` passages to an OpenAI-compatible endpoint with no
tool definitions or actions. It requires `DINKUS_GUIDE_BASE_URL`,
`DINKUS_GUIDE_MODEL` (default `nemotron-3.5-super-vl`), and
`DINKUS_GUIDE_API_KEY`. The retired `lightning` and `nemotron-3.5-lightning`
aliases are rejected. Base URLs must be credential-free HTTPS, or HTTP on
loopback only; base paths are preserved and `/v1` is appended only when absent.
Requests enforce timeouts, bounded response sizes, and redirect refusal. Set
`DINKUS_GUIDE_NO_THINK=1` only for a local provider that exposes the optional
Super VL no-think control. Provider errors, malformed JSON, tool calls, and
forged citations fail honestly; there is no silent fallback.

`dinkus-guide-eval run` records `suiteSha256` on every report, supports
repeatable `--check-disjoint <suite-path>` checks to enforce zero duplicate IDs
or normalized questions against public development suites, and supports
`--summary-only` to omit per-case `results` and `recall.cases` (and redact
external `--suite` file paths to `<external-suite>`) when publishing aggregate
promotion-holdout receipts.

Exit codes: `0` success, `2` usage error, `3` missing/invalid/stale corpus or
embeddings cache, `4` model or embedding provider/output error (`dinkus-guide-eval`
exits `0` when all evaluated cases pass, `1` when any evaluated case fails, and
`2` on usage or provider/corpus unavailability). JSON errors go to stdout as a
single object; human errors go to stderr. Process environment is the sole
provider configuration; credentials are never printed.
