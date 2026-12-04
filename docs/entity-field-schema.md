# Entity field schema — draft

Status: **draft for review, no code changed.**

## Problem

`EntityPanel` renders the same fields for all 71+ subtypes (name, description,
tags, aliases, status, NATO rating, date, media). Only `location` has extra
fields. An IMEI, a hash, a suspect and a bank card all end up as free text in
`label` / `description`, so nothing is validated, searchable or dedupable.

## Goals

1. Each category (and optionally each subtype) declares its own typed fields.
2. One declarative source: the panel, validation, search, export and i18n all
   read it. No per-type JSX.
3. Additive: existing entities and saved cases keep working untouched.
4. Generic fields (status, rating, tags, notes, media) stay for everyone.

## Where it lives

`client/src/lib/entityFields.js` (new), next to `constants.jsx`. Pure data plus
two helpers, no React.

```js
export const FIELD_SCHEMA = {
  categories: { /* categoryId -> FieldDef[] */ },
  subtypes:   { /* subtypeId  -> FieldDef[] | { extend?: boolean, fields: FieldDef[], hide?: string[] } */ },
};

export function getFields(subtype)            // -> FieldDef[] (category base + subtype overrides, deduped by key)
export function validateField(def, value)     // -> { ok, normalized, errorKey? }
```

## FieldDef

```js
{
  key: 'imei',               // stored at metadata.props[key]; stable, never renamed
  kind: 'text',              // see "Kinds"
  labelKey: 'champ.imei',    // i18n key (fr/en/de), never a raw string
  placeholderKey: '...',     // optional
  group: 'identity',         // identity | technical | contact | legal | misc -> panel sub-heading
  identifier: true,          // the value that identifies the entity (see below)
  required: false,
  options: [{ id, labelKey }],   // select / multiselect only
  validate: 'imei',          // validator name, params object or array of them (see "Validation")
  normalize: 'digits',       // name of a normalizer in NORMALIZERS, optional
  sensitive: false,          // true -> masked in "redacted" exports only (never in the panel)
  redact: 'all',             // masking style, used only in Redacted exports: 'all' (••••) | 'last4' (•••• 1234) | 'first6last4' (cards); default 'all'
  searchable: true,          // indexed by the global search
  showIf: { key: 'kind', in: ['card'] },  // optional, simple conditional
}
```

### Kinds

`text`, `textarea`, `number`, `date`, `datetime`, `select`, `multiselect`,
`bool`, `url`, `email`, `phone`, `country`, `coords`, `money`, `entityRef`
(pick another entity, stored as id).

### The `identifier` field

At most one per subtype. It is the canonical value (the IMEI, the IBAN, the
plate…). Effects:

- **Label sync**: if the entity's `label` is empty or still equals the previous
  identifier value, it follows the identifier. Once the user edits the label by
  hand it stops following.
  **As built:** no flag is stored. The label follows while it is empty, still the type's default name, or equal to the identifier's previous value; any other label is treated as hand-written and left alone. Only editing the identifier in the panel triggers it (not imports or old cases).
- **Dedupe**: same subtype + same normalized identifier → "possible duplicate"
  hint, offer to merge or link as `same_as`.
- **Auto-link hints**: two entities of different types sharing an identifier
  (e.g. IMEI in a phone and in a `tech_imei`) are suggested as linked.

## Storage

Values go in `entity.metadata.props` (an object). No change to the server
schema: `metadata` is already free-form JSON.

```json
{
  "subtype": "tech_imei",
  "label": "356938035643809",
  "metadata": { "props": { "imei": "356938035643809", "tac_model": "iPhone 12" } }
}
```

Rules: unknown keys are preserved on save (forward compatible); removing a
field from the schema never deletes data; `metadata.props` absent = empty.
Related optional siblings: `props_raw` (pre-normalization input),
`props_overrides` (accepted despite invalid), `props_checks` (online lookup
results).

## Resolution order

`getFields(subtype)` = category fields, then subtype fields. A subtype entry
with the same `key` replaces the category one. `hide: [keys]` removes inherited
fields. This keeps the 28 social networks, 9 email providers and 12 wallets
cheap: one category definition, tiny overrides.

## UI

In the **Info** tab, one new section "Specifics" between *Identity* and
*Classification*, grouped by `group`. Inputs are driven by `kind`. Each field shows
its validation badge (see "Validation"). In the default `soft` mode an invalid
value is still saved, so a half-typed value is never lost, and the entity gets
a "needs review" mark.
Viewers get read-only. The existing `location` block becomes a normal schema
entry (`loc_*` fields) and is removed from the JSX.

## Draft definitions (examples; full list is the implementation task)

### person (all `person_*`)

| key | kind | notes |
|---|---|---|
| first_name, last_name | text | no `identifier`: a person has no single identifying value, the node label stays the name |
| birth_date | date | |
| birth_place | text | |
| nationality | country | |
| national_id | text | `sensitive`, `redact: 'last4'` |
| occupation | text | |
| `person_suspect`: offence, procedure_ref, custody_status (select) | | |
| `person_victim`: injury_summary, protection_measure (select) | | |
| `person_witness`: statement_date, protected (bool) | | |
| `person_officer`: service, rank, badge_no | | |
| `person_deceased`: death_date, death_place | | |
| `person_minor`: guardian (entityRef) | | |

### pseudo

`handle` (identifier), `platform`, `profile_url`, `first_seen`, `last_seen`.

### email (all `email_*`)

`address` (identifier, validate `email`, normalize `lowercase`), `domain`
(derived, read-only), `breached` (bool), `breach_sources` (text),
`recovery_address`. `email_custom`: + `mx_host`.

### phone

`number` (identifier, kind `phone`, normalize E.164), `country`, `carrier`,
`line_type` (select; not preset from the subtype in v1), `ported` (bool).
`phone_sim` / `phone_esim`: `iccid`, `imsi`, `pin_known`.
`iphone` / `android` / `tablet`: `imei`, `model`, `os_version`, `owner` (entityRef).

### social (one definition, 28 subtypes)

`handle` (identifier), `user_id` (numeric id, survives renames), `profile_url`,
`display_name`, `bio`, `followers`, `following`, `created_at`, `last_active`,
`verified` (bool), `private` (bool). Overrides: `telegram_channel` adds
`invite_link`, `members`; `whatsapp`/`signal` swap `handle` for a phone number;
`dating`/`marketplace` add `platform_name`.

### location

`address`, `lat`, `lng`, `precision_m`, `country`, `source`.
`loc_gps`: `lat`/`lng` are the identifier. `loc_what3words`: `words` (validate
`w3w`). `loc_pluscode`: `code`. `loc_building`: `floor`, `access_notes`.

### ip

`address` (identifier, validate `ipv4`/`ipv6` per subtype), `asn`, `isp`,
`country`, `reverse_dns`, `first_seen`, `last_seen`, `is_proxy` (bool).
`ip_range`: `cidr`. `ip_asn`: `asn`, `org_name`. `ip_port`: `port`, `protocol`,
`service`, `banner`.

### organization

`legal_name`, `registration_no` (SIREN/company no., identifier), `country`,
`founded`, `status` (active/dissolved), `address`, `website`, `industry`.
`org_shell`: `jurisdiction`, `nominee_director`. `org_criminal`: `known_names`,
`estimated_size`. `org_court`: `jurisdiction`, `chamber`.

### domain

`name` (identifier, validate `domain`), `registrar`, `created`, `expires`,
`nameservers`, `registrant`. `domain_dns`: `record_type` (select), `value`,
`ttl`. `domain_cert`: `issuer`, `not_before`, `not_after`, `fingerprint`.
`domain_onion`: `v3_address`.

### vehicle

`plate` (identifier, normalize uppercase / strip separators), `vin` (validate
VIN, 17 chars), `make`, `model`, `color`, `year`, `registered_country`,
`owner` (entityRef). `vehicle_boat`: `imo`/`mmsi`, `flag`. `vehicle_aircraft`:
`tail_number`, `icao_hex`.

### wallet

`address` (identifier), `chain`, `first_tx`, `last_tx`, `balance`,
`cluster_tag`, `exchange` (if known). `wallet_txhash`: `tx_hash`, `amount`,
`from`, `to`, `block_time`. `wallet_nft`: `contract`, `token_id`.

### document

`doc_number`, `issued_by`, `issued_on`, `expires_on`, `holder` (entityRef),
`authenticity` (select: genuine / suspect / forged / unknown).
`doc_passport`/`doc_id`: `country`, `mrz`. `doc_police_report`: `procedure_no`,
`service`. `doc_court_decision`: `case_no`, `court`, `decision_date`.
`doc_kbis`: `siren`, `extract_date`.

### event

`start_at`, `end_at`, `place` (entityRef or text), `participants`
(multi entityRef), `outcome`. `event_transaction`: `amount` (money), `from`,
`to`, `reference`. `event_call`: `direction`, `duration_s`, `from`, `to`.
`event_connection`: `ip`, `account`, `device`. `event_travel`: `origin`,
`destination`, `mode`, `carrier`, `ticket_ref`.

### media

`file_name`, `mime`, `size`, `sha256`, `captured_at`, `device`, `gps`
(coords), `duration_s` (audio/video), `exif_stripped` (bool).

### techid

`value` (identifier). `tech_mac`: validate `mac`, `vendor` (OUI lookup).
`tech_imei`: validate Luhn, `tac_model`. `tech_hash`: `algorithm` (select
md5/sha1/sha256/…, validate length), `file_name`. `tech_ssid`: `bssid`,
`security`, `location`. `tech_useragent`: `browser`, `os`, `device`.
`tech_apikey`: `service`, `scope`, `sensitive`. `tech_pgp`: `key_id`,
`uids`, `created`.

### financial

`fin_iban`: `iban` (identifier, validate mod-97, normalize no spaces),
(derived `country` / `bank_code` are not shown in v1). `fin_card`: `pan` (identifier, full number,
validate `cardPan`, normalize digits, `sensitive`, `redact: 'first6last4'`),
`cvv` is not a field, `network`, `issuer`, `expiry`, `holder`. `fin_bank`: `bank`, `account_no`,
`holder`, `opened`, `closed`. `fin_swift`: `bic` (validate 8/11). `fin_tax`:
`number`, `country`. `fin_wire`: `amount`, `currency`, `from`, `to`, `value_date`.

### evidence

Common: `exhibit_no` (identifier), `collected_at`, `collected_by`,
`location`, `custody_chain` (textarea), `lab_ref`, `status` (select:
collected / sent / analysed / reported). Per subtype: `evi_trace_adn`
(`profile_ref`, `match_confidence`), `evi_balistique` (`caliber`, `weapon_ref`),
`evi_lapi` (`plate`, `camera_id`, `seen_at`), `evi_telephonie` (`msisdn`,
`period_from`, `period_to`, `operator`), etc.

### custom

Free key/value rows, offered on **every** entity in a "Free fields" section (not only `custom_blank`) with an "Add a field" button.

**As built:** rows are stored as an ordered array in `metadata.custom_rows` (`[{ id, key, value, sensitive }]`), not under `props.custom.<slug>`: the key is free text that must be shown back as typed, may repeat, and keeps its order. Rows are never validated. Each row has a 🔒 toggle: a `sensitive` row is masked (`••••`) in the redacted export, and its value is scrubbed from free text like any other sensitive value. Rows are searched (the hit names the row's key) and exported after the schema fields under their own key. They are read-only for viewers, and the section is hidden for viewers when empty.

## Validation

### Contract

A validator is a pure function registered by name in `VALIDATORS`. A field
points to it with `validate: 'name'`, optionally with parameters
(`validate: { name: 'len', min: 8, max: 11 }`). Several can be chained
(`validate: ['digits', 'luhn']`); the first failure wins.

```js
// (rawValue, ctx) -> Result
// ctx = { field, entity, props, subtype }   // props lets a rule read sibling fields
type Result =
  | { state: 'valid',   value: normalized }
  | { state: 'invalid', value: normalized, errorKey: 'val.iban.checksum' }
  | { state: 'warning', value: normalized, errorKey: 'val.ip.private' }  // plausible but suspicious
  | { state: 'empty' }                                                    // nothing to check
```

- `normalize` runs first, then `validate` on the normalized value.
- Validators never throw; any internal error returns `invalid`.
- Every `errorKey` exists in fr/en/de (enforced by a test).
- `required` is checked separately and yields `invalid` with `val.required`.

### Per-field state

Each filled field has a computed state: `valid`, `invalid`, `warning`,
`unchecked` (no validator, or an online check not run). It is **derived, not
stored**, so it can never go stale. The panel shows a small badge next to the
input (green tick, red cross, amber triangle, grey dot) with the message on
hover. An entity gets a "needs review" mark when any field is `invalid`.

### Enforcement mode

Setting `validation.mode`, per case, default `soft`:

| mode | invalid value |
|---|---|
| `off` | no checks at all |
| `soft` (default) | saved, badge + message, entity marked "needs review" |
| `strict` | not saved until fixed or explicitly overridden ("keep anyway") |

An override is recorded in `metadata.props_overrides[key] = true`, so a
deliberately odd value (a malformed IBAN copied from a seized document) stops
being flagged and the audit trail shows it was a choice.

### Built-in validators

All offline, deterministic, unit-tested with valid and invalid samples.

| name | rule |
|---|---|
| `email` | one `@`, local part 1-64 chars, domain is a valid hostname with a dot; warning on a disposable-domain list match |
| `ipv4` | four 0-255 octets, no leading zeros; warning if private / loopback / reserved range |
| `ipv6` | RFC 5952 parse via the platform `URL`/`net` helper; warning on ULA / link-local |
| `cidr` | `ipv4`/`ipv6` plus prefix length 0-32 / 0-128 |
| `domain` | labels 1-63 chars, `[a-z0-9-]`, no leading/trailing hyphen, total at most 253, TLD alphabetic; punycode accepted |
| `onion` | v3: 56 base32 chars + `.onion` and version byte 3; the SHA3 checksum is not verified (no sync SHA3 in the browser). v2 (16 chars) is `invalid` with `val.onion.v2obsolete` |
| `url` | parses with `new URL`, scheme in http/https/ftp/tor |
| `mac` | 6 octets, separators `:` `-` `.` or none; warning if locally administered or multicast bit set |
| `imei` | 15 digits + Luhn; `imeisv` 16 digits without check digit |
| `iccid` | 18-20 digits + Luhn, starts with `89` |
| `iban` | country length table + mod-97 = 1 |
| `bic` | 8 or 11 chars, `AAAA CC LL (BBB)` pattern |
| `cardPan` | 12-19 digits + Luhn; network detected from the prefix; stored in full |
| `vin` | 17 chars, no I/O/Q, ISO 3779 check digit (position 9) verified for North American VINs, warning only elsewhere |
| `plate` | per `registered_country`: FR `AA-123-AA` (SIV) or legacy `123 ABC 45`, DE, UK, others fall back to `unchecked` |
| `phoneE164` | shape only: `+` then 8-15 digits, first digit not 0. Digits without `+` give a `warning` (country code missing). No per-country numbering plans (would need a libphonenumber-sized table) |
| `btc` | base58check (P2PKH/P2SH) or bech32/bech32m checksum |
| `eth` | `0x` + 40 hex. The EIP-55 mixed-case checksum is not verified (needs Keccak-256) |
| `sol` | base58, decodes to 32 bytes |
| `xmr` | 95 or 106 chars, base58 Monero alphabet, prefix `4` or `8` |
| `trx` | base58check, prefix `T`, 34 chars |
| `txhash` | hex length by chain (BTC 64, ETH `0x` + 64) |
| `hash` | length must match the chosen `algorithm` sibling (md5 32, sha1 40, sha256 64, sha512 128), hex only |
| `uuid` | RFC 4122 shape; used for advertising IDs (IDFA/GAID) |
| `ssid` | at most 32 bytes |
| `pgpFingerprint` | 40 hex (v4) or 64 hex (v5), spaces ignored |
| `what3words` | `word.word.word`, lowercase letters |
| `pluscode` | open location code alphabet and length rules |
| `coords` | lat in [-90, 90], lng in [-180, 180]; warning if exactly 0,0 |
| `country` | ISO 3166-1 alpha-2 from the bundled list |
| `date` | real calendar date; warning if in the future (except `expires_*`, `end_at`) |
| `range` | `start <= end` against a sibling field |
| `len` / `regex` / `numeric` | generic building blocks with params |

### Cross-field rules

Declared on the subtype, not on a single field:

```js
rules: [
  { id: 'date_order',  fields: ['birth_date', 'death_date'], check: 'before' },
  { id: 'hash_len',    fields: ['algorithm', 'value'],       check: 'hashLength' },
  { id: 'country_plate', fields: ['registered_country', 'plate'], check: 'plateForCountry' },
]
```

A rule failure is attached to the last field in `fields` and uses the same
result states.

### Optional online / lookup checks

Never run automatically, never blocking, and off by default because they send
data out of the case. Triggered by a "Check" button on the field; result is
cached in `metadata.props_checks[key] = { at, source, result }` and shown as
`valid` / `warning` with the source named. Candidates: OUI vendor for MAC, TAC
model for IMEI, BIN issuer for cards, WHOIS / RDAP for domains, ASN and geo for
IPs, chain explorer existence for wallets. Needs an explicit setting per case
because the value leaves the machine.

### Normalizers

Run before validation, pure, idempotent: `lowercase`, `trim`, `digits`,
`stripSpaces`, `uppercaseNoSep` (plates, IBAN, VIN), `e164` (phones),
`punycodeToUnicode` (display only), `hostnameFromUrl`. The original raw input
is kept in `metadata.props_raw[key]` when normalization changed it, so nothing
the analyst typed is lost.

### Tests

- One test file per validator group, each with at least 3 valid and 3 invalid
  samples (public test vectors: Luhn sample IMEIs, the IBAN registry
  examples, BTC genesis address, the EIP-55 spec samples).
- A schema test fails the build if a `validate` or `normalize` name is not in
  the registry, or an `errorKey` is missing in any language.

## i18n

Labels live in `i18n/{fr,en,de}.js` as `champ.<key>` and option labels as
`champ.<key>.<optionId>`. A test fails if a schema `labelKey` is missing from
any of the three languages.

## Search, export, graph

- Case search (the sidebar search box, new "In this case" list above the type palette) matches the name, description, notes, tags, aliases, address and **every schema field value**. There is no per-field `searchable` flag: all text fields are searched. Matching ignores case, accents and punctuation, so `+33 6 12 34 56 78` finds `+33612345678`. Results show which field matched; clicking one selects the entity, opens its panel and centers the canvas on it.
- Case export (JSON/CSV/report) adds a `props` column group and offers a
  **content mode** choice in the export dialog:
  - **Full** (default): every value as entered.
  - **Redacted**: fields marked `sensitive` are masked per their `redact`
    style (`all` -> `••••`, `last4` -> `•••• 1234`, `first6last4` ->
    `123456••••••3456`). Free rows are never redacted unless the
    user marks the row sensitive.
  The panel itself never masks anything, only the export does. A redacted
  export carries a visible "Redacted export" banner and lists how many values
  were masked, so a reader knows content was withheld. Masking is applied to
  the export copy only; the case data is untouched.

**As built (step 6).** The mode is a toggle in the ⚙️ menu ("Redact sensitive fields"), not a dialog; it applies to the PDF and JSON exports, whose labels then read "(redacted)".
- The PDF carries a red banner with the masked count and a note; the JSON carries `exportMode: "full"|"redacted"` and `redaction: {masked, note}`.
- Free text (name, description, notes, tags, aliases, address, history, comments, link labels, case title, timeline) is scrubbed only of the **exact** sensitive values (literal, case-insensitive, at least 6 characters). A value retyped with other spacing, a photo, an attached file, stickers and post-its are not detected.
- The full archive is never redacted: the archive item is disabled while the toggle is on.
- Both exports now list the type-specific fields ("Type-specific fields" in the PDF); the PDF no longer prints `props` as `[object Object]`.

- Initial `sensitive` set: `national_id`, `doc_number` on ID/passport, card
  `pan`, `iban`, bank `account_no`, `tax number`, `tech_apikey` values,
  `imsi`/`iccid`, wallet `seed` if ever added. Adjustable per subtype.
- Graph node tooltips show the identifier prop under the label.

### Duplicate and related hints

Computed on the fly from the loaded entities (`client/src/lib/entityIndex.js`), nothing is stored.

- A field is a **shared identity** when its validator is one of ip, email, phone, imei, iccid, iban, card, mac, wallet types, tx hash, hash, domain, url, onion, vin, plate, uuid, pgp, bic, what3words or plus code, or when it sets `match: '<type>'` explicitly (used for file hashes and LAPI plates). Equal values of the same type match across entity types: an IMEI on a phone and a technical IMEI, a MAC and a BSSID, a plate on a vehicle and on a LAPI read.
- Any other `identifier` field (a handle, a registration number) only matches inside the same subtype.
- Values are compared after the field's normalizers, ignoring case and punctuation, so `GB82 WEST...` equals `GB82WEST...`.
- An empty identifier falls back to the node label, so cases written before the schema still match.
- Same subtype: **possible duplicate**. Other subtype: **same value**. The panel lists up to five under the Specifics section with *Open* and *Link* buttons; *Link* creates a plain "related" link, and an existing link shows "Already linked". Viewers can open but not link.
- Merging two duplicates is not implemented.

## Migration

None required. Optional one-shot helper: for entities whose subtype has an
`identifier` and `props` is empty, offer "Copy label into <field>" per entity
(no silent bulk rewrite).

## As built (differences from the examples above)

The definitions live in `client/src/lib/entityFieldDefs.js`. Where they differ
from the draft tables:

- Keys that would clash across categories are prefixed: `ip_address`,
  `wallet_address`, `org_address`, `org_status`, `cert_issuer`,
  `recovery_email`. The email identifier is `email` (shared with PayPal).
- `event`: no `participants` field (links already express who took part);
  `from` / `to` are `from_party` / `to_party` entity references.
- `wallet`: no `seed` field. The chain is implied by the subtype, and asked
  for only on stablecoins and "other".
- Subtypes with no single identifying value have none: persons, bank accounts,
  loans, wires, events, diplomas, WHOIS records, location subtypes.
- `custom` has no schema fields; free key/value rows (see "custom") are available on every type.
- A retired subtype id (`phone_imei`, `fin_transaction`) resolves to the
  fields of its current id.
- Validators that only check shape are listed in "Built-in validators"; `ip`
  (v4 or v6) was added for event connections.

## Rollout plan (suggested commits)

1. `feat(entities): add field schema module with validators` + tests.
2. `feat(entities): render schema fields in the entity panel` (location moves to schema).
3. `feat(entities): schema for person, techid, phone, financial`.
4. `feat(entities): schema for remaining categories`.
5. `feat(entities): dedupe hints and search on identifier fields`.
6. `feat(export): include props in case export with full or redacted mode`.

## Open questions

1. Per-case custom fields defined once and reused across entities (as
   opposed to the free rows above)? Out of scope for v1.

## Decisions

- `label` follows the identifier field until the user edits it by hand.
- The panel never masks anything: national IDs, card numbers and the like are
  written and shown as entered.
- Export has two modes chosen at export time, **full** (default) and
  **redacted**. Redaction applies to `sensitive` fields only, in the export
  copy only, and is clearly labelled as redacted.
- Cards store the full number (`pan`). Only the CVV is deliberately not a
  field.
- Free key/value rows are available on every entity (see "custom").
- Default validation mode is `soft`. `off` and `strict` stay available per case.
- v1 is offline only. The "Optional online / lookup checks" section is
  deferred and not part of the rollout; `props_checks` is reserved but unused.
