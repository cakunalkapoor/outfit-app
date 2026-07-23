// timezone-country.js — Map the system IANA timezone to an ISO country code.
//
// More reliable for physical location than the system *locale* (a US-English Mac
// used in India reports locale US but timezone Asia/Kolkata). Used to auto-pick
// the Amazon storefront and the SerpApi Google Shopping country (`gl`) when the
// region setting is "auto". Dependency-free: a curated map covering every
// Amazon-supported country fully, plus common world zones. Unknown zones return
// null and the caller falls back to the locale country code.

// IANA timezone → ISO 3166-1 alpha-2. Includes a few legacy aliases that some
// systems still report (e.g. Asia/Calcutta, Europe/Kiev).
const TIMEZONE_TO_COUNTRY = {
  // United States
  'America/New_York': 'US', 'America/Detroit': 'US', 'America/Kentucky/Louisville': 'US',
  'America/Indiana/Indianapolis': 'US', 'America/Chicago': 'US', 'America/Denver': 'US',
  'America/Phoenix': 'US', 'America/Los_Angeles': 'US', 'America/Boise': 'US',
  'America/Anchorage': 'US', 'America/Adak': 'US', 'America/Juneau': 'US',
  'Pacific/Honolulu': 'US',
  // India
  'Asia/Kolkata': 'IN', 'Asia/Calcutta': 'IN',
  // Canada
  'America/Toronto': 'CA', 'America/Montreal': 'CA', 'America/Vancouver': 'CA',
  'America/Edmonton': 'CA', 'America/Winnipeg': 'CA', 'America/Halifax': 'CA',
  'America/St_Johns': 'CA', 'America/Regina': 'CA', 'America/Moncton': 'CA',
  // United Kingdom
  'Europe/London': 'GB',
  // Germany
  'Europe/Berlin': 'DE', 'Europe/Busingen': 'DE',
  // France
  'Europe/Paris': 'FR',
  // Japan
  'Asia/Tokyo': 'JP',
  // Australia
  'Australia/Sydney': 'AU', 'Australia/Melbourne': 'AU', 'Australia/Brisbane': 'AU',
  'Australia/Perth': 'AU', 'Australia/Adelaide': 'AU', 'Australia/Hobart': 'AU',
  'Australia/Darwin': 'AU',
  // Italy / Spain / Netherlands
  'Europe/Rome': 'IT',
  'Europe/Madrid': 'ES', 'Atlantic/Canary': 'ES',
  'Europe/Amsterdam': 'NL',
  // Brazil
  'America/Sao_Paulo': 'BR', 'America/Bahia': 'BR', 'America/Fortaleza': 'BR',
  'America/Recife': 'BR', 'America/Manaus': 'BR', 'America/Belem': 'BR',
  'America/Cuiaba': 'BR',
  // Mexico
  'America/Mexico_City': 'MX', 'America/Monterrey': 'MX', 'America/Tijuana': 'MX',
  'America/Cancun': 'MX', 'America/Merida': 'MX', 'America/Chihuahua': 'MX',
  // Gulf / SE Asia (Amazon)
  'Asia/Dubai': 'AE', 'Asia/Singapore': 'SG', 'Asia/Riyadh': 'SA',
  // Nordics / Europe (Amazon)
  'Europe/Stockholm': 'SE', 'Europe/Warsaw': 'PL', 'Europe/Istanbul': 'TR',

  // ---- Common non-Amazon zones (still useful for SerpApi `gl`) ----
  'Asia/Shanghai': 'CN', 'Asia/Chongqing': 'CN', 'Asia/Hong_Kong': 'HK',
  'Asia/Taipei': 'TW', 'Asia/Seoul': 'KR', 'Asia/Jakarta': 'ID',
  'Asia/Bangkok': 'TH', 'Asia/Kuala_Lumpur': 'MY', 'Asia/Manila': 'PH',
  'Asia/Ho_Chi_Minh': 'VN', 'Asia/Saigon': 'VN', 'Asia/Karachi': 'PK',
  'Asia/Dhaka': 'BD', 'Asia/Colombo': 'LK', 'Asia/Kathmandu': 'NP',
  'Asia/Jerusalem': 'IL', 'Asia/Tehran': 'IR', 'Asia/Baghdad': 'IQ',
  'Asia/Qatar': 'QA', 'Asia/Kuwait': 'KW', 'Asia/Beirut': 'LB',
  'Europe/Moscow': 'RU', 'Asia/Yekaterinburg': 'RU', 'Asia/Novosibirsk': 'RU',
  'Europe/Dublin': 'IE', 'Europe/Lisbon': 'PT', 'Europe/Brussels': 'BE',
  'Europe/Zurich': 'CH', 'Europe/Vienna': 'AT', 'Europe/Oslo': 'NO',
  'Europe/Copenhagen': 'DK', 'Europe/Helsinki': 'FI', 'Europe/Athens': 'GR',
  'Europe/Prague': 'CZ', 'Europe/Budapest': 'HU', 'Europe/Bucharest': 'RO',
  'Europe/Kyiv': 'UA', 'Europe/Kiev': 'UA', 'Europe/Sofia': 'BG',
  'Europe/Zagreb': 'HR', 'Europe/Belgrade': 'RS',
  'Africa/Johannesburg': 'ZA', 'Africa/Cairo': 'EG', 'Africa/Lagos': 'NG',
  'Africa/Nairobi': 'KE', 'Africa/Casablanca': 'MA', 'Africa/Accra': 'GH',
  'Pacific/Auckland': 'NZ',
  'America/Argentina/Buenos_Aires': 'AR', 'America/Santiago': 'CL',
  'America/Bogota': 'CO', 'America/Lima': 'PE', 'America/Caracas': 'VE',
  'America/Guayaquil': 'EC', 'America/Montevideo': 'UY', 'America/Panama': 'PA',
};

/** Resolve an IANA timezone to an ISO country code, or null if unknown. */
function countryFromTimezone(tz) {
  if (!tz || typeof tz !== 'string') return null;
  return TIMEZONE_TO_COUNTRY[tz] || null;
}

/** The system IANA timezone (e.g. "Asia/Kolkata"), or null if undeterminable. */
function detectTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch (_e) {
    return null;
  }
}

/** Convenience: country code derived from the system timezone, or null. */
function detectCountry() {
  return countryFromTimezone(detectTimezone());
}

module.exports = {
  TIMEZONE_TO_COUNTRY,
  countryFromTimezone,
  detectTimezone,
  detectCountry,
};
