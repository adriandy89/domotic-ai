/** A secret as shown to a browser: its last 4 characters only (`••••42ab`). */
export function maskSecret(secret: string): string {
  return secret.length <= 4 ? '••••' : `••••${secret.slice(-4)}`;
}
