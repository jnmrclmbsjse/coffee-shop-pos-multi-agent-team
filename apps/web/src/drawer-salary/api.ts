import type {
  AnswerDrawerSalaryInput,
  ConfirmDrawerSalaryInput,
  DrawerSalaryAdvance,
  DrawerSalaryEntry,
} from '@coffee-shop/shared';
import { sessionFetch } from '../auth/session-fetch';

export class DrawerSalaryApiError extends Error {
  constructor(
    readonly status: number,
    /** The server's own sentence, or empty when it sent none. */
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(
  path: string,
  method = 'GET',
  body?: unknown,
  options?: { isRepeatSafe?: boolean },
): Promise<T> {
  const response = await sessionFetch(
    path,
    {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    options,
  );
  if (response.ok) {
    return (response.status === 204 ? undefined : await response.json()) as T;
  }
  // The reply of a gateway is not JSON.
  const problem = (await response.json().catch(() => ({}))) as {
    message?: unknown;
  };
  throw new DrawerSalaryApiError(
    response.status,
    typeof problem.message === 'string' ? problem.message : '',
  );
}

export function listDrawerSalaries(): Promise<DrawerSalaryEntry[]> {
  return request('/drawer-salaries');
}

export function confirmDrawerSalary(
  entryId: string,
  input: ConfirmDrawerSalaryInput,
): Promise<DrawerSalaryAdvance> {
  return request(`/drawer-salaries/${entryId}/confirm`, 'POST', input);
}

/** The server keeps one answer for each entry. */
export function answerDrawerSalary(
  entryId: string,
  input: AnswerDrawerSalaryInput,
): Promise<void> {
  return request(`/drawer-salaries/${entryId}/answer`, 'PUT', input, {
    isRepeatSafe: true,
  });
}
