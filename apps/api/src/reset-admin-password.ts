import { text } from 'node:stream/consumers';
import { PrismaClient, Role } from '@prisma/client';
import * as argon2 from 'argon2';

/**
 * Replaces one administrator's password: the only way back in when the owner
 * has lost it. Staff passwords and PINs are replaced on the Staff page.
 *
 * Takes the username as its argument and the new password on standard input,
 * so the password never shows in a process list or the shell history.
 */
const MINIMUM_LENGTH = 12;

async function resetAdminPassword(prisma: PrismaClient): Promise<string> {
  const username = process.argv[2]?.trim().toLocaleLowerCase('en-US');
  if (!username) {
    throw new Error('Usage: node dist/reset-admin-password.js <username>');
  }
  const password = (await text(process.stdin)).replace(/\r?\n$/, '');
  if (password.length < MINIMUM_LENGTH) {
    throw new Error(
      `The new password must have at least ${MINIMUM_LENGTH} characters.`,
    );
  }

  const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
  const { count } = await prisma.user.updateMany({
    where: { username, role: Role.ADMIN },
    data: { passwordHash },
  });
  if (count === 0) {
    throw new Error(`There is no administrator with the username "${username}".`);
  }
  return username;
}

const prisma = new PrismaClient();
resetAdminPassword(prisma)
  .then((username) => console.log(`Password replaced for "${username}".`))
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
