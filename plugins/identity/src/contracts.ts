import { z } from 'zod';

export const deviceName = z.string().trim().min(1).max(80);
export const credentials = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const pairId = z.uuid();
export const pairStart = z.strictObject({ device: deviceName });
export const pairCode = z.string().regex(/^\d{6}$/);
export const pairChallenge = z.strictObject({ id: pairId, code: pairCode, proof: credentials });
export const pairApprove = z.strictObject({ id: pairId, code: pairCode });
export const pairRedeem = z.strictObject({ id: pairId, proof: credentials });

export interface OwnerIdentity { issuer: string; subject: string }
export const deviceSessionSeconds = 30 * 24 * 60 * 60;
