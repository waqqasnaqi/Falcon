import { expect, it } from 'vitest';
import { hash, verify } from '../src/modules/access/password.ts';

it('accepts passwords saved by the library Falcon used before', async () => {
  const before = '$argon2id$v=19$m=19456,t=2,p=1$hC446m1ZMA3lUaLck5+eMg$fGpH3NgniarKKAFZS43B7EI2MUy4ivpr4r5ORyxYZ70';
  expect([await verify(before, 'rehearsal password 1'), await verify(before, 'rehearsal password 2')]).toEqual([true, false]);
});
it('salts every hash and keeps its settings, with any characters in the password', async () => {
  const password = 'pässwörd 密码 🔑', [a, b] = [await hash(password), await hash(password)];
  expect(a).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  expect(a).not.toBe(b);
  expect([await verify(a, password), await verify(a, `${password} `)]).toEqual([true, false]);
});
