/**
 * Field definitions per category and subtype. Pure data: the engine that
 * resolves and checks them is entityFields.js, the format is described in
 * docs/entity-field-schema.md.
 *
 * Labels live in the dictionaries as `champ.<key>`, option labels as
 * `champ.<key>.<optionId>`. A field key therefore means the same thing
 * everywhere it appears (`holder`, `country`, ...), and its label is written
 * once. Options without `labelKey` show their id (brand names, algorithms).
 */
import type { FieldDef, FieldKind, FieldSchema } from './entityTypes.ts';

const f = (key: string, kind: FieldKind, extra: Partial<FieldDef> = {}): FieldDef => ({ key, kind, labelKey: 'champ.' + key, ...extra });
const choice = (key: string, ids: string[], extra: Partial<FieldDef> = {}) => f(key, 'select', { options: ids.map((id) => ({ id, labelKey: `champ.${key}.${id}` })), ...extra });
const plain = (key: string, ids: string[], extra: Partial<FieldDef> = {}) => f(key, 'select', { options: ids.map((id) => ({ id })), ...extra });

// The one value that identifies the entity (the IMEI, the plate...).
const id = (key: string, kind: FieldKind, extra: Partial<FieldDef> = {}) => f(key, kind, { identifier: true, ...extra });

const DEVICE = [
  f('imei', 'text', { normalize: 'digits', validate: 'imei' }),
  f('model', 'text'),
  f('os_version', 'text'),
  f('owner', 'entityRef'),
];

export const FIELD_SCHEMA: FieldSchema = {
  categories: {
    // ── Person ───────────────────────────────────────────────────────────
    person: [
      f('first_name', 'text'),
      f('last_name', 'text'),
      f('birth_date', 'date', { validate: 'date' }),
      f('birth_place', 'text'),
      f('nationality', 'country', { normalize: ['trim', 'uppercaseNoSep'], validate: 'country', placeholder: 'FR' }),
      f('national_id', 'text', { sensitive: true, redact: 'last4' }),
      f('occupation', 'text'),
    ],

    // ── Phone ────────────────────────────────────────────────────────────
    phone: [
      id('number', 'phone', { normalize: 'e164', validate: 'phoneE164', placeholder: '+33612345678' }),
      f('country', 'country', { normalize: ['trim', 'uppercaseNoSep'], validate: 'country', placeholder: 'FR' }),
      f('carrier', 'text'),
      choice('line_type', ['mobile', 'landline', 'voip', 'prepaid']),
      f('ported', 'bool'),
    ],

    // ── Technical identifiers ────────────────────────────────────────────
    techid: {
      fields: [id('value', 'text', { normalize: 'trim' })],
      rules: [{ id: 'hash_len', fields: ['algorithm', 'value'], check: 'hashLength' }],
    },

    // ── Financial ────────────────────────────────────────────────────────
    financial: [
      f('holder', 'entityRef'),
    ],

    // ── Alias / handle ───────────────────────────────────────────────────
    pseudo: {
      fields: [
        id('handle', 'text', { normalize: 'trim' }),
        f('platform', 'text'),
        f('profile_url', 'url', { normalize: 'trim', validate: 'url' }),
        f('first_seen', 'date', { validate: 'date' }),
        f('last_seen', 'date', { validate: 'date' }),
      ],
      rules: [{ id: 'seen_span', fields: ['first_seen', 'last_seen'], check: 'before' }],
    },

    // ── Email ────────────────────────────────────────────────────────────
    email: [
      id('email', 'email', { normalize: ['trim', 'lowercase'], validate: 'email' }),
      f('breached', 'bool'),
      f('breach_sources', 'text'),
      f('recovery_email', 'email', { normalize: ['trim', 'lowercase'], validate: 'email' }),
    ],

    // ── Social networks (28 subtypes share this) ─────────────────────────
    social: {
      fields: [
        id('handle', 'text', { normalize: 'trim' }),
        f('user_id', 'text', { normalize: 'trim' }),
        f('profile_url', 'url', { normalize: 'trim', validate: 'url' }),
        f('display_name', 'text'),
        f('bio', 'textarea'),
        f('followers', 'number', { validate: { name: 'numeric', min: 0 } }),
        f('following', 'number', { validate: { name: 'numeric', min: 0 } }),
        f('created', 'date', { validate: 'date' }),
        f('last_active', 'date', { validate: 'date' }),
        f('verified', 'bool'),
        f('private', 'bool'),
      ],
      rules: [{ id: 'activity', fields: ['created', 'last_active'], check: 'before' }],
    },

    // ── IP ───────────────────────────────────────────────────────────────
    ip: {
      fields: [
        id('ip_address', 'text', { normalize: 'trim', match: 'ip' }),
        f('asn', 'text', { normalize: 'uppercaseNoSep', validate: { name: 'regex', pattern: '^(AS)?\\d{1,10}$' }, placeholder: 'AS15169' }),
        f('isp', 'text'),
        f('country', 'country', { normalize: ['trim', 'uppercaseNoSep'], validate: 'country', placeholder: 'FR' }),
        f('reverse_dns', 'text', { normalize: 'hostnameFromUrl', validate: 'domain' }),
        f('first_seen', 'date', { validate: 'date' }),
        f('last_seen', 'date', { validate: 'date' }),
        f('is_proxy', 'bool'),
      ],
      rules: [{ id: 'seen_span', fields: ['first_seen', 'last_seen'], check: 'before' }],
    },

    // ── Organization ─────────────────────────────────────────────────────
    organization: [
      f('legal_name', 'text'),
      id('registration_no', 'text', { normalize: 'trim' }),
      f('country', 'country', { normalize: ['trim', 'uppercaseNoSep'], validate: 'country', placeholder: 'FR' }),
      f('founded', 'date', { validate: 'date' }),
      choice('org_status', ['active', 'dissolved', 'unknown']),
      f('org_address', 'text'),
      f('website', 'url', { normalize: 'trim', validate: 'url' }),
      f('industry', 'text'),
    ],

    // ── Domain / URL ─────────────────────────────────────────────────────
    domain: [
      id('name', 'text', { normalize: 'hostnameFromUrl', validate: 'domain', placeholder: 'example.com' }),
    ],

    // ── Vehicle ──────────────────────────────────────────────────────────
    vehicle: [
      id('plate', 'text', { normalize: 'uppercaseNoSep', validate: 'plate' }),
      f('vin', 'text', { normalize: 'uppercaseNoSep', validate: 'vin' }),
      f('make', 'text'),
      f('model', 'text'),
      f('color', 'text'),
      f('year', 'number', { validate: { name: 'numeric', min: 1885, max: 2100 } }),
      f('registered_country', 'country', { normalize: ['trim', 'uppercaseNoSep'], validate: 'country', placeholder: 'FR' }),
      f('owner', 'entityRef'),
    ],

    // ── Crypto wallet ────────────────────────────────────────────────────
    wallet: [
      id('wallet_address', 'text', { normalize: 'trim' }),
      f('first_tx', 'date', { validate: 'date' }),
      f('last_tx', 'date', { validate: 'date' }),
      f('balance', 'text'),
      f('cluster_tag', 'text'),
      f('exchange', 'text'),
    ],

    // ── Document ─────────────────────────────────────────────────────────
    document: {
      fields: [
        id('doc_number', 'text', { normalize: 'trim' }),
        f('issued_by', 'text'),
        f('issued_on', 'date', { validate: 'date' }),
        f('expires_on', 'date', { validate: { name: 'date', allowFuture: true } }),
        f('holder', 'entityRef'),
        choice('authenticity', ['genuine', 'suspect', 'forged', 'unknown']),
      ],
      rules: [{ id: 'validity', fields: ['issued_on', 'expires_on'], check: 'before' }],
    },

    // ── Event ────────────────────────────────────────────────────────────
    event: {
      fields: [
        f('start_at', 'datetime', { validate: { name: 'date', allowFuture: true } }),
        f('end_at', 'datetime', { validate: { name: 'date', allowFuture: true } }),
        f('place', 'text'),
        f('outcome', 'textarea'),
      ],
      rules: [{ id: 'event_span', fields: ['start_at', 'end_at'], check: 'before' }],
    },

    // ── Media ────────────────────────────────────────────────────────────
    media: [
      f('file_name', 'text'),
      f('mime', 'text', { normalize: ['trim', 'lowercase'], validate: { name: 'regex', pattern: '^[a-z0-9.+-]+/[a-z0-9.+-]+$' }, placeholder: 'image/jpeg' }),
      f('size_bytes', 'number', { validate: { name: 'numeric', min: 0 } }),
      id('sha256', 'text', { match: 'hash', normalize: ['trim', 'lowercase'], validate: { name: 'regex', pattern: '^[0-9a-f]{64}$' } }),
      f('captured_at', 'datetime', { validate: 'date' }),
      f('device', 'text'),
      f('gps', 'text', { labelKey: 'panneau.champ.gps', placeholder: '43.1833, 5.7166', validate: 'coords' }),
    ],

    // ── Evidence ─────────────────────────────────────────────────────────
    evidence: [
      id('exhibit_no', 'text', { normalize: 'trim' }),
      f('collected_at', 'datetime', { validate: 'date' }),
      f('collected_by', 'text'),
      f('collection_place', 'text'),
      choice('evidence_status', ['collected', 'sent', 'analysed', 'reported']),
      f('lab_ref', 'text'),
      f('custody_chain', 'textarea'),
    ],

    location: {
      sectionKey: 'panneau.section.localisation',
      sectionIcon: '📍',
      fields: [
        { key: 'gps', kind: 'coords', storage: 'metadata', labelKey: 'panneau.champ.gps', placeholder: '43.1833, 5.7166', validate: 'coords' },
        { key: 'lat', kind: 'text', storage: 'metadata', labelKey: 'panneau.champ.latitude', placeholder: '48.8566', validate: 'lat', half: true },
        { key: 'lng', kind: 'text', storage: 'metadata', labelKey: 'panneau.champ.longitude', placeholder: '2.3522', validate: 'lng', half: true },
        { key: 'address', kind: 'text', storage: 'metadata', labelKey: 'panneau.champ.adresse', placeholderKey: 'panneau.ph.adresse', action: 'geocode' },
      ],
    },
  },

  subtypes: {
    // ── Person roles ─────────────────────────────────────────────────────
    person_suspect: [
      f('offence', 'text'),
      f('procedure_ref', 'text'),
      choice('custody_status', ['none', 'custody', 'remanded', 'released', 'wanted']),
    ],
    person_victim: [
      f('injury_summary', 'textarea'),
      choice('protection_measure', ['none', 'shelter', 'escort', 'anonymity']),
    ],
    person_witness: [
      f('statement_date', 'date', { validate: 'date' }),
      f('protected', 'bool'),
    ],
    person_officer: [
      f('service', 'text'),
      f('rank', 'text'),
      f('badge_no', 'text'),
    ],
    person_deceased: {
      fields: [
        f('death_date', 'date', { validate: 'date' }),
        f('death_place', 'text'),
      ],
      rules: [{ id: 'life_span', fields: ['birth_date', 'death_date'], check: 'before' }],
    },
    person_minor: [
      f('guardian', 'entityRef'),
    ],

    // ── Phone variants ───────────────────────────────────────────────────
    phone_sim: [
      f('iccid', 'text', { normalize: 'digits', validate: 'iccid' }),
      f('imsi', 'text', { normalize: 'digits', validate: { name: 'regex', pattern: '^\\d{14,15}$' }, sensitive: true, redact: 'last4' }),
      f('pin_known', 'bool'),
    ],
    phone_esim: [
      f('iccid', 'text', { normalize: 'digits', validate: 'iccid' }),
      f('imsi', 'text', { normalize: 'digits', validate: { name: 'regex', pattern: '^\\d{14,15}$' }, sensitive: true, redact: 'last4' }),
    ],
    phone_iphone: DEVICE,
    phone_android: DEVICE,
    phone_tablet: DEVICE,

    // ── Technical identifiers ────────────────────────────────────────────
    tech_mac: [
      id('value', 'text', { normalize: 'trim', validate: 'mac', placeholder: '00:1A:2B:3C:4D:5E' }),
      f('vendor', 'text'),
    ],
    tech_imei: [
      id('value', 'text', { normalize: 'digits', validate: 'imei', placeholder: '356938035643809' }),
      f('tac_model', 'text'),
    ],
    tech_serial: [
      f('manufacturer', 'text'),
      f('model', 'text'),
    ],
    tech_hash: [
      id('value', 'text', { normalize: ['trim', 'lowercase'], validate: 'hash' }),
      plain('algorithm', ['md5', 'sha1', 'sha256', 'sha512']),
      f('file_name', 'text'),
    ],
    tech_ssid: [
      id('value', 'text', { validate: 'ssid' }),
      f('bssid', 'text', { normalize: 'trim', validate: 'mac' }),
      plain('security', ['open', 'wep', 'wpa', 'wpa2', 'wpa3']),
      f('location', 'text'),
    ],
    tech_useragent: [
      id('value', 'textarea'),
      f('browser', 'text'),
      f('os', 'text'),
      f('device', 'text'),
    ],
    tech_adid: [
      id('value', 'text', { normalize: ['trim', 'lowercase'], validate: 'uuid' }),
      plain('platform', ['IDFA', 'GAID']),
    ],
    tech_cookie: [
      id('value', 'textarea'),
      f('domain', 'text', { normalize: 'hostnameFromUrl', validate: 'domain' }),
      f('expires', 'date', { validate: { name: 'date', allowFuture: true } }),
    ],
    tech_apikey: [
      id('value', 'text', { sensitive: true, redact: 'all' }),
      f('service', 'text'),
      f('scope', 'text'),
    ],
    tech_pgp: [
      id('value', 'text', { normalize: ['stripSpaces'], validate: 'pgpFingerprint' }),
      f('key_id', 'text'),
      f('uids', 'textarea'),
      f('created', 'date', { validate: 'date' }),
    ],

    // ── Financial ────────────────────────────────────────────────────────
    fin_iban: [
      id('iban', 'text', { normalize: ['stripSpaces', 'uppercaseNoSep'], validate: 'iban', sensitive: true, redact: 'last4', placeholder: 'FR76 3000 6000 0112 3456 7890 189' }),
      f('bank', 'text'),
    ],
    fin_card: [
      id('pan', 'text', { normalize: 'digits', validate: 'cardPan', sensitive: true, redact: 'first6last4' }),
      plain('network', ['Visa', 'Mastercard', 'American Express', 'CB', 'Discover', 'UnionPay', 'Maestro']),
      f('issuer', 'text'),
      f('expiry', 'text', { placeholder: 'MM/YY', validate: { name: 'regex', pattern: '^(0[1-9]|1[0-2])\\/?\\d{2}$' } }),
    ],
    fin_bank: {
      fields: [
        f('bank', 'text'),
        f('account_no', 'text', { sensitive: true, redact: 'last4' }),
        f('opened', 'date', { validate: 'date' }),
        f('closed', 'date', { validate: 'date' }),
      ],
      rules: [{ id: 'open_close', fields: ['opened', 'closed'], check: 'before' }],
    },
    fin_swift: [
      id('bic', 'text', { normalize: 'uppercaseNoSep', validate: 'bic', placeholder: 'BNPAFRPP' }),
    ],
    fin_tax: [
      id('tax_number', 'text', { sensitive: true, redact: 'last4' }),
      f('country', 'country', { normalize: ['trim', 'uppercaseNoSep'], validate: 'country', placeholder: 'FR' }),
    ],
    fin_paypal: [
      id('email', 'email', { normalize: ['trim', 'lowercase'], validate: 'email' }),
    ],
    fin_crypto_exchange: [
      f('platform', 'text'),
      id('account_id', 'text'),
    ],
    fin_wire: [
      f('amount', 'number', { validate: { name: 'numeric', min: 0 } }),
      f('currency', 'text', { normalize: 'uppercaseNoSep', validate: { name: 'regex', pattern: '^[A-Z]{3}$' }, placeholder: 'EUR' }),
      f('from_party', 'entityRef'),
      f('to_party', 'entityRef'),
      f('value_date', 'date', { validate: { name: 'date', allowFuture: true } }),
      f('reference', 'text'),
    ],
    fin_loan: {
      fields: [
        f('lender', 'text'),
        f('amount', 'number', { validate: { name: 'numeric', min: 0 } }),
        f('currency', 'text', { normalize: 'uppercaseNoSep', validate: { name: 'regex', pattern: '^[A-Z]{3}$' }, placeholder: 'EUR' }),
        f('start_date', 'date', { validate: 'date' }),
        f('end_date', 'date', { validate: { name: 'date', allowFuture: true } }),
      ],
      rules: [{ id: 'loan_span', fields: ['start_date', 'end_date'], check: 'before' }],
    },

    // ── Email ────────────────────────────────────────────────────────────
    email_custom: [
      f('mx_host', 'text', { normalize: 'hostnameFromUrl', validate: 'domain' }),
    ],

    // ── Social ───────────────────────────────────────────────────────────
    telegram_channel: [
      f('invite_link', 'url', { normalize: 'trim', validate: 'url' }),
      f('members', 'number', { validate: { name: 'numeric', min: 0 } }),
    ],
    whatsapp: {
      fields: [id('number', 'phone', { normalize: 'e164', validate: 'phoneE164', placeholder: '+33612345678' })],
      hide: ['handle'],
    },
    signal: {
      fields: [id('number', 'phone', { normalize: 'e164', validate: 'phoneE164', placeholder: '+33612345678' })],
      hide: ['handle'],
    },
    dating: [f('platform', 'text')],
    marketplace: [f('platform', 'text')],
    other_social: [f('platform', 'text')],

    // ── IP ───────────────────────────────────────────────────────────────
    ip_v4: [id('ip_address', 'text', { normalize: 'trim', validate: 'ipv4', placeholder: '203.0.113.9' })],
    ip_v6: [id('ip_address', 'text', { normalize: 'trim', validate: 'ipv6', placeholder: '2001:db8::1' })],
    ip_range: {
      fields: [id('cidr', 'text', { normalize: 'trim', validate: 'cidr', placeholder: '203.0.113.0/24' })],
      hide: ['ip_address'],
    },
    ip_asn: {
      fields: [
        id('asn', 'text', { normalize: 'uppercaseNoSep', validate: { name: 'regex', pattern: '^(AS)?\\d{1,10}$' }, placeholder: 'AS15169' }),
        f('org_name', 'text'),
      ],
      hide: ['ip_address'],
    },
    ip_vpn: [f('service', 'text')],
    ip_port: [
      f('port', 'number', { validate: { name: 'numeric', min: 1, max: 65535 } }),
      plain('protocol', ['tcp', 'udp']),
      f('service', 'text'),
      f('banner', 'textarea'),
    ],

    // ── Organization ─────────────────────────────────────────────────────
    org_shell: [
      f('jurisdiction', 'text'),
      f('nominee_director', 'text'),
    ],
    org_criminal: [
      f('known_names', 'textarea'),
      f('estimated_size', 'number', { validate: { name: 'numeric', min: 0 } }),
    ],
    org_court: [
      f('jurisdiction', 'text'),
      f('chamber', 'text'),
    ],

    // ── Domain / URL ─────────────────────────────────────────────────────
    domain_site: {
      fields: [
        id('url', 'url', { normalize: 'trim', validate: 'url', placeholder: 'https://example.com/page' }),
        f('title', 'text'),
        f('server', 'text'),
      ],
      hide: ['name'],
    },
    domain_name: [
      f('registrar', 'text'),
      f('created', 'date', { validate: 'date' }),
      f('expires', 'date', { validate: { name: 'date', allowFuture: true } }),
      f('nameservers', 'textarea'),
      f('registrant', 'text'),
    ],
    domain_subdomain: [
      f('parent_domain', 'text', { normalize: 'hostnameFromUrl', validate: 'domain' }),
    ],
    domain_onion: {
      fields: [
        id('onion_address', 'text', { normalize: ['trim', 'lowercase'], validate: 'onion' }),
        f('title', 'text'),
      ],
      hide: ['name'],
    },
    domain_dns: [
      plain('record_type', ['A', 'AAAA', 'MX', 'TXT', 'NS', 'CNAME', 'SOA', 'PTR']),
      f('record_value', 'text'),
      f('ttl', 'number', { validate: { name: 'numeric', min: 0 } }),
    ],
    domain_whois: {
      fields: [
        f('registrant', 'text'),
        f('registrant_email', 'email', { normalize: ['trim', 'lowercase'], validate: 'email' }),
        f('created', 'date', { validate: 'date' }),
        f('expires', 'date', { validate: { name: 'date', allowFuture: true } }),
      ],
    },
    domain_cert: {
      fields: [
        f('cert_issuer', 'text'),
        f('not_before', 'date', { validate: 'date' }),
        f('not_after', 'date', { validate: { name: 'date', allowFuture: true } }),
        f('fingerprint', 'text', { normalize: ['stripSpaces', 'lowercase'], validate: { name: 'regex', pattern: '^([0-9a-f]{2}:?){19,31}[0-9a-f]{2}$' } }),
      ],
      rules: [{ id: 'cert_span', fields: ['not_before', 'not_after'], check: 'before' }],
    },
    domain_hosting: [
      f('provider', 'text'),
      f('country', 'country', { normalize: ['trim', 'uppercaseNoSep'], validate: 'country', placeholder: 'FR' }),
    ],
    domain_shortener: {
      fields: [
        id('short_url', 'url', { normalize: 'trim', validate: 'url' }),
        f('target_url', 'url', { normalize: 'trim', validate: 'url' }),
      ],
      hide: ['name'],
    },

    // ── Vehicle ──────────────────────────────────────────────────────────
    vehicle_vin: [
      f('plate', 'text', { normalize: 'uppercaseNoSep', validate: 'plate' }),
      id('vin', 'text', { normalize: 'uppercaseNoSep', validate: 'vin' }),
    ],
    vehicle_boat: [
      f('imo', 'text', { normalize: 'trim' }),
      f('mmsi', 'text', { normalize: 'digits', validate: { name: 'regex', pattern: '^\\d{9}$' } }),
      f('flag', 'country', { normalize: ['trim', 'uppercaseNoSep'], validate: 'country', placeholder: 'FR' }),
    ],
    vehicle_aircraft: [
      f('tail_number', 'text', { normalize: 'uppercaseNoSep' }),
      f('icao_hex', 'text', { normalize: ['trim', 'lowercase'], validate: { name: 'regex', pattern: '^[0-9a-f]{6}$' } }),
    ],
    vehicle_bicycle: [f('frame_number', 'text', { normalize: 'trim' })],

    // ── Crypto wallet ────────────────────────────────────────────────────
    wallet_btc: [id('wallet_address', 'text', { normalize: 'trim', validate: 'btc' })],
    wallet_eth: [id('wallet_address', 'text', { normalize: 'trim', validate: 'eth' })],
    wallet_bnb: [id('wallet_address', 'text', { normalize: 'trim', validate: 'eth' })],
    wallet_sol: [id('wallet_address', 'text', { normalize: 'trim', validate: 'sol' })],
    wallet_xmr: [id('wallet_address', 'text', { normalize: 'trim', validate: 'xmr' })],
    wallet_trx: [id('wallet_address', 'text', { normalize: 'trim', validate: 'trx' })],
    wallet_usdt: [plain('chain', ['Ethereum', 'Tron', 'Solana', 'BNB Chain', 'Polygon'])],
    wallet_other: [f('chain', 'text')],
    wallet_nft: [
      f('contract', 'text', { normalize: 'trim', validate: 'eth' }),
      f('token_id', 'text', { normalize: 'trim' }),
    ],
    wallet_txhash: {
      fields: [
        id('tx_hash', 'text', { normalize: 'trim', validate: 'txhash' }),
        f('amount', 'number', { validate: { name: 'numeric', min: 0 } }),
        f('from_address', 'text', { normalize: 'trim' }),
        f('to_address', 'text', { normalize: 'trim' }),
        f('block_time', 'datetime', { validate: 'date' }),
      ],
      hide: ['wallet_address', 'first_tx', 'last_tx', 'balance', 'cluster_tag', 'exchange'],
    },

    // ── Document ─────────────────────────────────────────────────────────
    doc_id: [
      id('doc_number', 'text', { normalize: 'trim', sensitive: true, redact: 'last4' }),
      f('country', 'country', { normalize: ['trim', 'uppercaseNoSep'], validate: 'country', placeholder: 'FR' }),
      f('mrz', 'textarea'),
    ],
    doc_passport: [
      id('doc_number', 'text', { normalize: 'trim', sensitive: true, redact: 'last4' }),
      f('country', 'country', { normalize: ['trim', 'uppercaseNoSep'], validate: 'country', placeholder: 'FR' }),
      f('mrz', 'textarea'),
    ],
    doc_invoice: [
      f('amount', 'number', { validate: { name: 'numeric', min: 0 } }),
      f('currency', 'text', { normalize: 'uppercaseNoSep', validate: { name: 'regex', pattern: '^[A-Z]{3}$' }, placeholder: 'EUR' }),
    ],
    doc_contract: [
      f('parties', 'textarea'),
      f('signed_on', 'date', { validate: 'date' }),
    ],
    doc_police_report: [
      f('procedure_no', 'text', { normalize: 'trim' }),
      f('service', 'text'),
    ],
    doc_court_decision: [
      f('case_no', 'text', { normalize: 'trim' }),
      f('court', 'text'),
      f('decision_date', 'date', { validate: 'date' }),
    ],
    doc_diploma: [
      f('institution', 'text'),
      f('degree', 'text'),
    ],
    doc_kbis: [
      f('siren', 'text', { normalize: 'digits', validate: { name: 'regex', pattern: '^\\d{9}$' } }),
      f('extract_date', 'date', { validate: 'date' }),
    ],

    // ── Event ────────────────────────────────────────────────────────────
    event_incident: [choice('severity', ['low', 'medium', 'high', 'critical'])],
    event_transaction: [
      f('amount', 'number', { validate: { name: 'numeric', min: 0 } }),
      f('currency', 'text', { normalize: 'uppercaseNoSep', validate: { name: 'regex', pattern: '^[A-Z]{3}$' }, placeholder: 'EUR' }),
      f('from_party', 'entityRef'),
      f('to_party', 'entityRef'),
      f('reference', 'text'),
    ],
    event_call: [
      choice('direction', ['incoming', 'outgoing', 'missed']),
      f('duration_s', 'number', { validate: { name: 'numeric', min: 0 } }),
      f('from_party', 'entityRef'),
      f('to_party', 'entityRef'),
    ],
    event_connection: [
      f('ip', 'text', { normalize: 'trim', validate: 'ip' }),
      f('account', 'text'),
      f('device', 'text'),
    ],
    event_travel: [
      f('origin', 'text'),
      f('destination', 'text'),
      choice('mode', ['plane', 'train', 'car', 'boat', 'bus', 'other']),
      f('transporter', 'text'),
      f('ticket_ref', 'text'),
    ],
    event_arrest: [
      f('procedure_ref', 'text'),
      f('offence', 'text'),
      f('service', 'text'),
    ],
    event_hearing: [
      f('court', 'text'),
      f('case_no', 'text', { normalize: 'trim' }),
    ],
    event_sighting: [
      f('sighted', 'entityRef'),
      f('source', 'text'),
    ],

    // ── Media ────────────────────────────────────────────────────────────
    media_video: [
      f('duration_s', 'number', { validate: { name: 'numeric', min: 0 } }),
      f('exif_stripped', 'bool'),
    ],
    media_audio: [f('duration_s', 'number', { validate: { name: 'numeric', min: 0 } })],
    media_image: [f('exif_stripped', 'bool')],

    // ── Evidence ─────────────────────────────────────────────────────────
    evi_trace_adn: [
      f('profile_ref', 'text'),
      f('match_confidence', 'number', { validate: { name: 'numeric', min: 0, max: 100 } }),
    ],
    evi_balistique: [
      f('caliber', 'text'),
      f('weapon_ref', 'text'),
    ],
    evi_video_surv: [
      f('camera_id', 'text'),
      f('period_from', 'datetime', { validate: 'date' }),
      f('period_to', 'datetime', { validate: 'date' }),
    ],
    evi_telephonie: {
      fields: [
        f('number', 'phone', { normalize: 'e164', validate: 'phoneE164', placeholder: '+33612345678' }),
        f('carrier', 'text'),
        f('period_from', 'date', { validate: 'date' }),
        f('period_to', 'date', { validate: 'date' }),
      ],
      rules: [{ id: 'period', fields: ['period_from', 'period_to'], check: 'before' }],
    },
    evi_numerique: [
      f('device', 'text'),
      f('extraction_tool', 'text'),
      f('sha256', 'text', { match: 'hash', normalize: ['trim', 'lowercase'], validate: { name: 'regex', pattern: '^[0-9a-f]{64}$' } }),
    ],
    evi_temoignage: [
      f('witness', 'entityRef'),
      f('statement_date', 'date', { validate: 'date' }),
    ],
    evi_photo_scene: [f('photographer', 'text')],
    evi_objet: [f('seizure_no', 'text', { normalize: 'trim' })],
    evi_audio: [f('duration_s', 'number', { validate: { name: 'numeric', min: 0 } })],
    evi_lapi: [
      f('plate', 'text', { match: 'plate', normalize: 'uppercaseNoSep' }),
      f('camera_id', 'text'),
      f('seen_at', 'datetime', { validate: 'date' }),
    ],
    evi_toxico: [
      f('substance', 'text'),
      f('result', 'text'),
    ],

    // ── Location extras ──────────────────────────────────────────────────
    loc_what3words: [id('words', 'text', { normalize: ['trim', 'lowercase'], validate: 'what3words', placeholder: 'filled.count.soap' })],
    loc_pluscode: [id('code', 'text', { normalize: 'trim', validate: 'pluscode', placeholder: '8FW4V75V+8Q' })],
    loc_building: [
      f('floor', 'text'),
      f('access_notes', 'textarea'),
    ],
  },
};
