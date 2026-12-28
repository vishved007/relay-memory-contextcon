# Market X · recovery guide (synthetic) · revision 3

[MX-R1] Retry only 5xx responses with the same event ID. A 422 is a permanent schema rejection. Repeating the identical payload leaves the required field missing. Never treat a delivery retry as a second payment.

[MX-R2] Reject malformed or missing references and invalid amounts before changing an order. Payment amounts must exactly match the order in integer minor units. Keep the original event for review. Reject ambiguous references, including two different values in one message.

[MX-R3] A repeated accepted event ID with the same fields is a no-op. A changed payload with that ID is a conflict. A settled order cannot be settled twice, even under a new event ID. Review any mismatches. A rejected message must not consume the event ID.

[MX-R4] Keep unknown orders, markets, versions and payment types out of automatic settlement. Route non-settled statuses for review. Do not change order state while the payment is pending.

[MX-R5] Roll back by disabling the adapter for Market X. Keep rejected events in quarantine until an analyst checks the replay. This exercise writes only to a simulated order book. Any release, refund, manual settlement or production replay requires a separate operational approval.
