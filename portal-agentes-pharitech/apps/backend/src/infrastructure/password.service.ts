import { Injectable } from '@nestjs/common';
import { randomBytes, timingSafeEqual, scryptSync } from 'node:crypto';

/**
 * Hash de contrasenas de DEMOSTRACION local con scrypt (nativo de Node, sin dependencias).
 * En produccion no existen contrasenas en el portal: el login es OIDC corporativo.
 */
@Injectable()
export class PasswordService {
  hash(plain: string): string {
    const salt = randomBytes(16);
    const derived = scryptSync(plain, salt, 64);
    return `${salt.toString('hex')}:${derived.toString('hex')}`;
  }

  verify(plain: string, stored: string): boolean {
    const [saltHex, hashHex] = stored.split(':');
    if (!saltHex || !hashHex) return false;
    const salt = Buffer.from(saltHex, 'hex');
    const expected = Buffer.from(hashHex, 'hex');
    const actual = scryptSync(plain, salt, 64);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  }
}
