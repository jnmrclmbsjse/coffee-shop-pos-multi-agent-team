import type {
  CloseBusinessDayInput,
  CountAgain,
  CurrentOpenBusinessDay,
  DailyReconciliation,
  DashboardTradingDaySummary,
  DayClosing,
  ReportingDashboard,
  SalesRangeReport,
  TradingDayClosingSummary,
  TradingDayStatus,
} from './domain.js';

export interface ReopenBusinessDayInput {
  /** One id per decision to reopen, reused only when that request is retried. */
  clientGeneratedId: string;
  reason: string;
}

/** Tells the admin screen which refusal it received. */
export const ReopenRefusal = {
  OTHER_DAY_OPEN: 'OTHER_DAY_OPEN',
  DAY_ALREADY_OPEN: 'DAY_ALREADY_OPEN',
  NO_CLOSING_RECORD: 'NO_CLOSING_RECORD',
} as const;

/** The permanent record of an administrator reopening a closed day. */
export interface DayReopening {
  id: string;
  tradingDayId: string;
  businessDate: string;
  /** The closing that this reopening set aside. */
  dayClosingId: string;
  reopenedByUserId: string;
  reopenedByName: string;
  reason: string;
  reopenedAt: string;
}

export type CurrentOpenBusinessDayWithReopening = CurrentOpenBusinessDay & {
  /** Set while the open day is one that was closed before. */
  reopening: Pick<
    DayReopening,
    'id' | 'reopenedByName' | 'reason' | 'reopenedAt'
  > | null;
};

export type TradingDayClosingSummaryWithReopening = TradingDayClosingSummary & {
  /**
   * The latest reopening of this day, or null. A close request sends it back, so
   * that figures from before a reopening cannot close the day again.
   */
  reopeningId: string | null;
  /** Up to when the closing count of this day goes, or null without one. */
  closingCountCutOffAt: string | null;
  /** As on the closing count sheet. Missing from a server older than the page. */
  countAgain?: CountAgain | null;
  /** The closing count is a new one, from after a reopening. */
  isCountedAgain?: boolean;
};

export type CloseBusinessDayInputWithScreen = CloseBusinessDayInput & {
  businessDate?: string | null;
  reopeningId?: string | null;
};

export interface NumberedDayClosing extends DayClosing {
  /** 1 for the first closing of the day. */
  closingNumber: number;
  /** Set when the day was reopened after this closing. */
  reopening: DayReopening | null;
}

export interface DayClosingHistory {
  tradingDayId: string;
  businessDate: string;
  status: TradingDayStatus;
  /** Every closing of the day, first to last. */
  closings: NumberedDayClosing[];
  /**
   * Records saved from this day's sales. They do not change when the day does,
   * so an administrator has to check them after closing the day again.
   */
  savedFromThisDay: {
    journalDeposits: number;
    payEntries: number;
  };
}

export interface TimesReopened {
  /** 0 for a day that was closed only once, or never. */
  timesReopened: number;
}

export type DailyReconciliationWithReopenings = DailyReconciliation &
  TimesReopened;
export type SalesRangeReportWithReopenings = Omit<
  SalesRangeReport,
  'dailyReconciliation'
> & {
  dailyReconciliation: DailyReconciliationWithReopenings[];
};
export type ReportingDashboardWithReopenings = Omit<
  ReportingDashboard,
  'summary'
> & {
  summary: (DashboardTradingDaySummary & TimesReopened) | null;
};
