import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { db } from './db.js';

export interface AuthUser {
  id: string;
  companyId: string;
  companyName: string;
  companyCnpj: string;
  companyUf: string;
  name: string;
  email: string;
  role: 'company_admin' | 'seller' | 'platform_fiscal_admin';
}

export interface AuthedRequest extends Request {
  auth?: AuthUser;
  authToken?: string;
}

export function createSession(userId: string, companyId: string): string {
  const token = crypto.randomBytes(32).toString('hex');
  const now = new Date();
  const expires = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  db.prepare(
    'INSERT INTO sessions (token, user_id, company_id, expires_at, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(token, userId, companyId, expires.toISOString(), now.toISOString());
  return token;
}

export function verifyCredentials(email: string, password: string): AuthUser | null {
  const row = db
    .prepare(
      `SELECT u.id, u.company_id, u.name, u.email, u.password_hash, u.role,
              c.name as company_name, c.cnpj as company_cnpj, c.uf as company_uf
       FROM users u
       JOIN companies c ON c.id = u.company_id
       WHERE lower(u.email) = lower(?)`
    )
    .get(email.trim()) as
    | {
        id: string;
        company_id: string;
        name: string;
        email: string;
        password_hash: string;
        role: AuthUser['role'];
        company_name: string;
        company_cnpj: string;
        company_uf: string;
      }
    | undefined;

  if (!row) return null;
  if (!bcrypt.compareSync(password, row.password_hash)) return null;

  return {
    id: row.id,
    companyId: row.company_id,
    companyName: row.company_name,
    companyCnpj: row.company_cnpj,
    companyUf: row.company_uf,
    name: row.name,
    email: row.email,
    role: row.role,
  };
}

export function getUserFromToken(token: string): AuthUser | null {
  if (!token) return null;
  const row = db
    .prepare(
      `SELECT s.expires_at, u.id, u.company_id, u.name, u.email, u.role,
              c.name as company_name, c.cnpj as company_cnpj, c.uf as company_uf
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       JOIN companies c ON c.id = u.company_id
       WHERE s.token = ?`
    )
    .get(token) as
    | {
        expires_at: string;
        id: string;
        company_id: string;
        name: string;
        email: string;
        role: AuthUser['role'];
        company_name: string;
        company_cnpj: string;
        company_uf: string;
      }
    | undefined;

  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }

  return {
    id: row.id,
    companyId: row.company_id,
    companyName: row.company_name,
    companyCnpj: row.company_cnpj,
    companyUf: row.company_uf,
    name: row.name,
    email: row.email,
    role: row.role,
  };
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  const user = getUserFromToken(token);
  if (!user) {
    res.status(401).json({ error: 'Autenticação necessária. Faça login para continuar.' });
    return;
  }
  req.auth = user;
  req.authToken = token;
  next();
}

export function requireRole(...roles: AuthUser['role'][]) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (!req.auth) {
      res.status(401).json({ error: 'Autenticação necessária.' });
      return;
    }
    if (!roles.includes(req.auth.role)) {
      res.status(403).json({ error: 'Permissão insuficiente para esta ação.' });
      return;
    }
    next();
  };
}
