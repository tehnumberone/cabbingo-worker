// The workers share a secret (DINK_SECRET). Both sides are hashed first, so the comparison takes the same time
// whatever was sent and the lengths always match.
export async function secretOk(req: Request, secret?: string): Promise<boolean> {
  const sent = req.headers.get('Authorization')?.match(/^Bearer (\S+)$/)?.[1];
  if (!secret || !sent) return false;
  const hash = (v: string) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(v));
  return crypto.subtle.timingSafeEqual(await hash(sent), await hash(secret));
}
