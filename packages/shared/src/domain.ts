import type { SuggestionResponse } from './closing-suggestions.js';
import type { ShotChangeSales } from './coffee-shots.js';
import type { StockBaseUnit, StockItemSizes } from './item-sizes.js';
import type { MoneyCents } from './money.js';
import type {
  BuyAmount,
  NoRestockReason,
  StockAmount,
} from './stock-guide.js';

export interface Product {
  id: string;
  sku: string;
  name: string;
  categoryId: string;
  category: CatalogCategory;
  packagingServings: number;
  active: boolean;
  available: boolean;
  variants: ProductVariant[];
}

export interface CatalogCategory {
  id: string;
  name: string;
  sortWeight: number;
  active: boolean;
  freeUpsizeEligible: boolean;
}

export interface CatalogCategorySummary extends CatalogCategory {
  productCount: number;
}

export interface ProductVariant {
  id: string;
  name: string;
  priceCents: MoneyCents;
  sortWeight: number;
  active: boolean;
  cupInventoryItemId: string | null;
  lidInventoryItemId: string | null;
}

export interface InventoryItemOption {
  id: string;
  name: string;
}

export enum CountMethod {
  QUANTITY = 'QUANTITY',
  LEVEL = 'LEVEL',
}

export enum DayType {
  NORMAL = 'NORMAL',
  PEAK = 'PEAK',
}

export enum StockLevel {
  EMPTY = 'EMPTY',
  LOW = 'LOW',
  QUARTER = 'QUARTER',
  ONE_THIRD = 'ONE_THIRD',
  HALF = 'HALF',
  TWO_THIRDS = 'TWO_THIRDS',
  THREE_QUARTERS = 'THREE_QUARTERS',
  FULL = 'FULL',
}

export enum MovementType {
  DELIVERY = 'DELIVERY',
  WASTAGE = 'WASTAGE',
}

export interface StockCategory {
  id: string;
  name: string;
  sortWeight: number;
  active: boolean;
}

export interface StockCategorySummary extends StockCategory {
  itemCount: number;
}

export interface InventoryItem extends StockItemSizes {
  id: string;
  sku: string;
  name: string;
  categoryId: string;
  category: StockCategory;
  unit: string;
  size: string | null;
  countMethod: CountMethod;
  critical: boolean;
  reconciled: boolean;
  active: boolean;
  /** Off: staff see no suggestion for it at closing. An older API leaves it out. */
  suggestAtClosing?: boolean;
  parLevels: ParLevel[];
}

export interface ParLevel {
  id: string;
  inventoryItemId: string;
  dayType: DayType;
  parQty: number | null;
  parLevel: StockLevel | null;
  lowThreshold: number | null;
  urgentThreshold: number | null;
}

export interface InventoryItemListFilters {
  search?: string;
  categoryId?: string;
  countMethod?: CountMethod;
  reconciled?: boolean;
  critical?: boolean;
  active?: boolean;
}

export interface StaffMember {
  id: string;
  displayName: string;
  isActive: boolean;
  baseSalaryCents: MoneyCents | null;
  locationId: string | null;
  // Login account linkage. A staff member has at most one account (userId is
  // unique), so hasAccount decides create-versus-manage in the admin UI.
  hasAccount: boolean;
  accountUsername: string | null;
  createdAt: string;
  updatedAt: string;
  employmentType: EmploymentType | null;
  nextMilestone: StaffMilestone | null;
}

export enum EmploymentType {
  REGULAR = 'REGULAR',
  PROBATIONARY = 'PROBATIONARY',
  TRAINEE = 'TRAINEE',
  PART_TIME = 'PART_TIME',
}

export enum SeparationReason {
  RESIGNED = 'RESIGNED',
  TERMINATED = 'TERMINATED',
}

export enum StaffCustomFieldType {
  TEXT = 'TEXT',
  DATE = 'DATE',
  NUMBER = 'NUMBER',
  CHOICE = 'CHOICE',
}

export interface StaffMilestone {
  kind: 'TRAINING_END' | 'PROBATION_END' | 'THIRD_MONTH_REVIEW' | 'REGULARIZATION';
  date: string;
}

export interface StaffCompensationEntry {
  id: string;
  staffMemberId: string;
  staffMemberDisplayName: string;
  workDate: string;
  salaryCents: MoneyCents;
  commissionCents: MoneyCents;
  personalCommissionCents: MoneyCents;
  dailyTotalCents: MoneyCents;
  locationId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StaffCompensationEntryListQuery {
  staffMemberId?: string;
  from?: string;
  to?: string;
}

export interface CreateStaffCompensationEntryInput {
  // One id per save. Sending the same id again returns the stored entry.
  clientGeneratedId?: string;
  staffMemberId: string;
  workDate: string;
  salaryCents: MoneyCents;
  commissionCents: MoneyCents;
  personalCommissionCents?: MoneyCents;
  loadAllowance?: { amountCents: MoneyCents };
}

export interface DailyGrossSalesSuggestion {
  workDate: string;
  hasBusinessDay: boolean;
  grossSalesCents: MoneyCents;
  suggestedCommissionCents: MoneyCents;
  personalCommissionRateCents: MoneyCents | null;
  suggestedPersonalCommissionCents: MoneyCents;
}

export interface UpdateStaffCompensationEntryInput {
  salaryCents: MoneyCents;
  commissionCents: MoneyCents;
  personalCommissionCents?: MoneyCents;
}

export enum CompensationAdjustmentKind {
  ADVANCE = 'ADVANCE',
  ALLOWANCE = 'ALLOWANCE',
  BONUS = 'BONUS',
}

export const ALLOWANCE_DESCRIPTION_PRESETS = [
  'Load allowance',
  'Transportation allowance',
  'Calamity allowance',
] as const;

export const BONUS_DESCRIPTION_PRESETS = [
  'Performance bonus',
  'Spot bonus',
] as const;

export interface StaffCompensationAdjustment {
  id: string;
  staffMemberId: string;
  staffMemberDisplayName: string;
  kind: CompensationAdjustmentKind;
  effectiveDate: string;
  amountCents: MoneyCents;
  description: string;
  locationId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StaffCompensationAdjustmentListQuery {
  staffMemberId?: string;
  from?: string;
  to?: string;
}

export interface CreateStaffCompensationAdjustmentInput {
  // One id per save. Sending the same id again returns the stored adjustment.
  clientGeneratedId?: string;
  staffMemberId: string;
  kind: CompensationAdjustmentKind;
  effectiveDate: string;
  amountCents: MoneyCents;
  description: string;
}

export interface UpdateStaffCompensationAdjustmentInput {
  effectiveDate: string;
  amountCents: MoneyCents;
  description: string;
}

export interface PayslipEntry {
  id: string;
  workDate: string;
  salaryCents: MoneyCents;
  commissionCents: MoneyCents;
  personalCommissionCents: MoneyCents;
  dailyTotalCents: MoneyCents;
}

export interface PayslipQuery {
  staffMemberId: string;
  from: string;
  to: string;
}

export interface PayslipAdjustmentGroup {
  kind: CompensationAdjustmentKind;
  description: string;
  totalCents: MoneyCents;
  effectiveDates: string[];
  itemCount: number;
  adjustmentIds: string[];
}

export interface PayslipSummary {
  staffMember: Pick<StaffMember, 'id' | 'displayName'>;
  from: string;
  to: string;
  entries: PayslipEntry[];
  adjustments: StaffCompensationAdjustment[];
  adjustmentGroups: PayslipAdjustmentGroup[];
  salaryTotalCents: MoneyCents;
  commissionTotalCents: MoneyCents;
  personalCommissionTotalCents: MoneyCents;
  personalCommissionRates: Array<{
    effectiveFrom: string;
    ratePerBandCents: MoneyCents;
  }>;
  grandTotalCents: MoneyCents;
  allowanceTotalCents: MoneyCents;
  bonusTotalCents: MoneyCents;
  advanceTotalCents: MoneyCents;
  earningsTotalCents: MoneyCents;
  netPayableCents: MoneyCents;
}

export interface StaffCommissionRate {
  id: string;
  staffMemberId: string;
  effectiveFrom: string;
  ratePerBandCents: MoneyCents;
  createdAt: string;
}

export interface CreateStaffCommissionRateInput {
  effectiveFrom: string;
  ratePerBandCents: MoneyCents;
}

export interface MaskedGovernmentId { isSet: boolean; last4: string | null }

export interface StaffGovernmentIds {
  sssNumber: string | null;
  philhealthNumber: string | null;
  pagibigNumber: string | null;
  tinNumber: string | null;
}

export interface StaffEmploymentTypeChange {
  id: string;
  employmentType: EmploymentType;
  effectiveDate: string;
  changedBy: { displayName: string; username: string };
  createdAt: string;
}

export interface StaffCustomFieldDefinition {
  id: string;
  label: string;
  fieldType: StaffCustomFieldType;
  choices: string[];
  sortOrder: number;
  isArchived: boolean;
  hasValues: boolean;
}

export interface StaffCustomFieldValue {
  definitionId: string;
  value: string;
}

export interface StaffEmploymentDetails {
  staffMemberId: string;
  startDate: string | null;
  trainingEndDate: string | null;
  probationEndDate: string | null;
  thirdMonthReviewDate: string | null;
  regularizationDate: string | null;
  employmentType: EmploymentType | null;
  endDate: string | null;
  separationReason: SeparationReason | null;
  birthDate: string | null;
  contactNumber: string | null;
  emergencyContactName: string | null;
  emergencyContactNumber: string | null;
  governmentIds: Record<keyof StaffGovernmentIds, MaskedGovernmentId>;
  typeHistory: StaffEmploymentTypeChange[];
  customFields: Array<StaffCustomFieldDefinition & { value: string | null }>;
}

export interface UpdateStaffEmploymentDetailsInput extends Partial<Omit<StaffEmploymentDetails, 'staffMemberId' | 'governmentIds' | 'typeHistory' | 'customFields'>> {
  employmentTypeEffectiveDate?: string;
  sssNumber?: string | null;
  philhealthNumber?: string | null;
  pagibigNumber?: string | null;
  tinNumber?: string | null;
}

export interface CreateStaffCustomFieldDefinitionInput {
  label: string;
  fieldType: StaffCustomFieldType;
  choices?: string[];
}

export interface UpdateStaffCustomFieldDefinitionInput {
  label?: string;
  fieldType?: StaffCustomFieldType;
  choices?: string[];
  sortOrder?: number;
  isArchived?: boolean;
}

export interface ScheduleShiftView {
  staffMemberId: string;
  displayName: string;
  /** False for someone who has left. Their shifts up to today stay. */
  isActive?: boolean;
  startMinute: number;
  endMinute: number;
}

export interface ScheduleDayView {
  date: string;
  eventNote: string | null;
  shifts: ScheduleShiftView[];
  dayOff: Array<{ staffMemberId: string; displayName: string }>;
}

export interface ScheduleWeekView {
  weekStartDate: string;
  source: 'SAVED' | 'COPIED' | 'EMPTY';
  copiedFromWeekStartDate: string | null;
  editable: boolean;
  /** Which save of this week it is. Null while the week is not saved. */
  version?: string | null;
  days: ScheduleDayView[];
}

export interface SaveScheduleWeekInput {
  /**
   * The version the changes were made on. Another save since then refuses this
   * one. Left out by an older page, which still replaces the week.
   */
  version?: string | null;
  days: Array<{
    date: string;
    eventNote: string | null;
    shifts: Array<{ staffMemberId: string; startMinute: number; endMinute: number }>;
  }>;
  /**
   * Shifts that were on the page and were taken out there. Without this, a
   * worked shift of someone who is inactive now stays.
   */
  removedShifts?: Array<{ date: string; staffMemberId: string }>;
}

export enum JournalSuggestionKind {
  NONE = 'NONE',
  RENT_PERCENT_OF_ROUNDED_GROSS = 'RENT_PERCENT_OF_ROUNDED_GROSS',
  CHAIR_FLAT_ABOVE_THRESHOLD = 'CHAIR_FLAT_ABOVE_THRESHOLD',
  /** Online sales, plus GCash received, less GCash sent (ADR 0037). */
  ONLINE_SALES = 'ONLINE_SALES',
}

export interface UpdateJournalSuggestionInput {
  suggestionKind:
    | JournalSuggestionKind.NONE
    | JournalSuggestionKind.ONLINE_SALES;
}

export interface JournalLedger {
  id: string;
  name: string;
  startDate: string;
  startingBalanceCents: MoneyCents;
  suggestionKind: JournalSuggestionKind;
  isBuiltIn: boolean;
  locationId: string | null;
  createdAt: string;
}

export interface JournalLedgerBalance extends JournalLedger {
  balanceCents: MoneyCents;
}

export interface JournalDeposit {
  id: string;
  ledgerId: string;
  businessDate: string;
  amountCents: MoneyCents;
  note: string | null;
  locationId: string | null;
  recordedByUserId: string;
  recordedAt: string;
  updatedByUserId: string;
  updatedAt: string;
}

export interface JournalWithdrawal {
  id: string;
  ledgerId: string;
  withdrawnOn: string;
  amountCents: MoneyCents;
  note: string | null;
  locationId: string | null;
  recordedByUserId: string;
  recordedAt: string;
  updatedByUserId: string;
  updatedAt: string;
}

export interface JournalSuggestionRate {
  id: string;
  ledgerId: string;
  effectiveFrom: string;
  rentPercentBasisPoints: number | null;
  chairAmountCents: MoneyCents | null;
  chairThresholdCents: MoneyCents | null;
  locationId: string | null;
  createdByUserId: string | null;
  createdAt: string;
}

export interface JournalMissingDay {
  businessDate: string;
  grossSalesCents: MoneyCents;
  suggestedAmountCents: MoneyCents | null;
  /** Only for a ledger that suggests from online sales. */
  gcash?: JournalGcashDay;
}

/** Where a suggestion from online sales comes from. */
export interface JournalGcashDay {
  onlineSalesCents: MoneyCents;
  receivedCents: MoneyCents;
  sentCents: MoneyCents;
  /** How much more went out than came in. The suggestion is then zero. */
  shortfallCents: MoneyCents;
}

export interface CreateJournalLedgerInput {
  name: string;
  startDate: string;
  startingBalanceCents?: MoneyCents;
}

/**
 * Moving `startDate` later is how an administrator stops chasing closed days
 * they will never record: days before it leave the missing-days list. The
 * starting balance then carries whatever was set aside before that date.
 */
export interface UpdateJournalLedgerInput {
  startDate: string;
  startingBalanceCents: MoneyCents;
}

export interface JournalDepositRowInput {
  businessDate: string;
  amountCents: MoneyCents;
  note?: string | null;
}

export interface CreateJournalDepositInput extends JournalDepositRowInput {
  // One id per save. Sending the same id again returns the stored deposit.
  clientGeneratedId?: string;
}

export interface UpdateJournalDepositInput {
  businessDate: string;
  amountCents: MoneyCents;
  note?: string | null;
}

export interface BulkCreateJournalDepositsInput {
  // One id for the whole batch, not one per deposit.
  clientGeneratedId?: string;
  deposits: JournalDepositRowInput[];
}

export interface CreateJournalWithdrawalInput {
  // One id per save. Sending the same id again returns the stored withdrawal.
  clientGeneratedId?: string;
  withdrawnOn: string;
  amountCents: MoneyCents;
  note?: string | null;
}

export interface UpdateJournalWithdrawalInput {
  withdrawnOn: string;
  amountCents: MoneyCents;
  note?: string | null;
}

export interface UpdateJournalSuggestionRateInput {
  rentPercentBasisPoints?: number;
  chairAmountCents?: MoneyCents;
  chairThresholdCents?: MoneyCents;
}

export interface SelectableStaffMember {
  id: string;
  displayName: string;
  requiresPin: boolean;
}

export interface ActiveCashier {
  id: string;
  displayName: string;
}

export interface ActiveCashierResponse {
  cashier: ActiveCashier | null;
}

export interface SelectActiveCashierInput {
  deviceId: string;
  staffMemberId: string;
  pin?: string;
}

export interface ClearActiveCashierInput {
  deviceId: string;
}

export type StaffMemberListSort = 'name' | 'active';

export type SortDirection = 'asc' | 'desc';

export interface StaffMemberListQuery {
  search?: string;
  active?: boolean;
  sort?: StaffMemberListSort;
  direction?: SortDirection;
}

export interface CreateStaffMemberInput {
  displayName: string;
  isActive?: boolean;
  locationId?: string | null;
  baseSalaryCents?: MoneyCents | null;
}

export interface UpdateStaffMemberInput {
  displayName?: string;
  isActive?: boolean;
  baseSalaryCents?: MoneyCents | null;
}

export interface CreateStaffAccountInput {
  username: string;
  displayName?: string;
  password: string;
  pin?: string;
}

export interface CreateStaffAccountResponse {
  username: string;
  displayName: string;
}

export interface UpdateStaffCredentialsInput {
  password?: string;
  pin?: string;
}

export interface UpdateStaffCredentialsResponse {
  staffMember: StaffMember;
  passwordChanged: boolean;
  pinChanged: boolean;
  pinSet: boolean;
}

export type ProductListSort = 'category' | 'name' | 'active';

export type StockCountPhase = 'open' | 'close';

export interface StockCount {
  id: string;
  locationId: string | null;
  businessDate: string;
  phase: StockCountPhase;
  submittedByStaffMemberId: string;
  submittedByNameSnapshot: string;
  shiftLeadStaffMemberId: string | null;
  shiftLeadNameSnapshot: string | null;
  // Free-text note added during the session, either phase. Null when none was
  // given. Immutable once submitted, like the counts it accompanies.
  notes: string | null;
  recordedAt: string;
  // Sales and deliveries up to this time are already in the count. A correction
  // keeps the time of the count it corrects.
  cutOffAt: string;
  lines: StockCountLine[];
}

/** Why a cup or lid count differs from what should be there (ADR 0035). */
export enum StockGapReason {
  DAMAGED = 'DAMAGED',
  SPILLED_OR_REMADE = 'SPILLED_OR_REMADE',
  EXTRA_GIVEN = 'EXTRA_GIVEN',
  USED_BY_STAFF = 'USED_BY_STAFF',
  ORDER_CHANGED = 'ORDER_CHANGED',
  DELIVERY_NOT_RECORDED = 'DELIVERY_NOT_RECORDED',
  DRINK_NOT_MADE = 'DRINK_NOT_MADE',
  EARLIER_COUNT_WRONG = 'EARLIER_COUNT_WRONG',
  UNKNOWN = 'UNKNOWN',
  OTHER = 'OTHER',
}

export interface StockCountLine {
  inventoryItemId: string;
  quantity: number | null;
  level: StockLevel | null;
  // How full the open one is, for an item counted by number that asks for it.
  openLevel?: StockLevel | null;
  // Quarters of a unit in storage. Null means storage was not counted.
  storageQuarters: number | null;
  // The unit of `storageQuarters`: a pack, or one of what is counted. Null on a
  // line from before sizes were saved.
  storageByPack?: boolean | null;
  // Counter plus storage, for an item counted by number with both counted.
  totalQuantity: number | null;
  // Note about this item during the count. Null when none was given. Distinct
  // from StockCount.notes, which is about the session as a whole.
  notes: string | null;
  // What should have been there when the count was saved. Only for a cup or lid
  // compared with sales, with both places counted. An older server leaves out
  // these three.
  expectedQuantity?: number | null;
  gapReason?: StockGapReason | null;
  gapReasonNotes?: string | null;
  // False when the expected number did not load, so nobody asked for a reason.
  numberShown?: boolean;
}

export interface StockMovement {
  id: string;
  locationId: string | null;
  businessDate: string;
  inventoryItemId: string;
  type: MovementType;
  quantity: number;
  // What `quantity` is in. Null means in the item's own unit, one by one.
  baseUnit?: StockBaseUnit | null;
  recordedByStaffMemberId: string | null;
  recordedByNameSnapshot: string | null;
  reason: string | null;
  recordedAt: string;
}

export interface CurrentOpenBusinessDay {
  /** Missing without an open day, and from an API older than the page. */
  id?: string;
  isOpen: boolean;
  businessDate: string | null;
  dayType: DayType | null;
  openingFloatCents: MoneyCents | null;
  openedByDisplayName: string | null;
  openedAt: string | null;
}

export interface BusinessDayListItem {
  id: string;
  businessDate: string;
  status: TradingDayStatus;
}

export interface BusinessDayList {
  items: BusinessDayListItem[];
  currentOpenBusinessDayId: string | null;
}

export interface OpenBusinessDayInput {
  /** Left out, the server opens its own date in the shop. */
  businessDate?: string;
  dayType: DayType;
  openingFloatCents: MoneyCents;
  openedByStaffMemberId: string;
}

export interface CloseBusinessDayInput {
  clientGeneratedId: string;
  actualCashCents: MoneyCents;
  varianceReason?: string | null;
  closedByStaffMemberId: string;
  /** The figure on the screen when the person confirmed. */
  expectedCashCents?: MoneyCents | null;
}

/** Tells the closing screen which refusal it received. */
export const CloseRefusal = {
  PARKED_ORDERS: 'PARKED_ORDERS',
  EXPECTED_CASH_CHANGED: 'EXPECTED_CASH_CHANGED',
  OTHER_DAY_OPEN: 'OTHER_DAY_OPEN',
} as const;

/** The refusal for a day that is too old to open, or in the future. */
export const BUSINESS_DATE_OUT_OF_RANGE = 'BUSINESS_DATE_OUT_OF_RANGE';

export interface TradingDayClosingSummary {
  isOpen: boolean;
  businessDate: string | null;
  openingFloatCents: MoneyCents | null;
  cashSalesCents: MoneyCents | null;
  onlineSalesCents: MoneyCents | null;
  grossSalesCents: MoneyCents | null;
  cashTipsCents: MoneyCents | null;
  cashInCents: MoneyCents | null;
  cashOutCents: MoneyCents | null;
  cashExpensesCents: MoneyCents | null;
  outstandingChangeCents: MoneyCents | null;
  expectedCashCents: MoneyCents | null;
  packaging: ClosingPackagingRow[];
  hasClosingStockCount: boolean;
}

/** A cup or lid on the Close Day screen (ADR 0035). */
export type ClosingPackagingRow = Partial<PackagingReconciliationRow> &
  Pick<
    PackagingReconciliationRow,
    'inventoryItemId' | 'itemName' | 'expectedQty' | 'actualQty' | 'varianceQty'
  > & {
    /** There is an expected number. Staff see it once the item is counted. */
    expectedAfterCount?: boolean;
  };

export interface InventoryStaffOption {
  id: string;
  displayName: string;
}

export interface CountSheetItem extends Partial<StockItemSizes> {
  id: string;
  name: string;
  size: string | null;
  unit: string;
  countMethod: CountMethod;
  critical: boolean;
  // A cup or lid that is compared with sales. Staff always count it themselves.
  reconciled: boolean;
  // Category the count sheet groups this item under. Carried on the item
  // rather than as a nested list so the sheet stays a flat, ordered array.
  categoryId: string;
  categoryName: string;
  // The newest storage answer for this item, from any earlier count. Null when
  // it was counted in another unit than today, or by pack for a counted item.
  lastStorageQuarters: number | null;
  // The same for a counted item that is stored by pack. It has its own field so
  // that a page from before packs never shows 3 packs as 3 pieces.
  lastStoragePackQuarters?: number | null;
  // The business day of that count.
  lastStorageDate: string | null;
  // Closing only: it is in a recipe, so there can be a suggestion (ADR 0041).
  suggestAtClosing?: boolean;
}

export interface SubmittedStockCountLine extends StockCountLine {
  itemName: string;
}

export interface SubmittedStockCount extends Omit<StockCount, 'lines'> {
  lines: SubmittedStockCountLine[];
}

export interface CountSheet {
  businessDay: CurrentOpenBusinessDay;
  phase: StockCountPhase;
  items: CountSheetItem[];
  submittedCount: SubmittedStockCount | null;
  // The last submitted closing count, offered to the opening sheet as a
  // starting point. Null when none exists, and always null on the closing
  // sheet.
  lastClosingCount: SubmittedStockCount | null;
  /** Missing from a server older than the page. Always null on the opening sheet. */
  countAgain?: CountAgain | null;
}

/**
 * Set when the open day was opened again after its last closing count. A new
 * count then says what is there now. A correction says what was there then.
 */
export interface CountAgain {
  /** The new count sends it back. */
  reopeningId: string;
  /** A later day was opened already, so a new count is refused. */
  laterBusinessDate: string | null;
  /** The closing count was corrected after the day was opened again. */
  correctedSince?: boolean;
}

export interface SubmitStockCountLineInput {
  inventoryItemId: string;
  // At the counter: a number or a level, matching how the item is counted.
  quantity?: number;
  level?: StockLevel;
  // How full the open one is. Null means asked and not answered, left out means
  // that the page did not ask.
  openLevel?: StockLevel | null;
  // Left out means "not counted". In a correction it keeps the saved answer.
  storageQuarters?: number | null;
  // For an item counted by number: the page asked for packs. Left out means it
  // asked for single pieces, as every older page does.
  storageByPack?: boolean;
  notes?: string | null;
  // Closing only: what staff did with the suggestion on the screen. The server
  // works the amounts out itself. Left out means that they saw none.
  suggestionResponse?: SuggestionResponse;
  // Only kept when the saved count has a gap that the reason fits. In a
  // correction, null takes the saved reason away.
  gapReason?: StockGapReason | null;
  gapReasonNotes?: string | null;
}

/** Asks for the expected numbers of items with both places counted. */
export interface ExpectedAmountsInput {
  businessDate?: string;
  phase: StockCountPhase;
  // Set while staff count again, as in SubmitStockCountInput.
  reopeningId?: string;
  lines: {
    inventoryItemId: string;
    quantity: number;
    storageQuarters: number;
  }[];
}

export interface ExpectedAmounts {
  lines: {
    inventoryItemId: string;
    // Null when there is no earlier full count to start from.
    expectedQuantity: number | null;
  }[];
}

export interface SubmitStockCountInput {
  // One id per save. Sending the same id again returns the stored count.
  clientGeneratedId?: string;
  // The day on the screen. The count is refused when another day is open.
  businessDate?: string;
  phase: StockCountPhase;
  submittedByStaffMemberId: string;
  shiftLeadStaffMemberId?: string | null;
  notes?: string | null;
  // Set by "Record another count": the count on screen that this one corrects.
  // Absent for a first count.
  correctsStockCountId?: string | null;
  // Set by "Count again": the reopening on the count sheet. When someone saved a
  // newer closing count since, nothing is saved: 409 NEWER_COUNT_SAVED. When the
  // day was closed and opened once more: 409 DAY_OPENED_AGAIN.
  reopeningId?: string;
  // The saved count that the page showed, or null when it showed none. When
  // someone saved another one since, nothing is saved: 409 NEWER_COUNT_SAVED. An
  // older page leaves it out, and "Count again" goes by `reopeningId`.
  seenStockCountId?: string | null;
  lines: SubmitStockCountLineInput[];
}

export interface CreateStockMovementInput {
  // One id per save. Sending the same id again returns the stored movement.
  clientGeneratedId?: string;
  inventoryItemId: string;
  type: MovementType;
  quantity: number;
  // Set when `quantity` is an amount in pieces, ml or g, worked out from packs.
  // Left out in a correction of the same item, it keeps the saved unit.
  baseUnit?: StockBaseUnit | null;
  recordedByStaffMemberId?: string | null;
  reason?: string | null;
  // The deliveries of this item on the open day that the person has seen. When
  // it is sent and there is another one, nothing is saved and the answer is a
  // StockMovementLikelyRepeat.
  seenDeliveryIds?: string[];
  // The open day that the person sees. When another day is open, nothing is
  // saved and the answer is 409 OTHER_DAY_OPEN.
  businessDate?: string;
}

// The corrected values in full. Quantity 0 means the entry should not count.
export type CorrectStockMovementInput = Omit<
  CreateStockMovementInput,
  'seenDeliveryIds' | 'businessDate'
>;

export interface StockMovementListItem extends StockMovement {
  itemName: string;
  correctsStockMovementId: string | null;
  // Set when a later row corrects this one. Totals leave such a row out.
  correctedByStockMovementId: string | null;
}

export interface StockMovementList {
  businessDay: CurrentOpenBusinessDay;
  movements: StockMovementListItem[];
}

export interface StockMovementLikelyRepeat {
  reason: 'LIKELY_REPEAT';
  repeats: StockMovementListItem[];
}

export interface StockMovementHistoryQuery {
  from?: string;
  to?: string;
  inventoryItemId?: string;
  type?: MovementType;
  page?: number;
}

export interface StockMovementHistoryEntry extends StockMovementListItem {
  // Its business day is open now, which includes a day that was opened again.
  canCorrect: boolean;
  // The entries it replaced, newest first. No total uses them.
  replaced: StockMovementListItem[];
}

export interface StockMovementHistory {
  entries: StockMovementHistoryEntry[];
  page: number;
  pageSize: number;
  totalEntries: number;
  totalPages: number;
}

export type RestockStatus =
  | 'URGENT'
  | 'LOW'
  | 'BELOW_PAR'
  | 'ENOUGH';

export interface RestockTask extends StockAmount {
  status: RestockStatus;
}

export interface RestockBuyTask extends BuyAmount {
  status: RestockStatus;
}

export interface RestockStatusRow extends Partial<StockItemSizes> {
  inventoryItemId: string;
  itemName: string;
  critical: boolean;
  countMethod: CountMethod;
  // At the counter.
  quantity: number | null;
  level: StockLevel | null;
  openLevel?: StockLevel | null;
  storageQuarters?: number | null;
  // How storage was counted in this count. `storageByPack` is how it is today.
  countedByPack?: boolean;
  totalQuantity?: number | null;
  size?: string | null;
  unit?: string;
  // The business day and the kind of the count this row comes from.
  countedOn?: string;
  countedPhase?: StockCountPhase;
  // What to take from storage, and what to buy. An item can need both.
  refill?: RestockTask | null;
  buy?: RestockBuyTask | null;
  // STORAGE_LOW: only the owner's storage limit asks for it.
  buyReason?: 'BELOW_TARGET' | 'STORAGE_LOW' | null;
  // Why the app cannot tell if (more) must be bought. `refill` can still be set,
  // and `buy` by the owner's storage limit. COUNT_FIRST: staff count this cup or
  // lid again before they see a number, so the row has none (ADR 0035).
  // NOT_COUNTED_YET: no count has this item, so the row has no `countedOn`.
  reason?: NoRestockReason | 'COUNT_FIRST' | 'NOT_COUNTED_YET' | null;
  // Quantity-counted items carry a numeric par; level-counted items carry a
  // level-valued par. Exactly one side is populated, matching countMethod.
  par: number | null;
  parLevel: StockLevel | null;
  // The worse of `refill` and `buy`. With neither known, or without a target, the
  // counter counts too.
  status: RestockStatus;
  // The counter's note about this item on the count this row came from.
  notes: string | null;
  // Only on the owner's Buy list, for an item that was not fully counted when it
  // should have been. Everything else on the row is still from its last count.
  estimate?: StockEstimate | null;
}

/** Worked out from the last full count (ADR 0041). It is never a count. */
export interface StockEstimate {
  // Counter and storage together, in 240ths of a base unit. Never below zero.
  parts: number;
  // The day whose count left it out, and the place when it was half counted.
  notCountedOn: string;
  missingPlace: 'COUNTER' | 'STORAGE' | null;
  // Products without a recipe. There can be less than the estimate says.
  mayBeTooHighFor: string[];
  // Null with a target: the expected total reaches it.
  buy: RestockBuyTask | null;
  // The owner's storage limit needs the storage alone. That is not known when staff
  // did not count it, or could have filled the counter from it since.
  storageLimitNotChecked: boolean;
}

export interface RestockStatusResult {
  businessDay: CurrentOpenBusinessDay;
  hasCount: boolean;
  selectedPhase: StockCountPhase | null;
  selectedCountId: string | null;
  selectedCountRecordedAt: string | null;
  rows: RestockStatusRow[];
}

/** One item in one count. The total is null until both places are counted. */
export interface StockPlacesCount {
  counterQty: number | null;
  storageQty: number | null;
  totalQty: number | null;
}

/** The count that the expected number starts from. */
export interface StockStartingPoint {
  qty: number;
  phase: StockCountPhase;
  businessDate: string;
}

export interface PackagingReconciliationRow {
  inventoryItemId: string;
  itemName: string;
  // COUNTER_ONLY: days before the shop started to count storage (ADR 0030).
  basis?: 'COUNTER_ONLY' | 'COUNTER_AND_STORAGE';
  openingCount?: StockPlacesCount | null;
  closingCount?: StockPlacesCount | null;
  // Often the opening count, or an earlier count when that one is not full.
  startingPoint?: StockStartingPoint | null;
  openingQty: number | null;
  // Deliveries, wastage and sales between the starting point and the closing
  // count. Without a starting point: those of the day.
  deliveriesQty: number;
  wastageQty: number;
  soldQty: number;
  expectedQty: number | null;
  actualQty: number | null;
  varianceQty: number | null;
}

/** What was entered, changed or voided after a count (ADR 0035). */
export type LaterStockChange =
  | 'SALE_ENTERED'
  | 'SALE_VOIDED'
  | 'DELIVERY'
  | 'WASTAGE';

/** One cup or lid in one count, for the owner (ADR 0035). */
export interface StockGapRow {
  inventoryItemId: string;
  itemName: string;
  size: string | null;
  unit: string;
  state: 'COUNTED' | 'HALF_COUNTED' | 'NOT_COUNTED';
  // The place that a half-counted item is missing.
  missingPlace: 'COUNTER' | 'STORAGE' | null;
  countedQty: number | null;
  // As saved with the count. An estimate when the item was not fully counted.
  expectedQty: number | null;
  gapQty: number | null;
  // Staff saw the gap and were asked for a reason.
  reasonAsked: boolean;
  // Staff never saw the gap, because the expected number did not load.
  numberNotLoaded: boolean;
  reason: StockGapReason | null;
  reasonNotes: string | null;
  // Counter plus storage as first entered, when the expected number was shown.
  firstQty: number | null;
  // Null when the first value is the total of a corrected count.
  firstSeenAt: string | null;
  // Set when the number that staff saw first was another one than `expectedQty`.
  firstExpectedQty?: number | null;
  // Set when a sale or a delivery of the day was corrected after the count.
  laterExpectedQty: number | null;
  // Set when only this explains `laterExpectedQty`.
  laterChange?: LaterStockChange | null;
  // The largest gap of a count that a new count of the same day replaced.
  earlierCountGapQty?: number | null;
}

export interface StockGapCount {
  phase: StockCountPhase;
  submittedByNameSnapshot: string;
  recordedAt: string;
  // The day was opened again after an earlier closing count.
  isCountAgain?: boolean;
  rows: StockGapRow[];
}

/** Expected numbers that staff saw for a count that nobody saved. */
export interface StockGapSeen {
  phase: StockCountPhase;
  // Staff began to count again on a day that was opened again.
  isCountAgain?: boolean;
  // The first one seen comes first.
  items: {
    inventoryItemId: string;
    itemName: string;
    size: string | null;
    firstQty: number;
    expectedQty: number;
    seenAt: string;
  }[];
}

/** The newest opening and closing count of a day, when there is one. */
export interface StockGapsReport {
  businessDate: string;
  counts: StockGapCount[];
  seenWithoutCount: StockGapSeen[];
}

export interface DailyInventoryItemNote {
  inventoryItemId: string;
  itemName: string;
  notes: string;
}

// The notes from one submitted count, attributed. A phase can appear more than
// once: counts are append-only, so a correction is a new row carrying its own
// notes, and the back office shows the sequence rather than silently
// preferring one.
export interface DailyInventoryCountNote {
  stockCountId: string;
  phase: StockCountPhase;
  // The session-level note. Null when the counter only annotated items — such
  // a count still appears, because its item notes are the point.
  notes: string | null;
  // Per-item notes from this count, ordered by item name.
  itemNotes: DailyInventoryItemNote[];
  submittedByNameSnapshot: string;
  recordedAt: string;
  // True when this count corrects an earlier one, so the reader can tell an
  // amended note from a first submission.
  isCorrection: boolean;
}

export interface DailyInventoryReport {
  businessDate: string;
  locationId: string | null;
  hasInventoryInformation: boolean;
  // A completed sale of any product, also one without a cup.
  hasSales?: boolean;
  reconciliation: PackagingReconciliationRow[];
  restock: RestockStatusResult;
  // Only counts carrying a session note or at least one item note, oldest
  // first.
  countNotes: DailyInventoryCountNote[];
}

export enum OrderStatus {
  PARKED = 'PARKED',
  COMPLETED = 'COMPLETED',
}

export enum ServiceType {
  DINE_IN = 'DINE_IN',
  TAKE_OUT = 'TAKE_OUT',
}

export enum LineDiscountKind {
  NONE = 'NONE',
  PWD = 'PWD',
  SENIOR = 'SENIOR',
}

export enum LinePreference {
  SWEETER = 'SWEETER',
  STRONGER = 'STRONGER',
  LESS_SWEET = 'LESS_SWEET',
  LESS_ICE = 'LESS_ICE',
}

export interface Order {
  id: string;
  clientGeneratedId: string;
  locationId: string | null;
  tradingDayId: string;
  cashierStaffMemberId: string | null;
  cashierNameSnapshot: string | null;
  kind: 'PURCHASE' | 'VOID';
  correctsSaleId: string | null;
  dayOrderNumber: number;
  status: OrderStatus;
  customerName: string | null;
  serviceType: ServiceType;
  subtotalCents: MoneyCents;
  discountCents: MoneyCents;
  freeUpsizeCents: MoneyCents;
  taxCents: MoneyCents;
  totalCents: MoneyCents;
  cashTipCents: MoneyCents;
  cashReceivedCents: MoneyCents | null;
  changeOwedCents: MoneyCents;
  changeSettledAt: string | null;
  completedAt: string | null;
  voidReason: string | null;
  recordedAt: string;
  payments: SalePayment[];
  lines: LineItem[];
}

export interface LineItem {
  id: string;
  productVariantId: string;
  quantity: number;
  unitPriceCents: MoneyCents;
  lineGrossCents: MoneyCents;
  discountKind: LineDiscountKind;
  discountCents: MoneyCents;
  preferences: LinePreference[];
  preferenceNote: string | null;
  freeUpsizeCount: number;
  freeUpsizeCents: MoneyCents;
  freeUpsizeEligible: boolean;
  /** Drinks handed over for each one sold. Older answers leave these out. */
  packagingServingsSnapshot?: number;
  takesShots?: boolean;
  shotChange?: number;
  lineTotalCents: MoneyCents;
  productNameSnapshot: string;
  variantNameSnapshot: string;
}

export interface OrderLineInput {
  // One id per tap, reused only when that tap is retried. Not the order's own id.
  requestId?: string;
  productVariantId: string;
  quantity?: number;
  discountKind?: LineDiscountKind;
  preferences?: LinePreference[];
  preferenceNote?: string | null;
  freeUpsizeCount?: number;
}

export interface CreateOrderInput extends OrderLineInput {
  clientGeneratedId: string;
  deviceId: string;
  customerName?: string | null;
  serviceType?: ServiceType;
}

// Body of the one-step quantity changes. One id per tap, as for a new line.
export interface OrderLineStepInput {
  requestId?: string;
}

export interface UpdateOrderInput {
  customerName?: string | null;
  serviceType?: ServiceType;
}

export interface UpdateOrderLineInput {
  quantity?: number;
  discountKind?: LineDiscountKind;
  preferences?: LinePreference[];
  preferenceNote?: string | null;
  freeUpsizeCount?: number;
  /** Only for a line that takes shots. */
  shotChange?: number;
}

export interface CompleteOrderInput {
  /** One id per payment attempt, reused only when that attempt is retried. */
  completionId?: string;
  payments: Array<{
    method: PaymentMethod;
    amountCents: MoneyCents;
  }>;
  cashReceivedCents?: MoneyCents | null;
  cashTipCents?: MoneyCents;
  changeOwedCents?: MoneyCents;
}

export interface VoidOrderInput {
  clientGeneratedId: string;
  deviceId: string;
  voidReason: string;
}

export enum TradingDayStatus {
  OPEN = 'OPEN',
  CLOSED = 'CLOSED',
}

export enum PaymentMethod {
  CASH = 'CASH',
  ONLINE = 'ONLINE',
}

export interface TradingDay {
  id: string;
  locationId: string | null;
  businessDate: string;
  status: TradingDayStatus;
  dayType: DayType;
  openedAt: string;
  closedAt: string | null;
  openingFloatCents: MoneyCents;
  openedByStaffMemberId: string;
  closedByStaffMemberId: string | null;
}

export interface CashCount {
  id: string;
  tradingDayId: string;
  countedCents: MoneyCents;
  countedAt: string;
  countedByStaffMemberId: string;
}

export enum CashMovementKind {
  CASH_IN = 'CASH_IN',
  CASH_OUT = 'CASH_OUT',
  EXPENSE = 'EXPENSE',
}

/** Why cash moved. Sent and received are the GCash of the shop (ADR 0037). */
export enum CashMovementPurpose {
  ORDINARY = 'ORDINARY',
  /** The customer gave cash, so the drawer goes up. Always `CASH_IN`. */
  GCASH_SENT = 'GCASH_SENT',
  /** The customer sent GCash, so the drawer goes down. Always `CASH_OUT`. */
  GCASH_RECEIVED = 'GCASH_RECEIVED',
}

export interface CashMovement {
  id: string;
  tradingDayId: string;
  amendsCashMovementId: string | null;
  supersededByCashMovementId: string | null;
  kind: CashMovementKind;
  /** Missing from an API without GCash swaps. It then means `ORDINARY`. */
  purpose?: CashMovementPurpose;
  amountCents: MoneyCents;
  /** Empty when staff wrote nothing about an expense or a GCash swap. */
  description: string;
  /** The button's name when the entry was saved, or the typed words of an old entry. */
  category: string | null;
  /** Missing on an entry from before the expense buttons. */
  expenseCategoryId?: string | null;
  /** Who took salary from the drawer. */
  salaryStaffMemberId?: string | null;
  salaryStaffName?: string | null;
  recordedByStaffMemberId: string | null;
  recordedByNameSnapshot: string | null;
  recordedAt: string;
}

export interface CreateCashMovementInput {
  clientGeneratedId: string;
  /**
   * The open day on the screen. When another day is open, nothing is saved. A
   * page from before this field sends none.
   */
  businessDate?: string;
  kind: CashMovementKind;
  /**
   * A new entry without it is ordinary. A correction without it keeps the
   * purpose of the entry that it corrects.
   */
  purpose?: CashMovementPurpose;
  amountCents: MoneyCents;
  /** Optional for a GCash swap, and for most expenses. */
  description?: string | null;
  /** Only a page from before the expense buttons sends typed words. */
  category?: string | null;
  /** Required for an expense. */
  expenseCategoryId?: string | null;
  /** Required for a category with `needsStaffName`. */
  salaryStaffMemberId?: string | null;
  recordedByStaffMemberId?: string | null;
}

export interface ExpenseReadyAmount {
  /** Such as "Both", when one button has several amounts. */
  label: string | null;
  amountCents: MoneyCents;
}

/** An Advance near the date of a drawer entry. It may be the same money. */
export interface NearbyAdvance {
  id: string;
  effectiveDate: string;
  amountCents: MoneyCents;
  description: string;
  /** It came from another drawer entry, so it is often other money. */
  fromDrawer: boolean;
}

interface DrawerSalaryEntryBase {
  /** The newest version of the entry. An answer names this version. */
  id: string;
  businessDate: string;
  /** Staff can still correct the entry. */
  dayIsOpen: boolean;
  amountCents: MoneyCents;
  description: string;
  recordedByName: string | null;
}

/** Salary taken from the drawer that is not in anybody's pay. */
export interface UnconfirmedDrawerSalary extends DrawerSalaryEntryBase {
  status: 'UNCONFIRMED';
  staffMemberId: string;
  staffMemberName: string;
  staffMemberIsActive: boolean;
  nearbyAdvances: NearbyAdvance[];
}

/** A drawer entry that was corrected after the owner confirmed it. */
export interface ChangedDrawerSalary extends DrawerSalaryEntryBase {
  status: 'CHANGED';
  /** Missing when the entry is no longer salary. */
  staffMemberId: string | null;
  staffMemberName: string | null;
  /** The button it has now. Missing when it is no longer an expense. */
  category: string | null;
  confirmed: {
    amountCents: MoneyCents;
    staffMemberName: string;
  };
  /** The Advance as it is now. The owner can have edited it. */
  advance: {
    id: string;
    amountCents: MoneyCents;
    staffMemberId: string;
    effectiveDate: string;
  };
}

export type DrawerSalaryEntry = UnconfirmedDrawerSalary | ChangedDrawerSalary;

/** The Advance that Confirm made. */
export interface DrawerSalaryAdvance {
  id: string;
  staffMemberId: string;
  staffMemberName: string;
  amountCents: MoneyCents;
  effectiveDate: string;
  description: string;
}

export interface ConfirmDrawerSalaryInput {
  clientGeneratedId: string;
}

export enum DrawerSalaryAnswer {
  /** Take the entry off the list. Pay does not change. */
  NOT_SALARY = 'NOT_SALARY',
  /** The entry changed, and the Advance stays as it is. */
  KEEP_ADVANCE = 'KEEP_ADVANCE',
}

export interface AnswerDrawerSalaryInput {
  answer: DrawerSalaryAnswer;
}

/** One expense button, as staff see it. */
export interface ExpenseCategory {
  id: string;
  name: string;
  needsStaffName: boolean;
  needsDescription: boolean;
  readyAmounts: ExpenseReadyAmount[];
}

/** One expense button, as the owner sees it. */
export interface ManagedExpenseCategory extends ExpenseCategory {
  isHidden: boolean;
}

export interface CreateExpenseCategoryInput {
  clientGeneratedId: string;
  name: string;
  readyAmounts: ExpenseReadyAmount[];
}

export interface UpdateExpenseCategoryInput {
  name?: string;
  isHidden?: boolean;
  /** Replaces the whole list. */
  readyAmounts?: ExpenseReadyAmount[];
}

/** A category that an old expense can get. */
export type OldExpenseCategory = Pick<
  ManagedExpenseCategory,
  'id' | 'name' | 'isHidden' | 'needsStaffName'
>;

/** All old expenses with the same words, whatever their capitals and spaces. */
export interface OldExpenseWording {
  /** The same for the same words. */
  id: string;
  /** The category that staff typed, if any. */
  category: string | null;
  /** Can be empty. */
  description: string;
  entryCount: number;
  totalCents: MoneyCents;
  firstDate: string;
  lastDate: string;
  /** Null while one of the expenses has no category. */
  savedCategoryId: string | null;
  /** Only for a wording without a saved category. */
  suggestedCategoryId: string | null;
}

export interface OldExpenseList {
  /** In the order of the buttons, hidden ones included. */
  categories: OldExpenseCategory[];
  /** Most used first. */
  wordings: OldExpenseWording[];
}

/** This many still fit in the 100 kB of a request that the server reads. */
export const MOST_OLD_EXPENSE_CHOICES = 900;

export interface SortOldExpensesInput {
  choices: { wordingId: string; expenseCategoryId: string }[];
}

/** The entry that it corrects has the day. */
export type AmendCashMovementInput = Omit<
  CreateCashMovementInput,
  'businessDate'
>;

export interface CashMovementList {
  businessDay: CurrentOpenBusinessDay;
  movements: CashMovement[];
}

export interface DayClosing {
  id: string;
  tradingDayId: string;
  cashCountId: string;
  openingFloatCents: MoneyCents;
  cashSalesCents: MoneyCents;
  onlineSalesCents: MoneyCents;
  cashTipsCents: MoneyCents;
  cashInCents: MoneyCents;
  cashOutCents: MoneyCents;
  cashExpensesCents: MoneyCents;
  outstandingChangeCents: MoneyCents;
  expectedCashCents: MoneyCents;
  actualCashCents: MoneyCents;
  varianceCents: MoneyCents;
  varianceReason: string | null;
  closedByStaffMemberId: string;
  closedByNameSnapshot: string;
  closedAt: string;
  lines: DayClosingLine[];
}

export interface DayClosingLine {
  id: string;
  dayClosingId: string;
  inventoryItemId: string;
  itemNameSnapshot: string;
  /** The item's size today: a closing does not keep a copy of it. */
  size?: string | null;
  // Staff get only the difference, so these two are null for them.
  expectedQty: number | null;
  actualQty: number | null;
  varianceQty: number | null;
}

export interface LatestDayClosing {
  closing: (DayClosing & { businessDate: string }) | null;
}

export interface SalePayment {
  id: string;
  saleId: string;
  method: PaymentMethod;
  amountCents: MoneyCents;
}

export interface DailyReconciliation {
  tradingDayId: string;
  date: string;
  status: 'open' | 'closed';
  openingFloatCents: MoneyCents;
  cashSalesCents: MoneyCents;
  onlineSalesCents: MoneyCents;
  grossSalesCents: MoneyCents;
  tipsCents: MoneyCents;
  cashInCents: MoneyCents;
  cashOutCents: MoneyCents;
  cashExpensesCents: MoneyCents;
  outstandingChangeCents: MoneyCents;
  expectedCashCents: MoneyCents;
  actualCashCents: MoneyCents | null;
  varianceCents: MoneyCents | null;
  // What staff wrote when closing with a cash discrepancy. Null while the day
  // is open, or when it closed without one.
  varianceReason: string | null;
}

export interface ProductSales {
  productId: string;
  productName: string;
  quantitySold: number;
  cupsSold: number;
  revenueCents: MoneyCents;
}

export interface SalesReportTotals {
  grossSalesCents: MoneyCents;
  cashSalesCents: MoneyCents;
  onlineSalesCents: MoneyCents;
  tipsCents: MoneyCents;
}

export interface SalesRangeReport {
  from: string;
  to: string;
  totals: SalesReportTotals;
  dailyReconciliation: DailyReconciliation[];
  topProducts: ProductSales[];
  /** Null while no stock item has a coffee shot amount. */
  shotChanges?: ShotChangeSales[] | null;
}

export interface ExpenseReportItem {
  id: string;
  businessDate: string;
  dayStatus: 'open' | 'closed';
  recordedAt: string;
  category: string | null;
  description: string;
  amountCents: MoneyCents;
  /** Who took salary from the drawer. */
  salaryStaffName?: string | null;
  recordedByName: string | null;
  amended: boolean;
}

export interface ExpenseCategoryTotal {
  category: string | null;
  entryCount: number;
  totalCents: MoneyCents;
}

export interface ExpenseReport {
  from: string;
  to: string;
  totalCents: MoneyCents;
  byCategory: ExpenseCategoryTotal[];
  items: ExpenseReportItem[];
  /** For all dates. Missing from an API that cannot sort old expenses. */
  withoutCategoryCount?: number;
}

export interface DashboardSalesTrend {
  date: string;
  cashSalesCents: MoneyCents;
  onlineSalesCents: MoneyCents;
}

export interface DashboardTradingDaySummary {
  date: string;
  status: 'open' | 'closed';
  orderCount: number;
  grossSalesCents: MoneyCents;
  cashSalesCents: MoneyCents;
  onlineSalesCents: MoneyCents;
  averageOrderValueCents: MoneyCents;
  cashTipsCents: MoneyCents;
}

export interface ReportingDashboard {
  summary: DashboardTradingDaySummary | null;
  salesTrend: DashboardSalesTrend[];
  topProducts: ProductSales[];
}

export type OrderHistoryStatus = 'Parked' | 'Completed' | 'Void';

export type OrderHistoryPaymentMethod = 'Cash' | 'Online' | 'Split';

export type OrderHistoryListSort =
  | 'businessDay'
  | 'orderNumber'
  | 'status'
  | 'total'
  | 'completedAt';

export interface OrderHistoryListQuery {
  status?: OrderHistoryStatus;
  paymentMethod?: OrderHistoryPaymentMethod;
  serviceType?: ServiceType;
  search?: string;
  sort?: OrderHistoryListSort;
  direction?: SortDirection;
  page?: number;
  pageSize?: 5 | 10 | 25 | 50;
}

export interface OrderHistoryListItem {
  id: string;
  businessDay: string;
  dayOrderNumber: number;
  customerName: string | null;
  serviceType: ServiceType;
  status: OrderHistoryStatus;
  paymentMethod: OrderHistoryPaymentMethod | null;
  totalCents: MoneyCents;
  tipCents: MoneyCents;
  changeOwedCents: MoneyCents;
  changeSettled: boolean | null;
  completedAt: string | null;
}

export interface OrderHistoryList {
  items: OrderHistoryListItem[];
  page: number;
  pageSize: 5 | 10 | 25 | 50;
  totalItems: number;
  totalPages: number;
}

export interface OrderHistoryLine {
  id: string;
  productName: string;
  size: string;
  quantity: number;
  preferences: LinePreference[];
  /** Older answers of the API leave both out. */
  shotChange?: number;
  servings?: number;
  preferenceNote: string | null;
  discountKind: LineDiscountKind;
  discountCents: MoneyCents;
  lineTotalCents: MoneyCents;
}

export interface OrderHistoryDetail {
  id: string;
  /** The capture-side key that `POST /orders/:clientGeneratedId/void` takes. */
  clientGeneratedId: string;
  businessDay: string;
  dayOrderNumber: number;
  customerName: string | null;
  status: OrderHistoryStatus;
  serviceType: ServiceType;
  paymentMethod: OrderHistoryPaymentMethod | null;
  lines: OrderHistoryLine[];
  subtotalCents: MoneyCents;
  totalDiscountCents: MoneyCents;
  totalCents: MoneyCents;
  cashPortionCents: MoneyCents | null;
  onlinePortionCents: MoneyCents | null;
  tipCents: MoneyCents;
  cashReceivedCents: MoneyCents | null;
  changeOwedCents: MoneyCents;
  changeSettledAt: string | null;
  completedAt: string | null;
  voidReason: string | null;
}

export interface StaffOrderLedgerQuery {
  status?: OrderHistoryStatus;
  paymentMethod?: OrderHistoryPaymentMethod;
  search?: string;
}

export interface StaffOrderLedgerOrder {
  id: string;
  clientGeneratedId: string;
  dayOrderNumber: number;
  customerName: string | null;
  serviceType: ServiceType;
  cashierName: string | null;
  status: OrderHistoryStatus;
  paymentMethod: OrderHistoryPaymentMethod | null;
  completedAt: string | null;
  totalCents: MoneyCents;
  lines: OrderHistoryLine[];
  cashPortionCents: MoneyCents | null;
  onlinePortionCents: MoneyCents | null;
  cashReceivedCents: MoneyCents | null;
  expectedChangeCents: MoneyCents | null;
  voidReason: string | null;
  changeOwedCents: MoneyCents;
  changeSettled: boolean;
  changeSettledAt: string | null;
}

export interface StaffOrderLedger {
  businessDayId: string;
  orders: StaffOrderLedgerOrder[];
}
