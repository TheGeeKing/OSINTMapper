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
const f = (key, kind, extra = {}) => ({ key, kind, labelKey: 'champ.' + key, ...extra });
const choice = (key, ids, extra = {}) => f(key, 'select', { options: ids.map(id => ({ id, labelKey: `champ.${key}.${id}` })), ...extra });
const plain = (key, ids, extra = {}) => f(key, 'select', { options: ids.map(id => ({ id })), ...extra });

// The one value that identifies the entity (the IMEI, the plate...).
const id = (key, kind, extra = {}) => f(key, kind, { identifier: true, ...extra });

const DEVICE = [
  f('imei', 'text', { normalize: 'digits', validate: 'imei' }),
  f('model', 'text'),
  f('os_version', 'text'),
  f('owner', 'entityRef'),
];

export const FIELD_SCHEMA = {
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
  },
};
