# Relay Memory · decision audit

**OFFLINE MOCK · Synthetic fixture · Rehearsal only. Does not satisfy the Meko requirement.**

Run `walkthrough` · revision 3 · approved · 13 decisions. No real orders changed.

## Why this fix?

**Map order_ref to order_id for Market X v2**

The gateway sent the order number as order_ref. The receiver looked for order_id and rejected it with HTTP 422. Sending the same message again cannot supply that missing field.

The rejected option was to increase retries. The parser rejects the same field on every attempt. A 422 is outside the retry rule.

Original adapter attempts for pay-a — 1 returned 422 (missing order_id), 2 returned 422 (missing order_id).

Evidence runs from the ticket through F01, F03, MX-C2, MX-R1, X01, L01.

## Incident and recovery

Market X orders stop at the payment webhook. Paid orders stay pending in the synthetic order queue.

Rollback — Disable the Market X adapter and quarantine rejected deliveries.

A cold Reviewer replayed 4 saved deliveries. Next step was E05. Reconstruction took 65.075 ms and 7 backend operations.

F02 is a hypothesis. F03 confirms a 422 schema rejection. Use the observed rejection for this incident.

Matched reference policy — yes. Simulated orders marked paid — MX-41, MX-42, MX-43.

## Decision register

| ID | Role | Input | Outcome | Why | Alternative | Evidence |
| --- | --- | --- | --- | --- | --- | --- |
| D01 | builder | Why change the mapping? | Map order_ref to order_id for Market X v2 | The gateway sent the order number as order_ref. The receiver looked for order_id and rejected it with HTTP 422. Sending the same message again cannot supply that missing field. | Increase delivery retries or Accept a missing order reference | F01, F03, MX-C2, MX-R1, X01, L01 |
| E01 | builder | New format | Apply | The v2 reference identifies an unpaid order and the amount matches. No accepted event uses this ID. | Hold for manual review | D01, MX-C2, packet-v1/E01 |
| E02 | builder | Repeated delivery | Skip duplicate | This duplicate delivery has the same event ID and fields as an accepted capture. | Apply | D01, MX-R3, packet-v1/E02 |
| E03 | builder | Conflicting references | Quarantine | The two references disagreed. Choosing either could pay the wrong order. | Apply | D01, MX-R2, packet-v1/E03 |
| E04 | builder | Changed delivery | Quarantine | An accepted event ID returned with different fields. Preserve the original settlement. | Apply | D01, MX-R3, packet-v1/E04 |
| E05 | reviewer | Pending capture | Review | A pending or unconfirmed capture is not evidence of settlement. | Apply | D01, MX-R4, packet-v1/E05 |
| E06 | reviewer | Legacy delivery | Apply | Version 1 keeps its original order_id. The amount matches and the order is unpaid. | Hold for manual review | D01, MX-C2, packet-v1/E06 |
| E07 | reviewer | Amount mismatch | Quarantine | The amount in minor units does not match the order. Do not convert it again. | Apply | D01, MX-R2, packet-v1/E07 |
| E08 | reviewer | Already settled | Review | The order is already settled under another event ID. | Apply | D01, MX-R3, packet-v1/E08 |
| E09 | reviewer | Missing reference | Quarantine | A required event ID or version-specific order reference is missing. | Apply | D01, MX-C2, packet-v1/E09 |
| E10 | reviewer | Unknown order | Review | The order is unknown. A payment alone cannot create an order. | Apply | D01, MX-R4, packet-v1/E10 |
| E11 | reviewer | Unsupported version | Quarantine | The market, version or event type falls outside the adapter contract. | Apply | D01, MX-R4, packet-v1/E11 |
| E12 | reviewer | Corrected amount | Apply | The v2 reference identifies an unpaid order and the amount matches. No accepted event uses this ID. | Hold for manual review | D01, MX-C2, packet-v1/E12 |

## Handoff and shared learning

- **P01 · Market X orders stop at the payment webhook** (stated) — Paid orders stay pending in the synthetic order queue. A settled capture should update the matching order once. Rollback: Disable the Market X adapter and quarantine rejected deliveries. [ticket, packet-v1]
- **F01 · Market X observation** (stated) — HTTP 422 on repeated delivery. The parser requires order_id but version 2 sends order_ref. [ticket.sample, L01]
- **F02 · Earlier hypothesis** (inferred) — The gateway is timing out. Retry all failures. [ticket.earlier_claim]
- **Q01 · Replay safety** (stated) — Can we replay deliveries without recording a second settlement? [P01]
- **S01 · Governing rules** (stated) — [MX-C2] Version 2 uses order_ref. [MX-R1] Retry only 5xx responses with the same event ID. [MX-C2, MX-R1]
- **F03 · The v2 sample confirms a field mismatch** (verified) — HTTP 422 on repeated delivery. The parser requires order_id but version 2 sends order_ref. [F01, MX-C2, ticket.sample, L01] Supersedes F01.
- **X01 · Identical retries ruled out** (verified) — F02 suggested a timeout. [F01, MX-R1, L01]
- **C01 · Timeout claim conflicts with captured response** (verified) — F02 is a hypothesis. F03 confirms a 422 schema rejection. Use the observed rejection for this incident. [F02, F03]
- **V01 · Synthetic replay signed off** (verified) — Map order_ref to order_id for Market X v2. All 12 simulated deliveries matched the fixture. 3 distinct orders were marked paid in memory. No release authorized. [D01, Q01, E01, E02, E03, E04, E05, E06, E07, E08, E09, E10, E11, E12]
- **S02 · Check the payload before retrying** (verified) — For a 422, compare the sender and receiver fields before considering a replay. Keep the event ID stable. [V01, MX-R1, MX-R3]

### Promotions

- 2026-12-26T18:27:50.102Z · builder · F03 — Builder checked the contract, status and captured payload.
- 2026-12-26T18:27:50.925Z · reviewer · V01 — Reviewer matched all decisions and replayed the saved prefix.

### Source clauses

# Market X · payment webhook (synthetic) · revision 2

[MX-C2] Version 2 uses order_ref. Version 1 uses order_id. Map the v2 order_ref to the internal order_id only for Market X. Both fields may appear during migration, but must agree. Never guess a reference from the amount. A version without its own required field is invalid.

[MX-C3] The required fields are event_id, market, version, type, status, amount_minor and the version-specific order reference. A payment.capture with status settled can mark one existing order paid. amount_minor is a positive safe integer. Pass it through without another currency conversion. This fixture is denominated in one currency.

[MX-C4] No real webhook, transaction, account, authentication material, personal data or customer record is used. The test boundary begins after delivery. Signature and transport verification are outside this synthetic contract.

# Market X · recovery guide (synthetic) · revision 3

[MX-R1] Retry only 5xx responses with the same event ID. A 422 is a permanent schema rejection. Repeating the identical payload leaves the required field missing. Never treat a delivery retry as a second payment.

[MX-R2] Reject malformed or missing references and invalid amounts before changing an order. Payment amounts must exactly match the order in integer minor units. Keep the original event for review. Reject ambiguous references, including two different values in one message.

[MX-R3] A repeated accepted event ID with the same fields is a no-op. A changed payload with that ID is a conflict. A settled order cannot be settled twice, even under a new event ID. Review any mismatches. A rejected message must not consume the event ID.

[MX-R4] Keep unknown orders, markets, versions and payment types out of automatic settlement. Route non-settled statuses for review. Do not change order state while the payment is pending.

[MX-R5] Roll back by disabling the adapter for Market X. Keep rejected events in quarantine until an analyst checks the replay. This exercise writes only to a simulated order book. Any release, refund, manual settlement or production replay requires a separate operational approval.

## Measurements

Builder prompt, unicode lexical tokens — full 795, retrieved 255. Same expected answer and citations — yes. No model billing tokens measured.

Results in the first three returns — 4/5.

- Why map order_ref to order_id instead of increasing retries on HTTP 422? Expected D01. Returned conversation, D01, F01. Hit.
- Which decision skips the duplicate delivery of pay-a? Expected E02. Returned E02, E04, E06. Hit.
- What happened when the two references disagreed? Expected E03. Returned E03, [MX-R2], F02. Hit.
- How was a pending capture handled? Expected E05. Returned E05, P01, conversation. Hit.
- Did we keep version 1 orders working? Expected E06. Returned [MX-R4], Q01, S01. Miss.

## Sessions and operations

Redaction matches before sharing — email-match × 1.

Turns count lexical input and output units. The separate operations journal includes checkpoint storage and read-only inspections.

### intake · da29c3a4-cca7-4ad2-9e39-63308c347eba

Lens passed. P01 records impact and rollback. F01 is observed. F02 is a hypothesis. Q01 remains open. S01 links both sources.

2026-12-26T18:27:49.595Z · 46.268 ms · 263 in / 27 out

| Operation | Target or query | Returned references | ms |
| --- | --- | --- | --- |
| memory_search | RELAYHEAD[walkthrough] checkpoint |  | 2.68 |
| memory_get_all | head page 1 |  | 0.067 |
| conversation_create | intake |  | 0.203 |
| knowledgebase_upload_document | contract.md |  | 0.703 |
| knowledgebase_document_status | contract.md |  | 0.15 |
| knowledgebase_upload_document | runbook.md |  | 0.391 |
| knowledgebase_document_status | runbook.md |  | 0.066 |
| artifact_put | walkthrough-packet-v1.json |  | 0.343 |
| memory_add | P01 · handoff_packet |  | 0.289 |
| memory_add | F01 · fact |  | 1.839 |
| memory_add | F02 · fact |  | 2.895 |
| memory_add | Q01 · open_question |  | 2.328 |
| memory_add | S01 · standard |  | 0.591 |
| conversation_add_message | intake |  | 1.166 |

### builder · aa8a0b8a-adee-434b-8b09-7288fd29a573

D01: Map order_ref to order_id for Market X v2. X01: repeating a 422 cannot add a field. Processed 4/12 deliveries. Review pending.

2026-12-26T18:27:50.055Z · 58.406 ms · 255 in / 30 out

| Operation | Target or query | Returned references | ms |
| --- | --- | --- | --- |
| context_search | walkthrough Market X webhook observation governing rules incident evidence earlier hypothesis replay safety | knowledge_base, Q01, F02, S01, F01, P01, memory, knowledge_base, [MX-R5], conversation | 5.523 |
| memory_search | RELAYHEAD[walkthrough] checkpoint | memory, Q01, F02, S01, F01 | 0.594 |
| memory_get_all | head page 1 |  | 0.231 |
| artifact_get | ledger v1 |  | 0.254 |
| conversation_create | builder |  | 2.209 |
| knowledgebase_search | MX-C2 order_ref version 2 MX-R1 retry only 5xx | [MX-R1], [MX-C2], [MX-R5], [MX-C3], [MX-R4], [MX-C4] | 0.225 |
| artifact_get | packet v1 |  | 0.381 |
| memory_add | F03 · fact |  | 0.752 |
| memory_add | X01 · dead_end |  | 0.725 |
| memory_add | D01 · decision |  | 1.133 |
| artifact_put | walkthrough-plan-v1.json |  | 0.374 |
| memory_promote | F03 |  | 0.808 |
| memory_add | E01 · decision |  | 3.44 |
| memory_add | E02 · decision |  | 1.049 |
| memory_add | E03 · decision |  | 0.671 |
| memory_add | E04 · decision |  | 2.11 |
| conversation_add_message | builder |  | 0.336 |

### reviewer · 90266ea6-8865-4584-b252-d562e799e3df

D01 · Why change the mapping?
Map order_ref to order_id for Market X v2
The gateway sent the order number as order_ref. The receiver looked for order_id and rejected it with HTTP 422. Sending the same message again cannot supply that missing field.
Alternative considered: Increase delivery retries / Accept a missing order reference
Evidence: F01 · F03 · MX-C2 · MX-R1 · X01 · L01
Synthetic review: approved. Resumed after 4 deliveries. V01 resolves Q01.

2026-12-26T18:27:50.795Z · 151.087 ms · 103 in / 90 out

| Operation | Target or query | Returned references | ms |
| --- | --- | --- | --- |
| context_search | RM[walkthrough/D01] decision why fix alternative checkpoint | D01, E03, memory, memory, E04, E02, E01, Q01, F02, X01 | 9.362 |
| memory_search | RELAYHEAD[walkthrough] checkpoint | memory, memory, Q01, F02, S01 | 1.671 |
| memory_get_all | head page 1 |  | 1.274 |
| artifact_get | ledger v2 |  | 0.451 |
| artifact_get | packet v1 |  | 5.231 |
| artifact_get | plan v1 |  | 3.047 |
| knowledgebase_search | RM[walkthrough/F03] verified observation | F03 | 1.205 |
| conversation_create | reviewer |  | 0.861 |
| memory_add | C01 · contradiction_flag |  | 1.963 |
| memory_add | E05 · decision |  | 0.41 |
| memory_add | E06 · decision |  | 3.042 |
| memory_add | E07 · decision |  | 2.323 |
| memory_add | E08 · decision |  | 5.266 |
| memory_add | E09 · decision |  | 2.725 |
| memory_add | E10 · decision |  | 1.19 |
| memory_add | E11 · decision |  | 2.139 |
| memory_add | E12 · decision |  | 1.43 |
| memory_add | V01 · verified_fix |  | 3.686 |
| memory_add | S02 · standard |  | 7.708 |
| memory_promote | V01 |  | 5.779 |
| artifact_put | walkthrough-plan-v2.json |  | 10.399 |
| conversation_add_message | reviewer |  | 2.468 |

## Artifact references

- Packet v1 `71cc8272546f03329cf02902d3825fd24267b39a424a531fdde65aeb4c0d2a8d`
- Plan v2 `46bc07192887befb42ccf37c2b1336261af2941ce7920d045b97ccec696c6971`
- Previous checkpoint `9b1a19703ac576172da8588ee8b5a38b31866fe5b228d1dff6ac0b03db8bd8eb`
