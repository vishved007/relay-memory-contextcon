# Market X · payment webhook (synthetic) · revision 2

[MX-C2] Version 2 uses order_ref. Version 1 uses order_id. Map the v2 order_ref to the internal order_id only for Market X. Both fields may appear during migration, but must agree. Never guess a reference from the amount. A version without its own required field is invalid.

[MX-C3] The required fields are event_id, market, version, type, status, amount_minor and the version-specific order reference. A payment.capture with status settled can mark one existing order paid. amount_minor is a positive safe integer. Pass it through without another currency conversion. This fixture is denominated in one currency.

[MX-C4] No real webhook, transaction, account, authentication material, personal data or customer record is used. The test boundary begins after delivery. Signature and transport verification are outside this synthetic contract.
