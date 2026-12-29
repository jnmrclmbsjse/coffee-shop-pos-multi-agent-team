import { randomUUID } from 'node:crypto';
import { EmploymentType, StaffCustomFieldType } from '@coffee-shop/shared';
import { Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { StaffEmploymentService } from './staff-employment.service';

jest.setTimeout(60_000);

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

describeWithDatabase('Employment details that are saved again', () => {
  const staffMemberId = randomUUID();
  const adminId = randomUUID();
  let definitionId = '';
  let prisma: PrismaService;
  let employment: StaffEmploymentService;

  beforeAll(async () => {
    prisma = new PrismaService({
      datasources: { db: { url: testDatabaseUrl } },
    });
    await prisma.$connect();
    employment = new StaffEmploymentService(prisma);
    await prisma.user.create({
      data: {
        id: adminId,
        username: `employment-${adminId}`,
        displayName: 'Employment Admin',
        passwordHash: 'integration-test-only',
        role: Role.ADMIN,
      },
    });
    await prisma.staffMember.create({
      data: { id: staffMemberId, displayName: 'Employment Ana' },
    });
    const definition = await employment.createDefinition({
      label: `Shirt size ${adminId}`,
      fieldType: StaffCustomFieldType.TEXT,
    });
    definitionId = definition.id;
  });

  afterAll(async () => {
    await prisma.staffCustomFieldValue.deleteMany({
      where: { staffMemberId },
    });
    await prisma.staffCustomFieldDefinition.delete({
      where: { id: definitionId },
    });
    await prisma.staffEmploymentTypeChange.deleteMany({
      where: { staffMemberId },
    });
    await prisma.staffEmploymentProfile.deleteMany({
      where: { staffMemberId },
    });
    await prisma.staffMember.delete({ where: { id: staffMemberId } });
    await prisma.user.delete({ where: { id: adminId } });
    await prisma.$disconnect();
  });

  it('keep one row and one history entry, also at the same time', async () => {
    await employment.update(
      staffMemberId,
      {
        employmentType: EmploymentType.TRAINEE,
        employmentTypeEffectiveDate: '2026-10-01',
      },
      adminId,
    );
    // What the web page sends when the type did not change.
    const input = {
      employmentType: EmploymentType.TRAINEE,
      contactNumber: '0917 000 0000',
    };
    const values = { values: [{ definitionId, value: 'M' }] };
    const save = async () => {
      await employment.update(staffMemberId, input, adminId);
      await employment.saveValues(staffMemberId, values, adminId);
    };
    await save();
    await Promise.all([save(), save(), save()]);

    const stored = await employment.get(staffMemberId);
    expect(stored).toMatchObject(input);
    expect(stored.typeHistory).toHaveLength(1);
    await expect(
      prisma.staffCustomFieldValue.findMany({
        where: { staffMemberId },
        select: { value: true },
      }),
    ).resolves.toEqual([{ value: 'M' }]);
  });
});
