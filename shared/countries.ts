export interface CountryEntry {
  code: string;
  name: string;
  pattern:
    | 'h2'
    | 'h3'
    | 'v3'
    | 'den'
    | 'swe'
    | 'jpn'
    | 'kor'
    | 'chn'
    | 'tpe'
    | 'ind'
    | 'mas'
    | 'sgp'
    | 'tha'
    | 'gbr'
    | 'usa'
    | 'can'
    | 'aus'
    | 'bra'
    | 'vnm'
    | 'phl'
    | 'tur'
    | 'sui'
    | 'int';
  c1: string;
  c2: string;
  c3?: string;
}

export const COUNTRIES: CountryEntry[] = [
  { code: 'IDN', name: 'Indonesia', pattern: 'h2', c1: '#ce1126', c2: '#ffffff' },
  { code: 'MAS', name: 'Malaysia', pattern: 'mas', c1: '#cc0001', c2: '#ffffff', c3: '#010066' },
  { code: 'DEN', name: 'Denmark', pattern: 'den', c1: '#c8102e', c2: '#ffffff' },
  { code: 'JPN', name: 'Japan', pattern: 'jpn', c1: '#ffffff', c2: '#bc002d' },
  { code: 'CHN', name: 'China', pattern: 'chn', c1: '#de2910', c2: '#ffde00' },
  { code: 'KOR', name: 'South Korea', pattern: 'kor', c1: '#ffffff', c2: '#cd2e3a', c3: '#0047a0' },
  { code: 'IND', name: 'India', pattern: 'ind', c1: '#ff9933', c2: '#ffffff', c3: '#138808' },
  { code: 'THA', name: 'Thailand', pattern: 'tha', c1: '#a51931', c2: '#ffffff', c3: '#2d2a4a' },
  { code: 'SGP', name: 'Singapore', pattern: 'sgp', c1: '#ef3340', c2: '#ffffff' },
  { code: 'TPE', name: 'Chinese Taipei', pattern: 'tpe', c1: '#fe0000', c2: '#000095', c3: '#ffffff' },
  { code: 'HKG', name: 'Hong Kong', pattern: 'h2', c1: '#de2910', c2: '#ffffff' },
  { code: 'VNM', name: 'Vietnam', pattern: 'vnm', c1: '#da251d', c2: '#ffff00' },
  { code: 'PHL', name: 'Philippines', pattern: 'phl', c1: '#0038a8', c2: '#ce1126', c3: '#fcd116' },
  { code: 'GBR', name: 'United Kingdom', pattern: 'gbr', c1: '#012169', c2: '#ffffff', c3: '#c8102e' },
  { code: 'USA', name: 'United States', pattern: 'usa', c1: '#b22234', c2: '#ffffff', c3: '#3c3b6e' },
  { code: 'CAN', name: 'Canada', pattern: 'can', c1: '#ff0000', c2: '#ffffff' },
  { code: 'FRA', name: 'France', pattern: 'v3', c1: '#0055a4', c2: '#ffffff', c3: '#ef4135' },
  { code: 'GER', name: 'Germany', pattern: 'h3', c1: '#000000', c2: '#dd0000', c3: '#ffce00' },
  { code: 'ESP', name: 'Spain', pattern: 'h3', c1: '#aa151b', c2: '#f1bf00', c3: '#aa151b' },
  { code: 'NED', name: 'Netherlands', pattern: 'h3', c1: '#ae1c28', c2: '#ffffff', c3: '#21468b' },
  { code: 'SWE', name: 'Sweden', pattern: 'swe', c1: '#006aa7', c2: '#fecc00' },
  { code: 'SUI', name: 'Switzerland', pattern: 'sui', c1: '#d52b1e', c2: '#ffffff' },
  { code: 'ITA', name: 'Italy', pattern: 'v3', c1: '#009246', c2: '#ffffff', c3: '#ce2b37' },
  { code: 'POL', name: 'Poland', pattern: 'h2', c1: '#ffffff', c2: '#dc143c' },
  { code: 'AUS', name: 'Australia', pattern: 'aus', c1: '#00008b', c2: '#ffffff', c3: '#ff0000' },
  { code: 'NZL', name: 'New Zealand', pattern: 'aus', c1: '#00247d', c2: '#ffffff', c3: '#cc142b' },
  { code: 'BRA', name: 'Brazil', pattern: 'bra', c1: '#009c3b', c2: '#ffdf00', c3: '#002776' },
  { code: 'ARG', name: 'Argentina', pattern: 'h3', c1: '#74acdf', c2: '#ffffff', c3: '#74acdf' },
  { code: 'MEX', name: 'Mexico', pattern: 'v3', c1: '#006847', c2: '#ffffff', c3: '#ce1126' },
  { code: 'COL', name: 'Colombia', pattern: 'h3', c1: '#fcd116', c2: '#003893', c3: '#ce1126' },
  { code: 'TUR', name: 'Turkey', pattern: 'tur', c1: '#e30a17', c2: '#ffffff' },
  { code: 'UAE', name: 'United Arab Emirates', pattern: 'h3', c1: '#00732f', c2: '#ffffff', c3: '#000000' },
  { code: 'KSA', name: 'Saudi Arabia', pattern: 'h2', c1: '#006c35', c2: '#ffffff' },
  { code: 'ZAF', name: 'South Africa', pattern: 'h3', c1: '#e03c31', c2: '#007749', c3: '#001489' },
  { code: 'NGA', name: 'Nigeria', pattern: 'v3', c1: '#008751', c2: '#ffffff', c3: '#008751' },
  { code: 'INT', name: 'International', pattern: 'int', c1: '#00b98a', c2: '#111827', c3: '#eab308' },
];

export function getCountryByCode(code?: string): CountryEntry {
  const upper = (code || 'INT').trim().toUpperCase();
  return COUNTRIES.find((c) => c.code === upper) ?? COUNTRIES[COUNTRIES.length - 1];
}

export function isValidCountryCode(code?: string): boolean {
  if (!code) return false;
  const upper = code.trim().toUpperCase();
  return COUNTRIES.some((c) => c.code === upper);
}

/**
 * Renders a crisp 24x16 vector SVG flag for any country in the catalog.
 */
export function renderCountryFlagSvg(code?: string, className = 'sb-flag-svg'): string {
  const c = getCountryByCode(code);
  const w = 24;
  const h = 16;
  let inner = '';

  switch (c.pattern) {
    case 'h2':
      inner = `<rect width="${w}" height="8" fill="${c.c1}"/><rect y="8" width="${w}" height="8" fill="${c.c2}"/>`;
      break;
    case 'h3':
      inner = `<rect width="${w}" height="5.4" fill="${c.c1}"/><rect y="5.4" width="${w}" height="5.2" fill="${c.c2}"/><rect y="10.6" width="${w}" height="5.4" fill="${c.c3 ?? c.c1}"/>`;
      break;
    case 'v3':
      inner = `<rect width="8" height="${h}" fill="${c.c1}"/><rect x="8" width="8" height="${h}" fill="${c.c2}"/><rect x="16" width="8" height="${h}" fill="${c.c3 ?? c.c1}"/>`;
      break;
    case 'den':
    case 'swe':
      inner = `<rect width="${w}" height="${h}" fill="${c.c1}"/><rect x="7" width="3.2" height="${h}" fill="${c.c2}"/><rect y="6.4" width="${w}" height="3.2" fill="${c.c2}"/>`;
      break;
    case 'jpn':
      inner = `<rect width="${w}" height="${h}" fill="${c.c1}"/><circle cx="12" cy="8" r="4.3" fill="${c.c2}"/>`;
      break;
    case 'kor':
      inner = `<rect width="${w}" height="${h}" fill="#ffffff"/><circle cx="12" cy="8" r="4.2" fill="${c.c2}"/><path d="M7.8 8 A4.2 4.2 0 0 0 16.2 8 A2.1 2.1 0 0 0 12 8 A2.1 2.1 0 0 1 7.8 8 Z" fill="${c.c3}"/>`;
      break;
    case 'chn':
      inner = `<rect width="${w}" height="${h}" fill="${c.c1}"/><polygon points="5,2.5 5.9,5.2 3.6,3.5 6.4,3.5 4.1,5.2" fill="${c.c2}"/><circle cx="8.5" cy="2.5" r="0.7" fill="${c.c2}"/><circle cx="9.6" cy="4.2" r="0.7" fill="${c.c2}"/><circle cx="9.4" cy="6.1" r="0.7" fill="${c.c2}"/><circle cx="8" cy="7.4" r="0.7" fill="${c.c2}"/>`;
      break;
    case 'tpe':
      inner = `<rect width="${w}" height="${h}" fill="${c.c1}"/><rect width="12" height="8.5" fill="${c.c2}"/><circle cx="6" cy="4.25" r="2.2" fill="#ffffff"/>`;
      break;
    case 'ind':
      inner = `<rect width="${w}" height="5.4" fill="${c.c1}"/><rect y="5.4" width="${w}" height="5.2" fill="${c.c2}"/><rect y="10.6" width="${w}" height="5.4" fill="${c.c3}"/><circle cx="12" cy="8" r="2.0" fill="none" stroke="#000080" stroke-width="0.9"/>`;
      break;
    case 'mas':
      inner = `<rect width="${w}" height="${h}" fill="#ffffff"/><rect y="0" width="${w}" height="2.3" fill="${c.c1}"/><rect y="4.6" width="${w}" height="2.3" fill="${c.c1}"/><rect y="9.2" width="${w}" height="2.3" fill="${c.c1}"/><rect y="13.7" width="${w}" height="2.3" fill="${c.c1}"/><rect width="11.5" height="8.8" fill="${c.c3}"/><circle cx="5.2" cy="4.4" r="2.4" fill="#ffcc00"/><circle cx="6.2" cy="4.4" r="2.0" fill="${c.c3}"/>`;
      break;
    case 'sgp':
      inner = `<rect width="${w}" height="8" fill="${c.c1}"/><rect y="8" width="${w}" height="8" fill="${c.c2}"/><circle cx="5.5" cy="4" r="2.4" fill="#ffffff"/><circle cx="6.5" cy="4" r="2.0" fill="${c.c1}"/>`;
      break;
    case 'tha':
      inner = `<rect width="${w}" height="${h}" fill="${c.c1}"/><rect y="2.8" width="${w}" height="10.4" fill="${c.c2}"/><rect y="5.2" width="${w}" height="5.6" fill="${c.c3}"/>`;
      break;
    case 'gbr':
      inner = `<rect width="${w}" height="${h}" fill="${c.c1}"/><path d="M0 0L24 16M24 0L0 16" stroke="#ffffff" stroke-width="3"/><path d="M0 0L24 16M24 0L0 16" stroke="${c.c3}" stroke-width="1.3"/><rect x="10" width="4" height="${h}" fill="#ffffff"/><rect y="6" width="${w}" height="4" fill="#ffffff"/><rect x="10.8" width="2.4" height="${h}" fill="${c.c3}"/><rect y="6.8" width="${w}" height="2.4" fill="${c.c3}"/>`;
      break;
    case 'usa':
      inner = `<rect width="${w}" height="${h}" fill="#ffffff"/><rect y="0" width="${w}" height="2.4" fill="${c.c1}"/><rect y="4.6" width="${w}" height="2.4" fill="${c.c1}"/><rect y="9.2" width="${w}" height="2.4" fill="${c.c1}"/><rect y="13.6" width="${w}" height="2.4" fill="${c.c1}"/><rect width="11" height="8.8" fill="${c.c3}"/><circle cx="3" cy="2.6" r="0.7" fill="#fff"/><circle cx="6" cy="2.6" r="0.7" fill="#fff"/><circle cx="9" cy="2.6" r="0.7" fill="#fff"/><circle cx="4.5" cy="5.5" r="0.7" fill="#fff"/><circle cx="7.5" cy="5.5" r="0.7" fill="#fff"/>`;
      break;
    case 'can':
      inner = `<rect width="6" height="${h}" fill="${c.c1}"/><rect x="6" width="12" height="${h}" fill="${c.c2}"/><rect x="18" width="6" height="${h}" fill="${c.c1}"/><path d="M12 3.5L13.2 7L15.5 6.5L13.8 9L14.5 11.5H12.5V13H11.5V11.5H9.5L10.2 9L8.5 6.5L10.8 7Z" fill="${c.c1}"/>`;
      break;
    case 'aus':
      inner = `<rect width="${w}" height="${h}" fill="${c.c1}"/><rect width="11" height="8" fill="#012169"/><rect x="4.5" width="2" height="8" fill="#fff"/><rect y="3" width="11" height="2" fill="#fff"/><rect x="4.9" width="1.2" height="8" fill="${c.c3}"/><rect y="3.4" width="11" height="1.2" fill="${c.c3}"/><circle cx="18" cy="4.5" r="1" fill="#fff"/><circle cx="20" cy="8.5" r="0.9" fill="#fff"/><circle cx="17" cy="11.5" r="1.1" fill="#fff"/>`;
      break;
    case 'bra':
      inner = `<rect width="${w}" height="${h}" fill="${c.c1}"/><polygon points="12,2 21,8 12,14 3,8" fill="${c.c2}"/><circle cx="12" cy="8" r="3" fill="${c.c3}"/>`;
      break;
    case 'vnm':
      inner = `<rect width="${w}" height="${h}" fill="${c.c1}"/><polygon points="12,3.5 13.4,7.4 17.5,7.4 14.2,9.8 15.4,13.6 12,11.2 8.6,13.6 9.8,9.8 6.5,7.4 10.6,7.4" fill="${c.c2}"/>`;
      break;
    case 'phl':
      inner = `<rect width="${w}" height="8" fill="${c.c1}"/><rect y="8" width="${w}" height="8" fill="${c.c2}"/><polygon points="0,0 10.5,8 0,16" fill="#ffffff"/><circle cx="4" cy="8" r="2.1" fill="${c.c3}"/>`;
      break;
    case 'tur':
      inner = `<rect width="${w}" height="${h}" fill="${c.c1}"/><circle cx="10" cy="8" r="3.6" fill="#ffffff"/><circle cx="11.2" cy="8" r="2.9" fill="${c.c1}"/><polygon points="15.2,6.4 16,8.2 14.4,7.2 16.4,7.2 14.8,8.2" fill="#ffffff"/>`;
      break;
    case 'sui':
      inner = `<rect width="${w}" height="${h}" fill="${c.c1}"/><rect x="10.2" y="3.5" width="3.6" height="9" fill="#ffffff"/><rect x="7.5" y="6.2" width="9" height="3.6" fill="#ffffff"/>`;
      break;
    default:
      inner = `<rect width="${w}" height="5.4" fill="${c.c1}"/><rect y="5.4" width="${w}" height="5.2" fill="${c.c2}"/><rect y="10.6" width="${w}" height="5.4" fill="${c.c3 ?? '#eab308'}"/><circle cx="12" cy="8" r="2.1" fill="none" stroke="#ffffff" stroke-width="0.95" opacity="0.92"/><circle cx="12" cy="8" r="0.8" fill="#ffffff"/>`;
      break;
  }

  return `<svg class="${className}" viewBox="0 0 24 16" aria-hidden="true">${inner}</svg>`;
}

/**
 * Draws a crisp national flag directly onto a 2D Canvas (used for 3D player shirt jersey decals).
 */
export function drawCountryFlagCanvas(
  ctx: CanvasRenderingContext2D,
  code: string | undefined,
  x: number,
  y: number,
  w: number,
  h: number
): void {
  const c = getCountryByCode(code);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();

  if (c.pattern === 'h2') {
    ctx.fillStyle = c.c1;
    ctx.fillRect(x, y, w, h * 0.5);
    ctx.fillStyle = c.c2;
    ctx.fillRect(x, y + h * 0.5, w, h * 0.5);
  } else if (c.pattern === 'h3') {
    ctx.fillStyle = c.c1;
    ctx.fillRect(x, y, w, h / 3 + 0.5);
    ctx.fillStyle = c.c2;
    ctx.fillRect(x, y + h / 3, w, h / 3 + 0.5);
    ctx.fillStyle = c.c3 ?? c.c1;
    ctx.fillRect(x, y + (h * 2) / 3, w, h / 3 + 0.5);
  } else if (c.pattern === 'v3') {
    ctx.fillStyle = c.c1;
    ctx.fillRect(x, y, w / 3 + 0.5, h);
    ctx.fillStyle = c.c2;
    ctx.fillRect(x + w / 3, y, w / 3 + 0.5, h);
    ctx.fillStyle = c.c3 ?? c.c1;
    ctx.fillRect(x + (w * 2) / 3, y, w / 3 + 0.5, h);
  } else if (c.pattern === 'den' || c.pattern === 'swe') {
    ctx.fillStyle = c.c1;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = c.c2;
    ctx.fillRect(x + w * 0.29, y, w * 0.13, h);
    ctx.fillRect(x, y + h * 0.4, w, h * 0.2);
  } else if (c.pattern === 'jpn') {
    ctx.fillStyle = c.c1;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = c.c2;
    ctx.beginPath();
    ctx.arc(x + w * 0.5, y + h * 0.5, h * 0.28, 0, Math.PI * 2);
    ctx.fill();
  } else if (c.pattern === 'kor') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = c.c2;
    ctx.beginPath();
    ctx.arc(x + w * 0.5, y + h * 0.5, h * 0.27, Math.PI, 0);
    ctx.fill();
    ctx.fillStyle = c.c3 ?? '#0047a0';
    ctx.beginPath();
    ctx.arc(x + w * 0.5, y + h * 0.5, h * 0.27, 0, Math.PI);
    ctx.fill();
  } else if (c.pattern === 'chn' || c.pattern === 'vnm') {
    ctx.fillStyle = c.c1;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = c.c2;
    const sx = c.pattern === 'chn' ? x + w * 0.22 : x + w * 0.5;
    const sy = c.pattern === 'chn' ? y + h * 0.28 : y + h * 0.5;
    const sr = c.pattern === 'chn' ? h * 0.15 : h * 0.26;
    ctx.beginPath();
    ctx.arc(sx, sy, sr, 0, Math.PI * 2);
    ctx.fill();
  } else if (c.pattern === 'ind') {
    ctx.fillStyle = c.c1;
    ctx.fillRect(x, y, w, h / 3);
    ctx.fillStyle = c.c2;
    ctx.fillRect(x, y + h / 3, w, h / 3);
    ctx.fillStyle = c.c3 ?? '#138808';
    ctx.fillRect(x, y + (h * 2) / 3, w, h / 3);
    ctx.strokeStyle = '#000080';
    ctx.lineWidth = Math.max(1.5, h * 0.06);
    ctx.beginPath();
    ctx.arc(x + w * 0.5, y + h * 0.5, h * 0.12, 0, Math.PI * 2);
    ctx.stroke();
  } else if (c.pattern === 'mas') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = c.c1;
    for (let s = 0; s < 4; s++) {
      ctx.fillRect(x, y + (s * h) / 4, w, h / 7);
    }
    ctx.fillStyle = c.c3 ?? '#010066';
    ctx.fillRect(x, y, w * 0.48, h * 0.55);
    ctx.fillStyle = '#ffcc00';
    ctx.beginPath();
    ctx.arc(x + w * 0.22, y + h * 0.27, h * 0.16, 0, Math.PI * 2);
    ctx.fill();
  } else if (c.pattern === 'sgp' || c.pattern === 'tur') {
    ctx.fillStyle = c.c1;
    ctx.fillRect(x, y, w, h);
    if (c.pattern === 'sgp') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(x, y + h * 0.5, w, h * 0.5);
    }
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(x + w * (c.pattern === 'sgp' ? 0.24 : 0.42), y + h * (c.pattern === 'sgp' ? 0.25 : 0.5), h * 0.18, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = c.c1;
    ctx.beginPath();
    ctx.arc(x + w * (c.pattern === 'sgp' ? 0.28 : 0.47), y + h * (c.pattern === 'sgp' ? 0.25 : 0.5), h * 0.14, 0, Math.PI * 2);
    ctx.fill();
  } else if (c.pattern === 'tha') {
    ctx.fillStyle = c.c1;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = c.c2;
    ctx.fillRect(x, y + h * 0.18, w, h * 0.64);
    ctx.fillStyle = c.c3 ?? '#2d2a4a';
    ctx.fillRect(x, y + h * 0.33, w, h * 0.34);
  } else if (c.pattern === 'gbr' || c.pattern === 'aus') {
    ctx.fillStyle = c.c1;
    ctx.fillRect(x, y, w, h);
    const cw = c.pattern === 'aus' ? w * 0.48 : w;
    const ch = c.pattern === 'aus' ? h * 0.52 : h;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = ch * 0.18;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + cw, y + ch);
    ctx.moveTo(x + cw, y);
    ctx.lineTo(x, y + ch);
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x + cw * 0.41, y, cw * 0.18, ch);
    ctx.fillRect(x, y + ch * 0.38, cw, ch * 0.24);
    ctx.fillStyle = c.c3 ?? '#c8102e';
    ctx.fillRect(x + cw * 0.44, y, cw * 0.12, ch);
    ctx.fillRect(x, y + ch * 0.42, cw, ch * 0.16);
  } else if (c.pattern === 'usa') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = c.c1;
    for (let s = 0; s < 4; s++) {
      ctx.fillRect(x, y + (s * h) / 4, w, h / 7);
    }
    ctx.fillStyle = c.c3 ?? '#3c3b6e';
    ctx.fillRect(x, y, w * 0.46, h * 0.55);
  } else if (c.pattern === 'can') {
    ctx.fillStyle = c.c1;
    ctx.fillRect(x, y, w * 0.25, h);
    ctx.fillRect(x + w * 0.75, y, w * 0.25, h);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x + w * 0.25, y, w * 0.5, h);
    ctx.fillStyle = c.c1;
    ctx.fillRect(x + w * 0.42, y + h * 0.28, w * 0.16, h * 0.44);
  } else if (c.pattern === 'bra') {
    ctx.fillStyle = c.c1;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = c.c2;
    ctx.beginPath();
    ctx.moveTo(x + w * 0.5, y + h * 0.14);
    ctx.lineTo(x + w * 0.86, y + h * 0.5);
    ctx.lineTo(x + w * 0.5, y + h * 0.86);
    ctx.lineTo(x + w * 0.14, y + h * 0.5);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = c.c3 ?? '#002776';
    ctx.beginPath();
    ctx.arc(x + w * 0.5, y + h * 0.5, h * 0.2, 0, Math.PI * 2);
    ctx.fill();
  } else if (c.pattern === 'sui') {
    ctx.fillStyle = c.c1;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x + w * 0.42, y + h * 0.2, w * 0.16, h * 0.6);
    ctx.fillRect(x + w * 0.28, y + h * 0.4, w * 0.44, h * 0.2);
  } else if (c.pattern === 'tpe' || c.pattern === 'phl') {
    ctx.fillStyle = c.c1;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = c.c2;
    ctx.fillRect(x, y + (c.pattern === 'phl' ? h * 0.5 : 0), w * (c.pattern === 'tpe' ? 0.5 : 1), h * 0.55);
    if (c.pattern === 'phl') {
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + w * 0.44, y + h * 0.5);
      ctx.lineTo(x, y + h);
      ctx.closePath();
      ctx.fill();
    }
    ctx.fillStyle = c.pattern === 'phl' ? '#fcd116' : '#ffffff';
    ctx.beginPath();
    ctx.arc(x + w * (c.pattern === 'phl' ? 0.18 : 0.25), y + h * (c.pattern === 'phl' ? 0.5 : 0.27), h * 0.14, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.fillStyle = c.c1;
    ctx.fillRect(x, y, w, h / 3);
    ctx.fillStyle = c.c2;
    ctx.fillRect(x, y + h / 3, w, h / 3);
    ctx.fillStyle = c.c3 ?? '#eab308';
    ctx.fillRect(x, y + (h * 2) / 3, w, h / 3);
  }

  // Crisp hairline border so white-banded flags (IDN, JPN, DEN) stand out cleanly on light or dark shirts
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.55)';
  ctx.lineWidth = Math.max(1.5, h * 0.05);
  ctx.strokeRect(x, y, w, h);
  ctx.restore();
}
