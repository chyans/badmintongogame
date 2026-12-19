import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AVATAR_CATALOG, OUTFIT_CATALOG, RACKET_CATALOG, SHOE_CATALOG } from '../shared/constants.ts';
import { isValidCountryCode } from '../shared/countries.ts';
import type { CharacterLoadout, UserAccountPublic } from '../shared/types.ts';

function sanitizeStoredAvatarUrl(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  if (!trimmed) return undefined;
  if (AVATAR_CATALOG.some((a) => a.url === trimmed)) return trimmed;
  if (
    /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed) &&
    trimmed.length <= 120_000
  ) {
    return trimmed;
  }
  return undefined;
}

interface StoredAccount {
  id: string;
  username: string;
  usernameKey: string;
  email: string;
  countryCode: string;
  passwordHash: string;
  loadout: CharacterLoadout;
  createdAt: string;
}

interface AuthDatabase {
  secret: string;
  accounts: StoredAccount[];
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, 'data');
const DB_PATH = path.join(DATA_DIR, 'accounts.json');

export function normalizeUsername(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ');
}

export function validateUsername(raw: string): { ok: boolean; clean: string; error?: string } {
  const clean = normalizeUsername(raw);
  if (clean.length < 3) {
    return { ok: false, clean, error: 'Username must be at least 3 characters.' };
  }
  if (clean.length > 20) {
    return { ok: false, clean, error: 'Username must be at most 20 characters.' };
  }
  if (!/^[A-Za-z0-9 _.-]+$/.test(clean)) {
    return {
      ok: false,
      clean,
      error: 'Username may only use letters, numbers, spaces, hyphens, underscores, or periods.',
    };
  }
  return { ok: true, clean };
}

export function validateEmail(raw: string): { ok: boolean; clean: string; error?: string } {
  const clean = raw.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean) || clean.length > 120) {
    return { ok: false, clean, error: 'Enter a valid email address.' };
  }
  return { ok: true, clean };
}

function defaultLoadoutFor(username: string, countryCode: string): CharacterLoadout {
  return {
    displayName: username,
    countryCode,
    skinTone: '#e0a984',
    hairColor: '#18181b',
    hairStyle: 'short',
    outfitId: OUTFIT_CATALOG[0].id,
    jerseyColor: OUTFIT_CATALOG[0].jerseyColor,
    shortsColor: OUTFIT_CATALOG[0].shortsColor,
    shoeId: SHOE_CATALOG[0].id,
    shoeColor: SHOE_CATALOG[0].upperColor,
    racketId: RACKET_CATALOG[0].id,
  };
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function hashPasswordAsync(password: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16).toString('hex');
    crypto.scrypt(password, salt, 64, (err, derived) => {
      if (err) reject(err);
      else resolve(`${salt}:${derived.toString('hex')}`);
    });
  });
}

function verifyPasswordAsync(password: string, stored: string): Promise<boolean> {
  return new Promise((resolve) => {
    const parts = stored.split(':');
    if (parts.length !== 2) return resolve(false);
    const [salt, expectedHex] = parts;
    crypto.scrypt(password, salt, 64, (err, derived) => {
      if (err) return resolve(false);
      const expected = Buffer.from(expectedHex, 'hex');
      if (derived.length !== expected.length) return resolve(false);
      resolve(crypto.timingSafeEqual(derived, expected));
    });
  });
}

export class AuthStore {
  private db: AuthDatabase;
  private persistPending = false;
  private persistRunning = false;

  constructor(private dbPath = DB_PATH) {
    this.db = this.load();
  }

  private load(): AuthDatabase {
    try {
      if (fs.existsSync(this.dbPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.dbPath, 'utf8')) as Partial<AuthDatabase>;
        if (parsed && typeof parsed.secret === 'string' && Array.isArray(parsed.accounts)) {
          return { secret: parsed.secret, accounts: parsed.accounts };
        }
      }
    } catch {
      // fall through to initialize fresh store
    }
    const fresh: AuthDatabase = {
      secret: crypto.randomBytes(32).toString('hex'),
      accounts: [],
    };
    try {
      fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
      fs.writeFileSync(this.dbPath, JSON.stringify(fresh, null, 2), 'utf8');
    } catch {
      // ignore write issues in restricted environments
    }
    return fresh;
  }

  private persist(data: AuthDatabase = this.db): void {
    if (data !== this.db) return;
    this.persistPending = true;
    if (this.persistRunning) return;
    void this.flushPersist();
  }

  private async flushPersist(): Promise<void> {
    this.persistRunning = true;
    while (this.persistPending) {
      this.persistPending = false;
      try {
        const snapshot = JSON.stringify(this.db, null, 2);
        await fs.promises.mkdir(path.dirname(this.dbPath), { recursive: true });
        await fs.promises.writeFile(this.dbPath, snapshot, 'utf8');
      } catch {
        // ignore write issues in restricted environments
      }
    }
    this.persistRunning = false;
  }

  private toPublic(acc: StoredAccount): UserAccountPublic {
    return {
      id: acc.id,
      username: acc.username,
      email: acc.email,
      countryCode: acc.countryCode,
      loadout: {
        ...acc.loadout,
        displayName: acc.username,
        countryCode: acc.countryCode,
      },
      createdAt: acc.createdAt,
    };
  }

  public signToken(userId: string): string {
    const payload = Buffer.from(
      JSON.stringify({ sub: userId, iat: Date.now() }),
      'utf8'
    ).toString('base64url');
    const sig = crypto
      .createHmac('sha256', this.db.secret)
      .update(payload)
      .digest('base64url');
    return `${payload}.${sig}`;
  }

  public verifyToken(token: string | undefined): UserAccountPublic | null {
    if (!token) return null;
    const dot = token.indexOf('.');
    if (dot <= 0) return null;
    const payload = token.slice(0, dot);
    const sig = token.slice(dot + 1);
    const expectedSig = crypto
      .createHmac('sha256', this.db.secret)
      .update(payload)
      .digest('base64url');

    const a = Buffer.from(sig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

    try {
      const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
        sub?: string;
      };
      if (!parsed.sub) return null;
      const acc = this.db.accounts.find((u) => u.id === parsed.sub);
      return acc ? this.toPublic(acc) : null;
    } catch {
      return null;
    }
  }

  public checkUsernameAvailability(
    raw: string,
    excludeUserId?: string
  ): { available: boolean; clean: string; reason?: string } {
    const v = validateUsername(raw);
    if (!v.ok) {
      return { available: false, clean: v.clean, reason: v.error };
    }
    const key = v.clean.toLowerCase();
    const taken = this.db.accounts.some(
      (a) => a.usernameKey === key && a.id !== excludeUserId
    );
    if (taken) {
      return { available: false, clean: v.clean, reason: 'That username is already taken.' };
    }
    return { available: true, clean: v.clean };
  }

  public signUp(input: {
    username: string;
    email: string;
    password: string;
    countryCode?: string;
    loadout?: Partial<CharacterLoadout>;
  }): { ok: true; token: string; user: UserAccountPublic } | { ok: false; status: number; error: string } {
    const uCheck = this.checkUsernameAvailability(input.username);
    if (!uCheck.available) {
      const isConflict = uCheck.reason?.includes('already taken');
      return { ok: false, status: isConflict ? 409 : 400, error: uCheck.reason || 'Invalid username.' };
    }

    const eCheck = validateEmail(input.email);
    if (!eCheck.ok) {
      return { ok: false, status: 400, error: eCheck.error || 'Invalid email.' };
    }
    if (this.db.accounts.some((a) => a.email === eCheck.clean)) {
      return { ok: false, status: 409, error: 'An account with this email already exists.' };
    }

    if (typeof input.password !== 'string' || input.password.length < 6) {
      return { ok: false, status: 400, error: 'Password must be at least 6 characters.' };
    }
    if (input.password.length > 72) {
      return { ok: false, status: 400, error: 'Password must be at most 72 characters.' };
    }

    const code = (input.countryCode || 'INT').trim().toUpperCase();
    if (!isValidCountryCode(code)) {
      return { ok: false, status: 400, error: 'Please select a valid country.' };
    }

    const baseLoadout = defaultLoadoutFor(uCheck.clean, code);
    const cleanAvatar = sanitizeStoredAvatarUrl(input.loadout?.avatarUrl);
    const mergedLoadout: CharacterLoadout = {
      ...baseLoadout,
      ...(input.loadout ?? {}),
      displayName: uCheck.clean,
      countryCode: code,
      avatarUrl: cleanAvatar,
      modelUrl: undefined,
    };

    const acc: StoredAccount = {
      id: `usr-${crypto.randomUUID()}`,
      username: uCheck.clean,
      usernameKey: uCheck.clean.toLowerCase(),
      email: eCheck.clean,
      countryCode: code,
      passwordHash: hashPassword(input.password),
      loadout: mergedLoadout,
      createdAt: new Date().toISOString(),
    };

    this.db.accounts.push(acc);
    this.persist();

    return {
      ok: true,
      token: this.signToken(acc.id),
      user: this.toPublic(acc),
    };
  }

  public signIn(input: {
    identifier: string;
    password: string;
  }): { ok: true; token: string; user: UserAccountPublic } | { ok: false; status: number; error: string } {
    const idClean = normalizeUsername(input.identifier || '');
    if (!idClean || !input.password) {
      return { ok: false, status: 400, error: 'Enter your username or email and password.' };
    }
    const idLower = idClean.toLowerCase();
    const acc = this.db.accounts.find(
      (a) => a.email === idLower || a.usernameKey === idLower
    );
    if (!acc || !verifyPassword(input.password, acc.passwordHash)) {
      return { ok: false, status: 401, error: 'Invalid username/email or password.' };
    }
    return {
      ok: true,
      token: this.signToken(acc.id),
      user: this.toPublic(acc),
    };
  }

  public async signUpAsync(input: {
    username: string;
    email: string;
    password: string;
    countryCode?: string;
    loadout?: Partial<CharacterLoadout>;
  }): Promise<{ ok: true; token: string; user: UserAccountPublic } | { ok: false; status: number; error: string }> {
    const uCheck = this.checkUsernameAvailability(input.username);
    if (!uCheck.available) {
      const isConflict = uCheck.reason?.includes('already taken');
      return { ok: false, status: isConflict ? 409 : 400, error: uCheck.reason || 'Invalid username.' };
    }

    const eCheck = validateEmail(input.email);
    if (!eCheck.ok) {
      return { ok: false, status: 400, error: eCheck.error || 'Invalid email.' };
    }
    if (this.db.accounts.some((a) => a.email === eCheck.clean)) {
      return { ok: false, status: 409, error: 'An account with this email already exists.' };
    }

    if (typeof input.password !== 'string' || input.password.length < 6) {
      return { ok: false, status: 400, error: 'Password must be at least 6 characters.' };
    }
    if (input.password.length > 72) {
      return { ok: false, status: 400, error: 'Password must be at most 72 characters.' };
    }

    const code = (input.countryCode || 'INT').trim().toUpperCase();
    if (!isValidCountryCode(code)) {
      return { ok: false, status: 400, error: 'Please select a valid country.' };
    }

    const passwordHash = await hashPasswordAsync(input.password);
    // Re-check uniqueness after async yield
    if (
      this.db.accounts.some(
        (a) => a.usernameKey === uCheck.clean.toLowerCase() || a.email === eCheck.clean
      )
    ) {
      return { ok: false, status: 409, error: 'Username or email already registered.' };
    }

    const baseLoadout = defaultLoadoutFor(uCheck.clean, code);
    const cleanAvatar = sanitizeStoredAvatarUrl(input.loadout?.avatarUrl);
    const mergedLoadout: CharacterLoadout = {
      ...baseLoadout,
      ...(input.loadout ?? {}),
      displayName: uCheck.clean,
      countryCode: code,
      avatarUrl: cleanAvatar,
      modelUrl: undefined,
    };

    const acc: StoredAccount = {
      id: `usr-${crypto.randomUUID()}`,
      username: uCheck.clean,
      usernameKey: uCheck.clean.toLowerCase(),
      email: eCheck.clean,
      countryCode: code,
      passwordHash,
      loadout: mergedLoadout,
      createdAt: new Date().toISOString(),
    };

    this.db.accounts.push(acc);
    this.persist();

    return {
      ok: true,
      token: this.signToken(acc.id),
      user: this.toPublic(acc),
    };
  }

  public async signInAsync(input: {
    identifier: string;
    password: string;
  }): Promise<{ ok: true; token: string; user: UserAccountPublic } | { ok: false; status: number; error: string }> {
    const idClean = normalizeUsername(input.identifier || '');
    if (!idClean || !input.password) {
      return { ok: false, status: 400, error: 'Enter your username or email and password.' };
    }
    const idLower = idClean.toLowerCase();
    const acc = this.db.accounts.find(
      (a) => a.email === idLower || a.usernameKey === idLower
    );
    if (!acc || !(await verifyPasswordAsync(input.password, acc.passwordHash))) {
      return { ok: false, status: 401, error: 'Invalid username/email or password.' };
    }
    return {
      ok: true,
      token: this.signToken(acc.id),
      user: this.toPublic(acc),
    };
  }

  public updateProfile(
    userId: string,
    patch: { username?: string; countryCode?: string; loadout?: Partial<CharacterLoadout> }
  ): { ok: true; user: UserAccountPublic } | { ok: false; status: number; error: string } {
    const acc = this.db.accounts.find((a) => a.id === userId);
    if (!acc) {
      return { ok: false, status: 404, error: 'Account not found.' };
    }

    if (typeof patch.username === 'string') {
      const check = this.checkUsernameAvailability(patch.username, userId);
      if (!check.available) {
        const isConflict = check.reason?.includes('already taken');
        return { ok: false, status: isConflict ? 409 : 400, error: check.reason || 'Invalid username.' };
      }
      acc.username = check.clean;
      acc.usernameKey = check.clean.toLowerCase();
    }

    if (typeof patch.countryCode === 'string') {
      const code = patch.countryCode.trim().toUpperCase();
      if (!isValidCountryCode(code)) {
        return { ok: false, status: 400, error: 'Invalid country selection.' };
      }
      acc.countryCode = code;
    }

    if (patch.loadout) {
      const hasAvatarPatch = Object.prototype.hasOwnProperty.call(patch.loadout, 'avatarUrl');
      const nextAvatar = hasAvatarPatch
        ? sanitizeStoredAvatarUrl(patch.loadout.avatarUrl)
        : acc.loadout.avatarUrl;
      acc.loadout = {
        ...acc.loadout,
        ...patch.loadout,
        displayName: acc.username,
        countryCode: acc.countryCode,
        avatarUrl: nextAvatar,
        modelUrl: undefined,
      };
    } else {
      acc.loadout.displayName = acc.username;
      acc.loadout.countryCode = acc.countryCode;
    }

    this.persist();
    return { ok: true, user: this.toPublic(acc) };
  }
}
