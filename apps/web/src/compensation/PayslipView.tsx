import {
  cents,
  CompensationAdjustmentKind,
  type PayslipAdjustmentGroup,
  type PayslipSummary,
  type StaffMember,
} from '@coffee-shop/shared';
import { toPng } from 'html-to-image';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { Button, buttonClass } from '../ui/Button';
import { EmptyState } from '../ui/DataTable';
import { Field } from '../ui/Field';
import { formatDate } from '../ui/format';
import { Loading, Notice } from '../ui/Notice';
import { Panel } from '../ui/Panel';
import {
  formatBusinessDate,
  formatMoney,
  formatSubmissionTime,
  rangeError,
} from '../reporting/format';
import {
  CompensationApiError,
  getPayslip,
  listCompensationAdjustments,
  listCompensationEntries,
} from './api';
import { CutoffStepper } from './CutoffStepper';
import { formatCommissionRate } from './money';
import { activeFirst, StaffOptions } from './StaffOptions';

interface PayslipViewProps {
  staff: StaffMember[];
  initialRange: { from: string; to: string };
}

function visibleRangeError(from: string, to: string): string {
  const error = rangeError(from, to);
  if (error && from && to) {
    return 'End date must be on or after the start date. Dates were not changed.';
  }
  return error;
}

export function payslipFilename(
  displayName: string,
  from: string,
  to: string,
): string {
  const slug = displayName
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'staff';
  return `payslip-${slug}-${from}-${to}.png`;
}

// Exported at 2x so the text stays crisp when printed or zoomed.
const PIXEL_RATIO = 2;

// A couple of device pixels of rounding between the element's box and the
// rasterised canvas is normal; anything more means content was dropped.
const PNG_SIZE_TOLERANCE = 4;

const MEASURE_TIMEOUT_MS = 2_000;

// Resolves the exported PNG's pixel size, or null when it cannot be determined
// — no decoder, an environment that never fires the events, or a payload this
// browser will not read. Null means "unknown", never "bad".
function measureImageSize(
  dataUrl: string,
): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: { width: number; height: number } | null) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const image = new Image();
    image.onload = () =>
      finish(
        image.naturalWidth && image.naturalHeight
          ? { width: image.naturalWidth, height: image.naturalHeight }
          : null,
      );
    image.onerror = () => finish(null);
    // Never let the check itself hang the download button.
    setTimeout(() => finish(null), MEASURE_TIMEOUT_MS);
    image.src = dataUrl;
  });
}

// Phones and tablets drop a download started by script once the tap that
// asked for it is a few seconds old, and building the PNG takes longer than
// that there. So on a touch screen the PNG is prepared first and saved by a
// second, fresh tap on a real link.
function needsSaveTap(): boolean {
  return window.matchMedia?.('(pointer: coarse)').matches ?? false;
}

function dataUrlToFile(dataUrl: string, filename: string): File {
  const [head = '', data = ''] = dataUrl.split(',');
  const type = /^data:([^;,]+)/.exec(head)?.[1] ?? 'image/png';
  const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
  return new File([bytes], filename, { type });
}

// The share sheet is how an iPhone saves an image to Photos or sends it in
// Messenger. Null when this browser cannot share files.
function shareableFile(dataUrl: string, filename: string): File | null {
  if (!navigator.canShare || !navigator.share) return null;
  try {
    const file = dataUrlToFile(dataUrl, filename);
    return navigator.canShare({ files: [file] }) ? file : null;
  } catch {
    return null;
  }
}

interface PreparedPayslipImage {
  dataUrl: string;
  filename: string;
  file: File | null;
}

function generatedTimestamp(value: string): string {
  return `Generated ${formatSubmissionTime(value)}`;
}

function adjustmentGroupDates(
  group: PayslipAdjustmentGroup,
  crossesCalendarYear: boolean,
): string {
  const style = group.itemCount === 1 || crossesCalendarYear ? 'long' : 'short';
  return group.effectiveDates
    .map((effectiveDate) => formatBusinessDate(effectiveDate, style))
    .join(', ');
}

function earningsGroupMetadata(
  group: PayslipAdjustmentGroup,
  crossesCalendarYear: boolean,
): string {
  const kind = group.kind === CompensationAdjustmentKind.ALLOWANCE
    ? 'Allowance'
    : 'Bonus';
  const dates = adjustmentGroupDates(group, crossesCalendarYear);
  return group.itemCount === 1
    ? `${kind}, ${dates}`
    : `${kind} · ${group.itemCount} items · ${dates}`;
}

function advanceGroupMetadata(
  group: PayslipAdjustmentGroup,
  crossesCalendarYear: boolean,
): string {
  const dates = adjustmentGroupDates(group, crossesCalendarYear);
  return group.itemCount === 1
    ? dates
    : `${group.itemCount} items · ${dates}`;
}

function shortRateDate(value: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(`${value}T00:00:00.000Z`));
}

function dayBefore(value: string): string {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

function personalCommissionRateMetadata(summary: PayslipSummary): string {
  const rates = summary.personalCommissionRates;
  if (rates.length === 0) return 'No personal rate';
  if (rates.length === 1) {
    return `${formatCommissionRate(rates[0]!.ratePerBandCents)} per ₱1,000`;
  }
  return rates.map((rate, index) => {
    const amount = `${formatCommissionRate(rate.ratePerBandCents)} per ₱1,000`;
    const next = rates[index + 1];
    if (index === 0 && next) return `${amount} to ${shortRateDate(dayBefore(next.effectiveFrom))}`;
    if (next) return `${amount} from ${shortRateDate(rate.effectiveFrom)} to ${shortRateDate(dayBefore(next.effectiveFrom))}`;
    return `${amount} from ${shortRateDate(rate.effectiveFrom)}`;
  }).join(' · ');
}

export function PayslipView({
  staff,
  initialRange,
}: PayslipViewProps) {
  const [staffMemberId, setStaffMemberId] = useState('');
  const [idsInPeriod, setIdsInPeriod] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const [listFailed, setListFailed] = useState(false);
  const [listRequest, setListRequest] = useState(0);
  const selectableStaff = useMemo(
    () =>
      activeFirst(staff).filter(
        (member) =>
          member.isActive ||
          idsInPeriod.has(member.id) ||
          member.id === staffMemberId,
      ),
    [idsInPeriod, staff, staffMemberId],
  );
  const [from, setFrom] = useState(initialRange.from);
  const [to, setTo] = useState(initialRange.to);
  const [staffError, setStaffError] = useState('');
  const [serverRangeError, setServerRangeError] = useState('');
  const [requestError, setRequestError] = useState('');
  const [summary, setSummary] = useState<PayslipSummary | null>(null);
  const [generatedAt, setGeneratedAt] = useState('');
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState('');
  const [downloadNotice, setDownloadNotice] = useState('');
  const [prepared, setPrepared] = useState<PreparedPayslipImage | null>(null);
  const [shareError, setShareError] = useState('');
  const captureRef = useRef<HTMLElement>(null);
  const clientRangeError = visibleRangeError(from, to);
  const dateError = serverRangeError || clientRangeError;
  const summaryStaff = summary
    ? staff.find((member) => member.id === summary.staffMember.id)
    : undefined;
  const hasPayslip = Boolean(
    summary && (summary.entries.length > 0 || summary.adjustments.length > 0),
  );
  const crossesCalendarYear = Boolean(
    summary && summary.from.slice(0, 4) !== summary.to.slice(0, 4),
  );
  const earningsAdjustmentGroups = summary?.adjustmentGroups.filter(
    (group) => group.kind !== CompensationAdjustmentKind.ADVANCE,
  ) ?? [];
  const advanceGroups = summary?.adjustmentGroups.filter(
    (group) => group.kind === CompensationAdjustmentKind.ADVANCE,
  ) ?? [];

  useEffect(() => {
    if (!staffMemberId && selectableStaff.length > 0 && selectableStaff[0]) {
      setStaffMemberId(selectableStaff[0].id);
    }
  }, [selectableStaff, staffMemberId]);

  useEffect(() => {
    if (clientRangeError) return;
    let current = true;
    void Promise.all([
      listCompensationEntries({ from, to }),
      listCompensationAdjustments({ from, to }),
    ])
      .then(([entries, adjustments]) => {
        if (!current) return;
        setIdsInPeriod(
          new Set([...entries, ...adjustments].map((row) => row.staffMemberId)),
        );
        setListFailed(false);
      })
      .catch(() => {
        if (current) setListFailed(true);
      });
    return () => {
      current = false;
    };
  }, [clientRangeError, from, listRequest, to]);

  async function generatePayslip(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextStaffError = staffMemberId ? '' : 'Choose a staff member.';
    setStaffError(nextStaffError);
    setServerRangeError('');
    setRequestError('');
    setDownloadError('');
    setDownloadNotice('');
    setPrepared(null);
    if (nextStaffError || clientRangeError || loading) return;

    setLoading(true);
    setSummary(null);
    setGeneratedAt('');
    try {
      const nextSummary = await getPayslip({ staffMemberId, from, to });
      setSummary(nextSummary);
      setGeneratedAt(new Date().toISOString());
    } catch (error) {
      if (
        error instanceof CompensationApiError &&
        error.status === 400 &&
        (error.field === 'from' || error.field === 'to')
      ) {
        setServerRangeError(
          'End date must be on or after the start date. Dates were not changed.',
        );
      } else {
        setRequestError(
          error instanceof CompensationApiError
            ? error.messages.join(' ')
            : 'The payslip could not be generated. Try again.',
        );
      }
    } finally {
      setLoading(false);
    }
  }

  function changeRange(range: { from: string; to: string }) {
    setFrom(range.from);
    setTo(range.to);
    setServerRangeError('');
    setRequestError('');
    setDownloadError('');
    setDownloadNotice('');
    setPrepared(null);
  }

  async function downloadPayslip() {
    if (!summary || !hasPayslip || !captureRef.current || downloading) return;
    const filename = payslipFilename(
      summary.staffMember.displayName,
      summary.from,
      summary.to,
    );
    setDownloading(true);
    setDownloadError('');
    setDownloadNotice('');
    setPrepared(null);
    setShareError('');
    try {
      const node = captureRef.current;
      await document.fonts?.ready;

      const options = {
        backgroundColor: '#ffffff',
        cacheBust: true,
        pixelRatio: PIXEL_RATIO,
        // Pin the output box to the element's own measured size. Left to infer
        // it, html-to-image can settle on a stale or partial height and emit a
        // PNG holding only the top of the payslip.
        width: node.offsetWidth,
        height: node.offsetHeight,
        // Zero the clone's margin. The on-screen artifact is centred with
        // `margin: 0 auto`, and html-to-image copies COMPUTED styles — which
        // resolve `auto` to real pixels. On a wide screen that pushed the clone
        // hundreds of pixels right inside a box pinned to its own width, so
        // the PNG came out with blank space on the left and the right-hand
        // columns (commission, totals, net payable) cut off.
        style: { margin: '0' },
        filter: (candidate: Node) =>
          candidate.nodeType !== Node.ELEMENT_NODE ||
          (candidate as HTMLElement).dataset.payslipExportExclude !== 'true',
      };

      // Render TWICE and keep the second. html-to-image inlines fonts and
      // images while it walks the clone, and on the first pass those resources
      // are often still in flight — the pass completes anyway and produces a
      // short or partly blank image. The first pass primes its caches; the
      // second is the one worth keeping. `await document.fonts.ready` above
      // covers fonts the page already uses, not resources the clone fetches.
      await toPng(node, options);
      const dataUrl = await toPng(node, options);

      // VERIFY before handing it over. A truncated export is indistinguishable
      // from a good one until you open it, so a silent bad download is the
      // worst outcome: the payslip looks delivered and is not.
      //
      // FAIL OPEN. Only a measurement that SUCCEEDS and comes up short blocks
      // the download. If the image cannot be measured at all, that is a fact
      // about the measuring, not about the export — withholding the file then
      // would turn a working download into a broken one.
      const measured = await measureImageSize(dataUrl);
      const expectedHeight = Math.round(node.offsetHeight * PIXEL_RATIO);
      // Width is checked too: the defect actually reported from the field was
      // a horizontal crop, which a height-only check could never catch.
      const expectedWidth = Math.round(node.offsetWidth * PIXEL_RATIO);
      if (
        measured !== null &&
        expectedHeight - measured.height > PNG_SIZE_TOLERANCE
      ) {
        setDownloadError(
          `The PNG came out incomplete — ${measured.height} pixels tall instead of about ${expectedHeight} — so it was not downloaded. The on-screen payslip is unchanged. Try again, or narrow the date range to shorten the payslip.`,
        );
        return;
      }
      if (
        measured !== null &&
        expectedWidth - measured.width > PNG_SIZE_TOLERANCE
      ) {
        setDownloadError(
          `The PNG came out incomplete — ${measured.width} pixels wide instead of about ${expectedWidth}, so part of the payslip was cut off — so it was not downloaded. The on-screen payslip is unchanged. Try again.`,
        );
        return;
      }

      if (needsSaveTap()) {
        setPrepared({
          dataUrl,
          filename,
          file: shareableFile(dataUrl, filename),
        });
        return;
      }

      const link = document.createElement('a');
      link.download = filename;
      link.href = dataUrl;
      link.click();
      setDownloadNotice(`Downloaded: ${filename}`);
    } catch {
      setDownloadError(
        'The PNG could not be prepared. The on-screen payslip is unchanged.',
      );
    } finally {
      setDownloading(false);
    }
  }

  async function sharePrepared() {
    if (!prepared?.file) return;
    setShareError('');
    try {
      await navigator.share({
        files: [prepared.file],
        title: prepared.filename,
      });
    } catch (error) {
      // Closing the share sheet is not a failure.
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setShareError(
        'The share sheet could not open. Use Save PNG, or press and hold the image and choose Save image.',
      );
    }
  }

  return (
    <div className="payslip-view">
      <Panel
        className="payslip-filter"
        title="Generate payslip"
        help="Review salary, commission, allowances, bonuses, advances, and net payable for an inclusive date range."
      >
        <form className="ui-panel-body" noValidate onSubmit={generatePayslip}>
          {listFailed && (
            <Notice
              tone="danger"
              title="People who are no longer active could not be listed."
            >
              <Button onClick={() => setListRequest((request) => request + 1)}>
                Try again
              </Button>
            </Notice>
          )}
          <div className="payslip-filter-fields">
            <Field
              id="payslip-staff"
              label="Staff member"
              help="Includes people who left, if they have records in these dates."
              error={staffError}
            >
              {(control) => (
                <select
                  {...control}
                  value={staffMemberId}
                  onChange={(event) => {
                    setStaffMemberId(event.target.value);
                    setStaffError('');
                    setRequestError('');
                    setDownloadError('');
                    setDownloadNotice('');
                    setPrepared(null);
                  }}
                >
                  <option value="">Choose staff member</option>
                  <StaffOptions staff={selectableStaff} />
                </select>
              )}
            </Field>
            <Field label="Start date">
              {(control) => (
                <input
                  {...control}
                  type="date"
                  value={from}
                  aria-invalid={!from || undefined}
                  aria-describedby={dateError ? 'payslip-range-error' : undefined}
                  onChange={(event) =>
                    changeRange({ from: event.target.value, to })
                  }
                />
              )}
            </Field>
            <Field label="End date">
              {(control) => (
                <input
                  {...control}
                  type="date"
                  value={to}
                  aria-invalid={!to || (from && from > to) ? true : undefined}
                  aria-describedby={dateError ? 'payslip-range-error' : undefined}
                  onChange={(event) =>
                    changeRange({ from, to: event.target.value })
                  }
                />
              )}
            </Field>
            <CutoffStepper range={{ from, to }} onChange={changeRange} />
            <Button kind="primary" type="submit" busy={loading}>
              Generate payslip
            </Button>
          </div>
          {dateError && (
            <p className="ui-field-error" id="payslip-range-error" role="alert">
              {dateError}
            </p>
          )}
        </form>
      </Panel>

      {requestError && <Notice tone="danger" title={requestError} />}

      {loading && <Loading label="Generating payslip…" />}

      {summary && !hasPayslip && (
        <Panel>
          <div role="status">
            <EmptyState title="No records in this range">
              <p>
                {summary.staffMember.displayName} has no daily compensation
                records or adjustments from {formatDate(summary.from)} through{' '}
                {formatDate(summary.to)}. No payslip or totals were generated, so
                there is nothing to download.
              </p>
            </EmptyState>
          </div>
        </Panel>
      )}

      {summary && hasPayslip && generatedAt && (
        <div className="payslip-stage">
          <article
            className="payslip-artifact"
            id="payslip-capture-node"
            ref={captureRef}
            aria-labelledby="payslip-result-title"
            aria-busy={downloading}
          >
            <header className="payslip-artifact-head">
              <div>
                <p className="payslip-zone-label">Generated payslip</p>
                <h2 id="payslip-result-title">
                  {summary.staffMember.displayName}
                  {summaryStaff?.isActive === false && (
                    <span className="payslip-inactive-badge">
                      Inactive staff member
                    </span>
                  )}
                </h2>
                <p>
                  Inclusive range: {formatBusinessDate(summary.from)} to{' '}
                  {formatBusinessDate(summary.to)}
                </p>
              </div>
              <Button
                kind="primary"
                busy={downloading}
                data-payslip-export-exclude="true"
                onClick={downloadPayslip}
              >
                {downloading ? 'Preparing image…' : 'Download PNG'}
              </Button>
            </header>

            <section className="payslip-zone" aria-labelledby="payslip-earnings-title">
              <p className="payslip-zone-label" id="payslip-earnings-title">
                Earnings
              </p>
              {summary.entries.length > 0 && (
                <div className="payslip-daily-block">
                  <h3 className="payslip-subsection-title">
                    Daily salary and commission
                  </h3>
                  <table className="payslip-table payslip-daily-table">
                    <caption className="sr-only">
                      Daily salary and commission entries included in this
                      payslip
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">Work date</th>
                        <th scope="col">Salary</th>
                        <th scope="col">Commission</th>
                        {summary.entries.some((entry) => (entry.personalCommissionCents ?? 0) !== 0) && <th scope="col">Personal commission</th>}
                        <th scope="col">Daily total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {summary.entries.map((entry) => (
                        <tr key={entry.id}>
                          <th scope="row" data-label="Work date">
                            {formatBusinessDate(entry.workDate)}
                          </th>
                          <td data-label="Salary">
                            {formatMoney(entry.salaryCents)}
                          </td>
                          <td data-label="Commission">
                            {formatMoney(entry.commissionCents)}
                          </td>
                          {summary.entries.some((candidate) => (candidate.personalCommissionCents ?? 0) !== 0) && <td data-label="Personal commission">{formatMoney(entry.personalCommissionCents ?? cents(0))}</td>}
                          <td data-label="Daily total">
                            <strong>{formatMoney(entry.dailyTotalCents)}</strong>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {summary.earningsTotalCents === 0 && (
                <p className="payslip-zone-note">
                  No salary, commission, allowance, or bonus earnings fall
                  inside this range.
                </p>
              )}
              {summary.earningsTotalCents !== 0 && (
                <table className="payslip-artifact-table">
                  <caption className="sr-only">Payslip earnings</caption>
                  <thead>
                    <tr>
                      <th scope="col">Item</th>
                      <th scope="col">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.salaryTotalCents !== 0 && (
                      <tr>
                        <td>Salary<span>Selected inclusive range</span></td>
                        <td>{formatMoney(summary.salaryTotalCents)}</td>
                      </tr>
                    )}
                    {summary.commissionTotalCents !== 0 && (
                      <tr>
                        <td>Commission<span>Selected inclusive range</span></td>
                        <td>{formatMoney(summary.commissionTotalCents)}</td>
                      </tr>
                    )}
                    {summary.personalCommissionTotalCents !== 0 && <tr><td>Personal commission<span>{personalCommissionRateMetadata(summary)}</span></td><td>{formatMoney(summary.personalCommissionTotalCents)}</td></tr>}
                    {earningsAdjustmentGroups.map((group) => (
                      <tr key={group.adjustmentIds[0]}>
                        <td>
                          {group.description}
                          <span>
                            {earningsGroupMetadata(group, crossesCalendarYear)}
                          </span>
                        </td>
                        <td>{formatMoney(group.totalCents)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <dl className="payslip-category-totals" aria-label="Earnings totals">
                <div><dt>Salary total</dt><dd>{formatMoney(summary.salaryTotalCents)}</dd></div>
                <div><dt>Commission total</dt><dd>{formatMoney(summary.commissionTotalCents)}</dd></div>
                {summary.personalCommissionTotalCents !== 0 && <div><dt>Personal commission total</dt><dd>{formatMoney(summary.personalCommissionTotalCents)}</dd></div>}
                <div><dt>Allowance total</dt><dd>{formatMoney(summary.allowanceTotalCents)}</dd></div>
                <div><dt>Bonus total</dt><dd>{formatMoney(summary.bonusTotalCents)}</dd></div>
                <div className="payslip-total-emphasis"><dt>Earnings total</dt><dd>{formatMoney(summary.earningsTotalCents)}</dd></div>
              </dl>
            </section>

            <hr className="payslip-rule" />

            <section className="payslip-zone" aria-labelledby="payslip-deductions-title">
              <p className="payslip-zone-label" id="payslip-deductions-title">
                Deductions
              </p>
              {advanceGroups.length === 0 ? (
                <p className="payslip-zone-note">No salary advances in this range.</p>
              ) : (
                <table className="payslip-artifact-table payslip-advance-table">
                  <caption className="sr-only">Salary advances</caption>
                  <thead>
                    <tr>
                      <th scope="col">Salary advance</th>
                      <th scope="col">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {advanceGroups.map((group) => (
                      <tr key={group.adjustmentIds[0]}>
                        <td>
                          {group.description}
                          <span>
                            {advanceGroupMetadata(group, crossesCalendarYear)}
                          </span>
                        </td>
                        <td>−{formatMoney(group.totalCents)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <dl className="payslip-category-totals payslip-deduction-total" aria-label="Deduction totals">
                <div><dt>Advance total</dt><dd>−{formatMoney(summary.advanceTotalCents)}</dd></div>
              </dl>
            </section>

            <div className={`payslip-net${summary.netPayableCents < 0 ? ' negative' : ''}`}>
              <div>
                <p className="payslip-net-label">Net payable</p>
                <p className="payslip-net-note">
                  {summary.netPayableCents < 0
                    ? 'Advances in this range exceed earnings. This amount is not carried into another range.'
                    : 'Earnings total less salary advances.'}
                </p>
              </div>
              <p className="payslip-net-value">{formatMoney(summary.netPayableCents)}</p>
            </div>
            <p className="payslip-generated-line">
              {generatedTimestamp(generatedAt)}
            </p>
          </article>

          {prepared && (
            <div className="ui-notice is-success payslip-download-status payslip-save" role="status">
              <strong>The payslip image is ready.</strong>
              <p>
                Tap Save PNG to save it. If nothing happens, press and hold
                the image below and choose Save image.
              </p>
              <div className="payslip-save-actions">
                <a
                  className={buttonClass('primary')}
                  href={prepared.dataUrl}
                  download={prepared.filename}
                >
                  Save PNG
                </a>
                {prepared.file && (
                  <Button onClick={sharePrepared}>Share</Button>
                )}
              </div>
              {shareError && <p className="payslip-save-error">{shareError}</p>}
              <img
                className="payslip-save-preview"
                src={prepared.dataUrl}
                alt={`Payslip image: ${prepared.filename}`}
              />
            </div>
          )}
          {downloadNotice && (
            <div className="ui-notice is-success payslip-download-status" role="status">
              <strong>{downloadNotice}</strong>
            </div>
          )}
          {downloadError && (
            <div className="ui-notice is-danger payslip-download-status" role="alert">
              <strong>Image could not be prepared.</strong>
              <p>{downloadError}</p>
              <Button onClick={downloadPayslip}>Try again</Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
