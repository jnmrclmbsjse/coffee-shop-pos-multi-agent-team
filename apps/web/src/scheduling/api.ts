import type {
  SaveScheduleWeekInput,
  ScheduleWeekView,
} from '@coffee-shop/shared';
import { sessionFetch } from '../auth/session-fetch';

export class ScheduleApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly reason?: string,
  ) {
    super(message);
    this.name = 'ScheduleApiError';
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await sessionFetch(path, {
    ...init,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...init?.headers,
    },
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as {
      message?: string;
      reason?: string;
    };
    throw new ScheduleApiError(
      response.status,
      body.message ?? 'The schedule was refused.',
      body.reason,
    );
  }
  return response.json() as Promise<T>;
}
export function getScheduleWeek(weekStart: string): Promise<ScheduleWeekView> {
  return request(`/scheduling/weeks/${weekStart}`);
}
export function saveScheduleWeek(
  weekStart: string,
  input: SaveScheduleWeekInput,
): Promise<ScheduleWeekView> {
  return request(`/scheduling/weeks/${weekStart}`, {
    method: 'PUT',
    body: JSON.stringify(input),
  });
}
