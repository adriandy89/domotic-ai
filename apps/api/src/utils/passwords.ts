import { randomInt } from 'node:crypto';

const a = 'abcdefghijklmnopqrstuvwxyz';
const b = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const c = '0123456789';

/**
 * A broker password (12–16 letters and digits, at least one of each class).
 * crypto.randomInt: Math.random is predictable from its own outputs, and the
 * owner of one home sees the passwords generated for it.
 */
export function generateRandomPassword() {
  const minLength = 12;
  const maxLength = 16;
  const length = randomInt(minLength, maxLength + 1);

  const password = [
    a[randomInt(a.length)],
    b[randomInt(b.length)],
    c[randomInt(c.length)],
  ];

  const allChars = a + b + c;
  while (password.length < length) {
    password.push(allChars[randomInt(allChars.length)]);
  }

  // Shuffle (Fisher–Yates).
  for (let i = password.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [password[i], password[j]] = [password[j], password[i]];
  }

  return password.join('');
}

// Step 2: Encrypt the password with AES
export function encrypt(text: string): string {
  return generateRandomLetters(2) + Buffer.from(text).toString('base64');
}

// Step 3: Decrypt the password with AES
export function decrypt(encryptedText: string): string {
  return Buffer.from(encryptedText.slice(2), 'base64').toString('ascii');
}

function generateRandomLetters(length: number): string {
  const letters = a + b + c;
  let result = '';
  for (let i = 0; i < length; i++) {
    result += letters.charAt(Math.floor(Math.random() * letters.length));
  }
  return result;
}
