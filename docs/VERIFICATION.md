# Verification and known limits

Run from the extracted `relay-memory` directory using Node.js 24.12+ in the 24.x line.

```sh
node --import ./tests/offline.mjs --test tests/*.test.ts
```

`npm test` invokes that command. Fix4 adds 8 metadata tests to the previous 85 and strengthens the cross-process conversation checks. The offline run on Node 24.24.0 passed **93 tests** with zero failures, skips or cancellations.

| File | Tests | Coverage |
| --- | ---: | --- |
| `core.test.ts` | 16 | Network guard, Lens, secrets and PII, required evidence, IDs, append-only updates, role gates and business rules |
| `workflow.test.ts` | 16 | Cold roles, missing context, integrity, blocked replay, restart with only the context store, CLI process kill, SQL mirror and metrics |
| `mcp.test.ts` | 9 | Injected HTTP responses, JSON and streamed SSE, initialization, tool discovery, scope, exact promotion preview, redirection and failures |
| `doctor.test.ts` | 16 | MCP 2025-03-26 over chunked SSE, list and search schemas, identity, pagination, failure handling, diagnostic privacy and CLI exit codes with `--use-env-proxy` |
| `conversation.test.ts` | 15 | Required `conversation_id` fields, cross-process reuse, initial checkpoint reads, cold lookup, cache scope, promotion, read-only roles, malformed replies and paging |
| `memory-add.test.ts` | 8 | Record and checkpoint arguments, restoration, a failed first write, CLI exit and journal, redacted JSON and SSE diagnostics, legacy errors and JSON-RPC failures |
| `metadata.test.ts` | 8 | Five record writes before the turn, string metadata, unsupported fields, restored ledger, redacted failure, fixture, doctor, upload and model requests |
| `outputs.test.ts` | 5 | Shared fact recovery, export equivalence, safe JSON embedding, view logic and optional local model response checks |

The guard blocks fetch, TCP connection attempts and DNS at the application layer. It applies to test subprocesses. MCP tests use a generated comparison marker and an in-memory transport. The doctor CLI tests substitute that transport for fetch in their child processes while the socket and DNS guards stay active. No actual key, service account, live MCP call or external model is involved. The doctor cases use synthetic examples based on Meko's public reference. They cannot establish the exact reply from a live deployment or test proxy routing.

The conversation tests run the CLI with an intercepted transport and a synthetic persistent store. The five required field lists match the supplied bug report. The test server issues opaque IDs and requires a matching conversation on subsequent requests. Public response examples informed the synthetic data shapes. No live write, credential, or account was used.

The memory write tests simulate a server that rejects an object in an optional JSON-string field. This reproduces one possible cause of the reported failure. During normal operations the CLI prints one sanitized server diagnostic on stderr when available. Doctor retains its separate shape-only diagnostics.

The conversation simulation rejects non-string metadata after parsing the request. All four writing roles must send a string that decodes once to their role and session ID. The tests compare the saved turn to the ledger and verify that record writes and checkpoint markers still omit optional metadata and messages.

To isolate all 56 integration checks, run `node --import ./tests/offline.mjs --test tests/conversation.test.ts tests/doctor.test.ts tests/mcp.test.ts tests/memory-add.test.ts tests/metadata.test.ts`.

The view tests evaluate the generated script with a minimal document double. They check navigation across all thirteen decisions, the original log, replay state, the session and metrics functions and generated download bytes. The rendered desktop and phone layouts, browser download behavior, keyboard accessibility and screen-reader experience still require browser verification. A TypeScript compiler was not used. Node executed the erasable TypeScript directly.

## Manual review before publication

1. Open `site/index.html` from disk with networking disabled. Confirm the disclosure, D01, source clauses, E05, final decision, session selector and metrics. Download the Markdown and compare it with `examples/audit.md`. Check 320 px and desktop widths, focus order and long lines.
2. Rehearse the interruption with [DEMO.md](DEMO.md). Keep the difference between automated process termination and a manually timed video explicit.
3. Verify [the real MCP path](MEKO.md), including indexing, recovery, role attribution, one-way publishing and portal traces. A service interruption during a remote write may require reconciliation. Keep a single writer and an isolated synthetic datapack.
4. Reconfirm rules, registration and free allocations. Review any exported data for sensitive content before publishing. Check the public repository, captions, video length and signed-out access only after authorization.

No real service availability, portal trace, AMP database, human understanding time, completion of a video, public hosting or contest entry has been verified.
