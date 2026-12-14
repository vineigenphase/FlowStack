# Data Processing Agreement (template)

> **DRAFT, NOT LEGAL ADVICE.** Written from the product's facts (SECURITY-BUILD §6) for the owner's lawyer to finish.
> Anything in [square brackets] is still to be filled in or decided. Facts about what we hold, how long and where come
> from `docs/security/data-inventory.md` and `docs/security/sub-processors.md`: if they change, change this too.

Between **[Customer legal name]** ("the Customer", controller) and **[FlowStack company name, number, address]**
("FlowStack", processor), forming part of the FlowStack terms of service.

## 1. Subject matter and duration

FlowStack processes Customer Personal Data only to provide FlowStack to the Customer, for as long as the Customer uses
it, and then deletes it as in section 9.

## 2. Nature and purpose

| | |
|---|---|
| Purpose | Read the Customer's Xero organisation (read-only), find finance work done by hand, suggest apps, and check them after install |
| Processing | Collection from Xero's API, storage, calculation of summaries and flags, display to the Customer's users, deletion |
| Categories of data subjects | The Customer's staff who use FlowStack; people named in the Customer's Xero records (suppliers who are sole traders, contacts) |
| Categories of personal data | Users: name, email, Xero user id, job title. Xero: organisation details, account names, report totals and monthly supplier totals, which can include supplier names that are individuals' names. FlowStack does not store individual transactions |
| Special category data | None intended. The Customer should not put special category data in account or supplier names |

## 3. FlowStack's obligations

FlowStack will:

1. process Customer Personal Data only on the Customer's documented instructions (these terms, and settings the
   Customer chooses in the product), and tell the Customer if it thinks an instruction breaks data protection law;
2. never sell it, use it for advertising, or use Xero data to train or improve AI or machine-learning models;
3. make sure everyone who can reach it is bound by confidentiality;
4. keep the security measures in Annex 2;
5. use sub-processors only as in section 5;
6. help the Customer answer requests from data subjects (the product has "Download my data" and "Delete my account and
   data" in Settings), and with security, breach notification, impact assessments and consultation with the ICO;
7. delete or return Customer Personal Data at the end, as in section 9;
8. give the Customer the information needed to show compliance, and allow audits as in section 8.

## 4. Personal data breaches

FlowStack will tell the Customer without undue delay, and in any case within **[24/48] hours**, after becoming aware of
a personal data breach affecting Customer Personal Data, with what it knows then and updates as it learns more
(`docs/security/incident-response.md`).

## 5. Sub-processors

The Customer gives general authorisation for the sub-processors listed at `/privacy#processors`. FlowStack will give
**30 days'** notice before adding or replacing one; the Customer may object on reasonable data protection grounds, and
if the parties can't resolve it, end the agreement without penalty. FlowStack will put data protection terms in each
sub-processor contract that are no less protective than these, and remains liable for its sub-processors.

## 6. International transfers

Customer Personal Data is stored in the UK (London). Where a sub-processor outside the UK can reach it, the transfer is
covered by the UK International Data Transfer Addendum to the EU Standard Contractual Clauses, or the UK Extension to
the EU-US Data Privacy Framework, as listed for each sub-processor.

## 7. The Customer's obligations

The Customer confirms it is allowed to connect the Xero organisation and to have FlowStack process its data, and that
it has told its staff about FlowStack.

## 8. Audits

FlowStack will answer reasonable written security questionnaires and provide [summary security documentation /
certifications when held]. On-site audits: [once a year, 30 days' notice, at the Customer's cost, subject to
confidentiality: to be decided].

## 9. Deletion at the end

When the Customer disconnects Xero or deletes its account, FlowStack deletes the Customer's data within 24 hours (if
Xero ends access instead, after a 30-day grace period so a fault doesn't lose the Customer's answers). Database backups
roll over within 6 hours. The security audit log keeps pseudonymous ids (no emails) for 13 months. On request, before
deletion, FlowStack provides the export from Settings.

## 10. Liability and order of precedence

[Liability as in the terms of service. If this agreement and the terms conflict on data protection, this agreement
wins.]

## Annex 1: sub-processors

See `/privacy#processors` (generated list: `docs/security/sub-processors.md`).

## Annex 2: security measures

- Read-only Xero scopes; FlowStack never writes to the ledger.
- Xero tokens encrypted at rest (libsodium secretbox), keys held outside the database and rotatable.
- Each business's data kept apart by Postgres row-level security; every query scoped to one business.
- TLS for every connection; HSTS; strict Content Security Policy.
- Server-side sessions with idle and absolute expiry, sign out everywhere, re-authentication for admin.
- Rate limiting and CSRF protection on every write.
- Tamper-evident (hash-chained) audit log of security events, kept at least 13 months; alerts on unusual sign-in
  failures and token errors.
- Dependency audit, licence policy, static analysis and secret scanning on every change.
- Data minimised: no individual transactions stored; IP addresses stored only as a keyed hash.
- Incident response plan with named owners.
