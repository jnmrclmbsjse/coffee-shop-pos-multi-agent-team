import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  type CreateStaffAccountResponse,
  Role,
} from '@coffee-shop/shared';
import { Prisma, type User } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

const withStaffStatus = {
  staffMember: { select: { isActive: true } },
} satisfies Prisma.UserInclude;

export type SignInUser = User & {
  staffMember?: { isActive: boolean } | null;
};

/**
 * A staff login stops working as soon as its person is made inactive, and works
 * again when they are made active. The person's own status is the only switch.
 */
export function canUseAccount(
  user: Pick<SignInUser, 'isActive' | 'role' | 'staffMember'>,
): boolean {
  return (
    user.isActive &&
    (user.role !== Role.STAFF || user.staffMember?.isActive !== false)
  );
}

/** Prisma compares case-insensitively with ILIKE, where these are wildcards. */
function literalUsername(username: string): string {
  return username.trim().replace(/[\\%_]/g, '\\$&');
}

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  findByUsername(username: string): Promise<SignInUser | null> {
    return this.prisma.user.findFirst({
      where: {
        username: {
          equals: literalUsername(username),
          mode: 'insensitive',
        },
      },
      include: withStaffStatus,
    });
  }

  findById(id: string): Promise<SignInUser | null> {
    return this.prisma.user.findUnique({
      where: { id },
      include: withStaffStatus,
    });
  }

  findByStaffMemberId(staffMemberId: string): Promise<SignInUser | null> {
    return this.prisma.user.findFirst({
      where: { staffMember: { id: staffMemberId } },
      include: withStaffStatus,
    });
  }

  /** Whether a session that is already signed in may still be used. */
  async sessionIsAllowed(userId: string, role: Role): Promise<boolean> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { isActive: true, role: true, ...withStaffStatus },
    });
    return user !== null && user.role === role && canUseAccount(user);
  }

  findLinkedStaffMember(userId: string): Promise<{
    id: string;
    isActive: boolean;
    locationId: string | null;
  } | null> {
    return this.prisma.staffMember.findUnique({
      where: { userId },
      select: { id: true, isActive: true, locationId: true },
    });
  }

  async createStaffAccount(input: {
    staffMemberId: string;
    username: string;
    displayName?: string;
    passwordHash: string;
    pinHash: string | null;
  }): Promise<CreateStaffAccountResponse> {
    const username = input.username.trim().toLowerCase();

    try {
      return await this.prisma.$transaction(async (transaction) => {
        const staffMember = await transaction.staffMember.findUnique({
          where: { id: input.staffMemberId },
          select: {
            displayName: true,
            isActive: true,
            userId: true,
          },
        });

        if (!staffMember) {
          throw new NotFoundException('Staff member not found');
        }
        if (!staffMember.isActive) {
          throw this.inactiveStaffMemberConflict();
        }
        if (staffMember.userId) {
          throw this.linkedStaffMemberConflict();
        }

        const existingUser = await transaction.user.findFirst({
          where: {
            username: {
              equals: literalUsername(username),
              mode: 'insensitive',
            },
          },
          select: { id: true },
        });
        if (existingUser) {
          throw this.usernameConflict();
        }

        const user = await transaction.user.create({
          data: {
            username,
            displayName: input.displayName ?? staffMember.displayName,
            passwordHash: input.passwordHash,
            pinHash: input.pinHash,
            role: Role.STAFF,
            isActive: true,
          },
          select: {
            id: true,
            username: true,
            displayName: true,
          },
        });

        const linked = await transaction.staffMember.updateMany({
          where: {
            id: input.staffMemberId,
            isActive: true,
            userId: null,
          },
          data: { userId: user.id },
        });

        if (linked.count !== 1) {
          const current = await transaction.staffMember.findUnique({
            where: { id: input.staffMemberId },
            select: { isActive: true, userId: true },
          });
          if (!current) {
            throw new NotFoundException('Staff member not found');
          }
          if (!current.isActive) {
            throw this.inactiveStaffMemberConflict();
          }
          throw this.linkedStaffMemberConflict();
        }

        return {
          username: user.username,
          displayName: user.displayName,
        };
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw this.usernameConflict();
      }
      throw error;
    }
  }

  async updateStaffCredentials(input: {
    staffMemberId: string;
    passwordHash?: string;
    pinHash?: string;
  }): Promise<{
    staffMember: {
      id: string;
      displayName: string;
      isActive: boolean;
      baseSalaryCents: number | null;
      locationId: string | null;
      createdAt: Date;
      updatedAt: Date;
      user: { username: string };
    };
    pinSet: boolean;
  }> {
    return this.prisma.$transaction(async (transaction) => {
      const staffMember = await transaction.staffMember.findUnique({
        where: { id: input.staffMemberId },
        select: {
          id: true,
          displayName: true,
          isActive: true,
          baseSalaryCents: true,
          locationId: true,
          createdAt: true,
          updatedAt: true,
          userId: true,
          user: { select: { username: true, pinHash: true } },
        },
      });

      if (!staffMember) {
        throw new NotFoundException('Staff member not found');
      }
      if (!staffMember.userId || !staffMember.user) {
        throw this.noStaffAccountConflict();
      }

      const updatedUser = await transaction.user.update({
        where: { id: staffMember.userId },
        data: {
          ...(input.passwordHash === undefined
            ? {}
            : { passwordHash: input.passwordHash }),
          ...(input.pinHash === undefined ? {} : { pinHash: input.pinHash }),
        },
        select: { pinHash: true },
      });

      return {
        staffMember: {
          id: staffMember.id,
          displayName: staffMember.displayName,
          isActive: staffMember.isActive,
          baseSalaryCents: staffMember.baseSalaryCents,
          locationId: staffMember.locationId,
          createdAt: staffMember.createdAt,
          updatedAt: staffMember.updatedAt,
          user: { username: staffMember.user.username },
        },
        pinSet: updatedUser.pinHash != null,
      };
    });
  }

  private usernameConflict(): ConflictException {
    return new ConflictException({
      message: 'This username is already in use',
      field: 'username',
      reason: 'USERNAME_TAKEN',
    });
  }

  private inactiveStaffMemberConflict(): ConflictException {
    return new ConflictException({
      message: 'A login account cannot be created for an inactive staff member',
      reason: 'STAFF_MEMBER_INACTIVE',
    });
  }

  private linkedStaffMemberConflict(): ConflictException {
    return new ConflictException({
      message: 'This staff member already has a login account',
      reason: 'STAFF_MEMBER_ALREADY_HAS_ACCOUNT',
    });
  }

  private noStaffAccountConflict(): ConflictException {
    return new ConflictException({
      message: 'This staff member has no login account',
      reason: 'STAFF_MEMBER_HAS_NO_ACCOUNT',
    });
  }
}
