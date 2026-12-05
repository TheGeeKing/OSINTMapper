import jwt, { type JwtPayload, type SignOptions } from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { config } from '../config.ts';

/** Contenu des jetons émis par `signToken` (`tv` = version de session, voir User.tokenVersion). */
export interface TokenPayload extends JwtPayload {
  id: string;
  tv?: number;
}

export function signToken(payload: TokenPayload) {
  return jwt.sign(payload, config.jwtSecret, { expiresIn: config.jwtExpiry as SignOptions['expiresIn'] });
}

export function verifyToken(token: string): TokenPayload | null {
  try {
    const decoded = jwt.verify(token, config.jwtSecret);
    return typeof decoded === 'string' ? null : (decoded as TokenPayload);
  }
  catch { return null; }
}

export function hashPassword(plain: string) {
  return bcrypt.hash(plain, config.bcryptRounds);
}

export function comparePassword(plain: string, hash: string) {
  return bcrypt.compare(plain, hash);
}
