import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { Request, Response, NextFunction } from 'express';
import type { AdminTier, UserRole } from '../shared/constants.ts';
import { db } from './db.ts';

// Ephemeral CSPRNG secret when JWT_SECRET env var is unset (never hardcoded)
const RUNTIME_JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
const RUNTIME_WEBHOOK_SECRET = process.env.PAYSTACK_SECRET_KEY || crypto.randomBytes(32).toString('hex');

export interface JwtPayload {
  userId: number;
  email: string;
  role: UserRole;
  adminTier?: AdminTier;
}

export interface AuthedRequest extends Request {
  auth?: JwtPayload;
}

export function signJwt(payload: JwtPayload): string {
  return jwt.sign(payload, RUNTIME_JWT_SECRET, { expiresIn: '7d' });
}

export function verifyJwt(token: string): JwtPayload {
  return jwt.verify(token, RUNTIME_JWT_SECRET) as JwtPayload;
}

export function signPaystackWebhook(bodyString: string): string {
  return crypto
    .createHmac('sha512', RUNTIME_WEBHOOK_SECRET)
    .update(bodyString)
    .digest('hex');
}

export function verifyPaystackSignature(bodyString: string, signatureHeader: string | undefined): boolean {
  if (!signatureHeader) return false;
  const expected = signPaystackWebhook(bodyString);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signatureHeader, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  try {
    const decoded = verifyJwt(token);
    // Fetch fresh role, admin_tier & verified state from DB so role upgrades/revocations take effect immediately
    const user = db
      .prepare('SELECT id, email, role, admin_tier, is_verified FROM users WHERE id = ?')
      .get(decoded.userId) as
      | { id: number; email: string; role: UserRole; admin_tier: AdminTier | null; is_verified: number }
      | undefined;

    if (!user) {
      res.status(401).json({ error: 'Account no longer exists.' });
      return;
    }
    if (!user.is_verified) {
      res.status(403).json({ error: 'Please verify your @stu.cu.edu.ng email via OTP first.' });
      return;
    }
    req.auth = {
      userId: user.id,
      email: user.email,
      role: user.role,
      adminTier: user.role === 'admin' ? user.admin_tier || 'sub' : undefined,
    };
    next();
  } catch {
    res.status(401).json({ error: 'Session expired or invalid token.' });
  }
}

export function requireRole(...roles: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.auth) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!roles.includes(req.auth.role)) {
      res.status(403).json({ error: `Access restricted to: ${roles.join(', ')}.` });
      return;
    }
    next();
  };
}

export function requireMainAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.auth || req.auth.role !== 'admin') {
    res.status(403).json({ error: 'Administrator access required.' });
    return;
  }
  if (req.auth.adminTier !== 'main') {
    res.status(403).json({
      error: 'Restricted to the Main Administrator. Sub-admins can only add tutors and approve transactions.',
    });
    return;
  }
  next();
}
