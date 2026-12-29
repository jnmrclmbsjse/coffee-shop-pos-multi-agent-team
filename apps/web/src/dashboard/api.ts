import type {
  CashAlert,
  CupsAlert,
  JournalAlert,
  PaydayAlert,
  SalaryAlert,
} from '@coffee-shop/shared';
import { sessionFetch } from '../auth/session-fetch';

class AlertError extends Error {
  constructor(name: string, readonly status: number) {
    super(`The ${name} alert failed with status ${status}`);
  }
}

async function getAlert<T>(name: string): Promise<T> {
  const response = await sessionFetch(
    `/alerts/${name}`,
    { headers: { Accept: 'application/json' } },
    { isSlow: true },
  );
  if (!response.ok) {
    throw new AlertError(name, response.status);
  }
  return (await response.json()) as T;
}

export const getCashAlert = () => getAlert<CashAlert>('cash');
export const getCupsAlert = () => getAlert<CupsAlert>('cups');
export const getPaydayAlert = () => getAlert<PaydayAlert>('payday');
export const getSalaryAlert = () => getAlert<SalaryAlert>('salary');
export const getJournalAlert = () => getAlert<JournalAlert>('journal');
