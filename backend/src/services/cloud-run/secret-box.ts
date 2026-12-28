import crypto from 'crypto';
import config from '../../config';

const key = (): Buffer => Buffer.from(crypto.hkdfSync('sha256', config.jwt.secret, '', 'spatialdsl cloud account token', 32));

export const seal = (text: string): string => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
};

/** Throws when the text was sealed with another JWT_SECRET, or was changed. */
export const open = (sealed: string): string => {
  const bytes = Buffer.from(sealed, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key(), bytes.subarray(0, 12), { authTagLength: 16 });
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
};
