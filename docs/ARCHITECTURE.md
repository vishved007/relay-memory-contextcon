# Architecture and trace contract

**Offline mode is a fixture rehearsal only. It does not satisfy the Meko requirement.** With a live backend, Meko holds the packet, plan, conversations, decision memories and recovery state. The CLI has no local recovery shortcut for a live run.

## Flow

1. **Intake** parses the ticket and redacts strings and sensitive fields before any context operation. The Lens checks ownership, market, impact, observation, expected behavior, evidence, rollback, question, earlier hypothesis, response code, field name and versioned sample. Blank values and common placeholders fail. Rejection returns the field names and leaves no shared packet. Intake records P01, F01, F02, Q01 and S01 and uploads the two documents. The packet also holds the synthetic L01 log, order book, delivery list and expected outcomes.
2. **Builder** begins with a general query about the handoff. The query contains no resolution, response code or field mapping. Role code selects incident memories and relevant document paragraphs from the results. The deterministic policy abstains without a supported observation, the contract and retry rule. A second knowledge search checks both clauses. The packet and repeated failed deliveries must support the diagnosis. F03 supersedes F01. X01 explains the failed retry. D01 records the mapping, reasons, evidence and alternatives. The Builder stores plan v1, processes E01–E04 in the interrupted path, and commits the cursor.
3. **Reviewer** starts with `context_search`, corroborates the plan against D01, rechecks the Lens, and reads the promoted fact from knowledge when available. It reconstructs accepted IDs and paid orders by replaying the committed decisions. It verifies each saved input, action, reason, rule and alternatives. Only after replay does it continue at E05. A prior timeout claim conflicts with the captured 422, so C01 identifies both records. A full replay and comparison with the separate reference choices gate V01, S02 and plan v2. A mismatch produces a blocked revision. The reviewer uses the same classifier and a separate expectation table. This is a consistency check, not independent proof of business correctness.
4. **Human** can inspect the exact candidate using `promote --id F03` or `promote --id V01`. Live promotion needs an exact confirmation and a current private row matching the stored candidate. A new approval turn records the actor, time and reason. **Auditor** can retrieve, explain, regenerate a read model and replay. It has no context-write permission.

These are program roles within one operator account. Each execution has a distinct role session ID, prompt and permission set. A live run shares one Meko conversation owned by `relay-memory`. Each completed writing role saves an exchange with its own message seed. When supported, `conversation_add_message` receives `metadata` as one JSON string containing `agent_role` and `session_id`. If the catalog excludes that optional field, the client omits it. The ledger retains the role and session independently. The fixture keeps its original per-role conversations. No separate human identities or server-side per-role grants are assumed. The shared datapack can expose artifacts and conversations to members. “Private” describes the Meko memory store before promotion. It does not make references copied into artifacts or conversations confidential. Use a dedicated synthetic datapack.

## Data model

Each record includes `id`, `project_id`, `handoff_id`, `agent_role`, `session_id`, `created_at`, `kind`, `title`, `body`, `evidence_links[]`, `confidence` and nullable `supersedes`. Confidence is stated, inferred or verified. Kinds are `handoff_packet`, `fact`, `decision`, `dead_end`, `open_question`, `verified_fix`, `standard` and `contradiction_flag`. Decisions and dead ends require choice, alternatives and a concise reason. Delivery records also carry the input and rule. The exact representation lives in the ledger. The corresponding searchable text includes a run and record marker. For both records and checkpoints, `memory_add` sends `text`, the run’s `conversation_id`, the selected `datapack_id` and the role’s `agent_id` when supported. It omits optional `metadata`, `messages` and `run_id`. The complete record remains in the ledger artifact.

Decisions and dead ends are append-only through the application. Corrections require a new ID with a same-kind parent, which must still be current. A private head marker records revision and artifact hash. Restoring a head uses ranked memory search followed by exact private-memory enumeration. It refuses missing revisions and competing heads at the same revision. Before commit it rechecks the head, validates the ledger, stores the artifact, then appends the new marker. All artifact reads verify the returned bytes against their SHA-256 content reference. This detects accidental corruption. It provides no signature or protection against a writer able to replace both marker and artifact.

The delivery rule engine reads each event in order. It validates version-specific references, conflicting fields, repeated event identity, status, amount and prior order state before marking a capture applied. Rejections do not consume the ID. E12 can therefore correct E07. A duplicate accepted event produces a no-op. A later, different event for an already-paid order goes to review. All state changes stay in an in-memory synthetic order book.

## MCP map

| Capability | Tools and evidence |
| --- | --- |
| Setup | `initialize`, initialized notification and paged `tools/list`. `doctor` checks `datapack_list` and exact `datapack_search` |
| Conversations | A validated Intake calls `conversation_create` using a stable key for the backend, datapack selector and run. `conversation_add_message` saves the exact sanitized role input and output under the returned ID |
| Unified retrieval | `context_search` is the first evidence query for Builder and Reviewer. On a fresh machine, thread lookup or reconnection may come first |
| Knowledge | `knowledgebase_upload_document` requests a presigned transfer, then bounded `knowledgebase_document_status` polling. `knowledgebase_search` checks source clauses and promoted facts |
| Memory | `memory_add` records facts, questions, decisions, standards and exact checkpoint markers. `memory_search` and paged `memory_get_all` locate private heads |
| Learning | `memory_promote` moves an eligible private row into shared knowledge. Success requires the returned ID. Skipped IDs fail the gate |
| Artifacts | `artifact_put` and `artifact_get` store exact packet, plan and ledger JSON by content hash. Filenames carry explicit revisions |
| Decision tracing | Application traces combine stored turns, record IDs, reasons, alternatives, operations, elapsed time, input counts and evidence. Portal correlation must be checked on Meko. No invented trace API or fake billing-token calls |
| Ledger | JSON in context plus [local SQLite](../src/ledger/schema.sql) is active. [PostgreSQL design](../src/ledger/amp.sql) is supplied for review only. No AMP writer, database credentials or database provisioning |

Live traffic goes through the MCP client with a bearer value from the environment. It supports JSON and chunked SSE, bounded replies, timeouts and session headers. The knowledge transfer uses the MCP-issued form with no MCP authorization header or redirects. It checks the upload origin. Other storage layouts stop for adapter review. Missing required inputs, missing tools, unknown shapes and incomplete promotion acknowledgments fail closed. No transport automatically switches to a local fixture.

### Live conversation routing

Intake passes the Lens before any MCP call. The client opens the run thread before `memory_search` and `memory_get_all` look for a checkpoint. The server-issued ID travels on every supported tool call, including reads made before a role starts its turn. The local routing file contains only the stable key and ID. A restored ledger must agree with the selected conversation before any role can continue. The CLI still fetches and verifies the ledger and packet from the datapack.

The client keeps the routing ID separate from the active turn. Reading a checkpoint cannot enable a commit, and a preview cannot promote a memory. See [Meko recovery details](MEKO.md#one-conversation-per-live-run) for a fresh working directory.

## Trace boundaries

The operation journal records tool, target or query, returned references where available, outcome, session and elapsed time. Per-turn snapshots freeze at conversation write. The subsequent head check, checkpoint upload and head-marker write are recorded in the local journal to avoid recursively embedding the operation that stores the snapshot. Read-only commands generate journal entries too. Initialization, schema discovery and low-level network frames are transport details. Local token counts are lexical units. Raw provider headers and signed transfer details are excluded.

When using a live pack, Builder verification or Reviewer sign-off establishes eligibility. An operator still confirms each one-way publication. Offline, the same policy exercises automatic Builder promotion of F03 and Reviewer promotion of V01. A pending fix, inferred claim, superseded record or duplicate promotion is denied. A deployment is never authorized.

## Recovery limits

Use one writer, one operator account and one incident per dedicated datapack for the demonstration. Restore requires the same user's private markers. Search indexing can lag. Cold recovery works at committed checkpoints. A crash halfway through a remote write can leave a conversation, memory or artifact without a committed head. Do not retry an ambiguous promotion. Inspect the pack and receipts first. The file store uses atomic replacement per operation. There is no multi-operation distributed transaction or lock. Local output files are disposable and can be rebuilt with `metrics`. Redaction uses patterns, known field names and a deny-list. It cannot detect all personal information. Keep input synthetic.

### Upstream references

- [Theme 07, expected outcomes and entry checklist](https://www.hackerearth.com/lp/challenges/contextcon)
- [Meko tool catalog](https://docs.mekodata.ai/reference/mcp-server/) and [tracing concepts](https://docs.mekodata.ai/concepts/traces/)
- [Meko integration and routing](https://docs.mekodata.ai/llms.txt), [AMP prerequisites](https://docs.mekodata.ai/use-meko/amp/) and [local source](https://github.com/yugabyte/meko)
- [MCP Streamable HTTP](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports)

The public references informed the implementation. No authenticated tool inventory or portal trace was observed.
