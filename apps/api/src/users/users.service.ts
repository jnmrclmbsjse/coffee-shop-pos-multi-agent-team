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
import type { AuthTokenPayload } from '../auth/auth.types';
import { credentialsMark } from '../auth/credentials-mark';
import { PrismaService } from '../prisma/prisma.service';

export type SessionState = 'allowed' | 'ended' | 'credentialsChanged';

/** Prisma compares case-insensitively with ILIKE, where these are wildcards. */
function literalUsername(username: string): string {
  return username.trim().replace(/[\\%_]/g, '\\$&');
}

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  findByUsername(username: string): Promise<User | null> {
    return this.prisma.user.findFirst({
      where: {
        username: {
          equals: literalUsername(username),
          mode: 'insensitive',
        },
      },
    });
  }

  findById(id: string): Promise<User | null> {
    return this.prisma.user.findUnique({
      where: { id },
    });
  }

  findByStaffMemberId(staffMemberId: string): Promise<User | null> {
    return this.prisma.user.findFirst({
      where: { staffMember: { id: staffMemberId } },
    });
  }

  /**
   * Whether a session that is already signed in may still be used. A staff
   * login stops working as soon as its person is made inactive, and works again
   * when they are made active. The person's own status is the only switch.
   * Replacing the password or PIN ends every session that began before it.
   */
  async sessionState(session: AuthTokenPayload): Promise<SessionState> {
    const user = await this.prisma.user.findUnique({
      where: { id: session.sub },
      select: {
        isActive: true,
        role: true,
        passwordHash: true,
        pinHash: true,
        updatedAt: true,
        staffMember: { select: { isActive: true } },
      },
    });
    if (
      user === null ||
      !user.isActive ||
      user.role !== session.role ||
      user.staffMember?.isActive === false
    ) {
      return 'ended';
    }
    // An older token has no mark, and an account changes only when its password
    // or PIN does. `iat` is in whole seconds. This can go once every token has
    // the mark: eight hours after the release.
    const unchanged =
      session.credentials === undefined
        ? user.updatedAt.getTime() < ((session.iat ?? 0) + 1) * 1000
        : session.credentials === credentialsMark(user);
    return unchanged ? 'allowed' : 'credentialsChanged';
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
