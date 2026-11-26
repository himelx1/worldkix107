import React, { useMemo, useState } from 'react';
import { Calendar, Coins, Globe, Hammer, Landmark, ShieldAlert } from 'lucide-react';
import { DAYS_PER_WEEK, MONTHS_PER_YEAR, WEEKS_PER_MONTH } from '../../core/GameState';
import { IcfSystem, formatCalendarDayLabel } from '../../systems/IcfSystem';
import { GameController, GameSnapshot } from '../bridge/GameController';
import { SheetContainer } from './SheetContainer';

type LoanFilterTab = 'active' | 'overdue' | 'repaid';

const DAYS_PER_MONTH = DAYS_PER_WEEK * WEEKS_PER_MONTH;
const DAYS_PER_YEAR = DAYS_PER_MONTH * MONTHS_PER_YEAR;

function decomposeCalendarDay(totalDays: number): { year: number; month: number; week: number; day: number } {
  const safe = Math.max(0, Math.floor(totalDays));
  const year = Math.floor(safe / DAYS_PER_YEAR) + 1;
  const remY = safe % DAYS_PER_YEAR;
  const month = Math.floor(remY / DAYS_PER_MONTH) + 1;
  const remM = remY % DAYS_PER_MONTH;
  const week = Math.floor(remM / DAYS_PER_WEEK) + 1;
  const day = (remM % DAYS_PER_WEEK) + 1;
  return { year, month, week, day };
}

function composeCalendarDay(year: number, month: number, week: number, day: number): number {
  const y = Math.max(1, Math.floor(year)) - 1;
  const m = Math.max(1, Math.min(MONTHS_PER_YEAR, Math.floor(month))) - 1;
  const w = Math.max(1, Math.min(WEEKS_PER_MONTH, Math.floor(week))) - 1;
  const d = Math.max(1, Math.min(DAYS_PER_WEEK, Math.floor(day))) - 1;
  return y * DAYS_PER_YEAR + m * DAYS_PER_MONTH + w * DAYS_PER_WEEK + d;
}

export const IcfSheet: React.FC<{ snap: GameSnapshot }> = ({ snap }) => {
  const { state } = snap;
  const currentTotalDays = Math.max(0, Math.floor(state.calendar?.totalDaysElapsed ?? 0));
  const icfBuilding = IcfSystem.getIcfBuilding(state);
  const icfActive = IcfSystem.isIcfActive(state);
  const icfState = IcfSystem.ensureState(state);
  const maxCreditFx = IcfSystem.getMaxCreditLimitFx(state);
  const availableCreditFx = IcfSystem.getAvailableCreditFx(state);
  const totalDebtFx = IcfSystem.getTotalActiveDebtFx(state);
  const fxRate = state.economy?.fxRate ?? 10;

  const [borrowAmountInput, setBorrowAmountInput] = useState<string>('250');
  const [dueTotalDays, setDueTotalDays] = useState<number>(() => currentTotalDays + DAYS_PER_MONTH);
  const [loanFilter, setLoanFilter] = useState<LoanFilterTab>('active');
  const [repayInputs, setRepayInputs] = useState<Record<number, string>>({});
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const dueParts = decomposeCalendarDay(Math.max(currentTotalDays + 1, dueTotalDays));
  const dueValid = dueTotalDays > currentTotalDays;

  const shiftDuePart = (field: 'year' | 'month' | 'week' | 'day', delta: number) => {
    let nextDay = dueTotalDays;
    if (field === 'year') {
      nextDay = composeCalendarDay(dueParts.year + delta, dueParts.month, dueParts.week, dueParts.day);
    } else if (field === 'month') {
      nextDay += delta * DAYS_PER_MONTH;
    } else if (field === 'week') {
      nextDay += delta * DAYS_PER_WEEK;
    } else {
      nextDay += delta;
    }
    setDueTotalDays(Math.max(currentTotalDays + 1, nextDay));
  };

  const filteredLoans = useMemo(() => {
    return icfState.loans.filter((loan) => loan.status === loanFilter);
  }, [icfState.loans, loanFilter]);

  const counts = useMemo(() => {
    let active = 0;
    let overdue = 0;
    let repaid = 0;
    for (const loan of icfState.loans) {
      if (loan.status === 'active') active += 1;
      else if (loan.status === 'overdue') overdue += 1;
      else repaid += 1;
    }
    return { active, overdue, repaid };
  }, [icfState.loans]);

  const handleBorrow = () => {
    const amt = Number(borrowAmountInput);
    const res = GameController.dispatchResult({
      type: 'ICF_CREATE_LOAN',
      amountFx: Number.isFinite(amt) ? amt : 0,
      dueTotalDays,
    });
    setFeedback({
      ok: res.ok,
      text: res.ok
        ? `Issued 0% ICF loan of ${(Number.isFinite(amt) ? amt : 0).toFixed(2)} FX due ${formatCalendarDayLabel(dueTotalDays)}.`
        : res.reason ?? 'Could not issue ICF loan.',
    });
  };

  const handleRepay = (loanId: number, payAll: boolean, customAmt?: number) => {
    const res = GameController.dispatchResult({
      type: 'ICF_REPAY_LOAN',
      loanId,
      payAll,
      amountFx: payAll ? undefined : customAmt,
    });
    setFeedback({
      ok: res.ok,
      text: res.ok
        ? payAll
          ? `Loan #${loanId} repaid in full.`
          : `Repayment applied to Loan #${loanId}.`
        : res.reason ?? 'Repayment failed.',
    });
  };

  return (
    <SheetContainer
      title="International Currency Fund (ICF)"
      subtitle={`0% Interest · 0% Origination Fee · Today: ${formatCalendarDayLabel(currentTotalDays)}`}
    >
      <div className="space-y-3 tabular-nums text-xs min-w-0">
        {/* Placement / Activation Check */}
        {!icfBuilding ? (
          <div className="p-3 rounded-2xl bg-[#0d2433] border border-cyan-700/60 space-y-2">
            <div className="font-bold text-cyan-200 flex items-center gap-1.5">
              <Landmark className="w-4 h-4 text-cyan-400" /> Construct the International Currency Fund (2×2)
            </div>
            <p className="text-[11px] text-stone-300 leading-relaxed">
              Provides zero-interest FX liquidity loans with player-selected calendar due dates and a one-time 2% overdue penalty rule.
            </p>
            <button
              type="button"
              onClick={() => {
                GameController.setTool({ mode: 'build', defId: 'icf', rotation: 0, targetLevel: 1 });
                GameController.setActiveSheet('none');
              }}
              className="w-full min-h-[44px] px-3 rounded-xl bg-gradient-to-b from-amber-400 to-amber-500 text-stone-950 font-bold flex items-center justify-center gap-1.5"
            >
              <Hammer className="w-4 h-4" />
              Place ICF Headquarters (2×2)
            </button>
          </div>
        ) : !icfActive ? (
          <div className="p-3 rounded-2xl bg-amber-950/60 border border-amber-700/60 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="font-bold text-amber-200">
                {icfBuilding.status === 'constructing'
                  ? `Under Construction (${Math.round(icfBuilding.buildProgress * 100)}%)`
                  : icfBuilding.productionBottleneck || 'Connect ICF to road & utilities to activate loans'}
              </div>
              <div className="text-[11px] text-stone-300">ICF Lv.{icfBuilding.level}/5</div>
            </div>
            <button
              type="button"
              onClick={() => GameController.focusBuilding(icfBuilding.id)}
              className="min-h-[44px] px-3 rounded-xl bg-amber-500 text-stone-950 font-bold shrink-0"
            >
              Locate
            </button>
          </div>
        ) : null}

        {/* ICF Credit & Balances Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
          <div className="p-2 rounded-xl bg-[#081912] border border-cyan-800/55">
            <div className="text-[10px] text-stone-400">FX Balance</div>
            <div className="font-bold text-cyan-300">{(state.foreignCurrency ?? 0).toFixed(2)} FX</div>
          </div>
          <div className="p-2 rounded-xl bg-[#081912] border border-emerald-800/55">
            <div className="text-[10px] text-stone-400">Available Credit</div>
            <div className="font-bold text-emerald-300">{availableCreditFx.toFixed(0)} FX</div>
          </div>
          <div className="p-2 rounded-xl bg-[#081912] border border-amber-800/55">
            <div className="text-[10px] text-stone-400">Credit Limit</div>
            <div className="font-bold text-amber-300">{maxCreditFx.toLocaleString()} FX</div>
          </div>
          <div className="p-2 rounded-xl bg-[#081912] border border-orange-800/55">
            <div className="text-[10px] text-stone-400">Active Debt</div>
            <div className="font-bold text-orange-300">{totalDebtFx.toFixed(2)} FX</div>
          </div>
        </div>

        {feedback ? (
          <div
            className={`p-2.5 rounded-xl text-[11px] font-semibold flex items-center justify-between gap-2 ${
              feedback.ok
                ? 'bg-emerald-950/75 border border-emerald-700/60 text-emerald-200'
                : 'bg-red-950/75 border border-red-700/60 text-red-200'
            }`}
          >
            <span className="min-w-0">{feedback.text}</span>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="min-h-[32px] px-2 rounded-lg bg-black/25 text-[10px] shrink-0"
            >
              Dismiss
            </button>
          </div>
        ) : null}

        {/* Borrow FX Form (0% Interest + Future Calendar Stepper Picker) */}
        <div className="p-3 rounded-2xl bg-[#081912] border border-emerald-800/60 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="font-bold text-stone-100 flex items-center gap-1.5">
              <Globe className="w-4 h-4 text-cyan-400" /> Request 0% Interest FX Loan
            </span>
            <span className="text-[10px] text-stone-400">0% Fee · 2% Overdue Penalty</span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <input
              type="number"
              min={1}
              step={50}
              aria-label="ICF loan amount in FX"
              value={borrowAmountInput}
              onChange={(e) => setBorrowAmountInput(e.target.value)}
              className="w-28 min-h-[44px] px-3 rounded-xl bg-[#05100b] border border-cyan-800/70 text-cyan-200 font-bold"
            />
            {[100, 500, 1000].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setBorrowAmountInput(String(preset))}
                className="min-h-[44px] px-3 rounded-xl bg-[#05100b] border border-emerald-800/60 text-stone-200 font-bold text-[11px]"
              >
                {preset} FX
              </button>
            ))}
            <button
              type="button"
              disabled={availableCreditFx < 1}
              onClick={() => setBorrowAmountInput(String(Math.floor(availableCreditFx)))}
              className="min-h-[44px] px-3 rounded-xl bg-[#05100b] border border-cyan-700/60 disabled:opacity-45 text-cyan-200 font-bold text-[11px]"
            >
              Max
            </button>
          </div>

          {/* Calendar Due Date Picker (Buttons & Steppers Only — Zero <select>) */}
          <div className="p-2.5 rounded-xl bg-[#05100b] border border-emerald-900/60 space-y-2">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 font-semibold text-stone-200">
                <Calendar className="w-3.5 h-3.5 text-amber-300" /> Due Date:
              </span>
              <span className="font-bold text-amber-300">
                {formatCalendarDayLabel(dueTotalDays)} (+{Math.max(1, dueTotalDays - currentTotalDays)}d)
              </span>
            </div>

            <div className="grid grid-cols-4 gap-1.5">
              {[
                ['+1W', DAYS_PER_WEEK],
                ['+1M', DAYS_PER_MONTH],
                ['+3M', DAYS_PER_MONTH * 3],
                ['+1Y', DAYS_PER_YEAR],
              ].map(([label, offset]) => (
                <button
                  key={label as string}
                  type="button"
                  onClick={() => setDueTotalDays(currentTotalDays + Number(offset))}
                  className="min-h-[44px] rounded-xl bg-[#0b1f16] border border-emerald-800/60 text-emerald-200 font-bold text-[11px]"
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-4 gap-1.5 text-center">
              {(
                [
                  ['year', 'Year', `Y${dueParts.year}`],
                  ['month', 'Mo', `M${dueParts.month}`],
                  ['week', 'Wk', `W${dueParts.week}`],
                  ['day', 'Day', `D${dueParts.day}`],
                ] as const
              ).map(([field, label, valueLabel]) => (
                <div
                  key={field}
                  className="p-1.5 rounded-xl bg-[#081912] border border-emerald-900/50 space-y-1"
                >
                  <div className="text-[10px] text-stone-400">
                    {label} · <strong className="text-stone-100">{valueLabel}</strong>
                  </div>
                  <div className="grid grid-cols-2 gap-1">
                    <button
                      type="button"
                      onClick={() => shiftDuePart(field, -1)}
                      aria-label={`Decrease due ${label}`}
                      className="min-h-[44px] rounded-lg bg-[#10291d] border border-emerald-800/60 text-stone-100 font-bold"
                    >
                      −
                    </button>
                    <button
                      type="button"
                      onClick={() => shiftDuePart(field, 1)}
                      aria-label={`Increase due ${label}`}
                      className="min-h-[44px] rounded-lg bg-[#10291d] border border-emerald-800/60 text-stone-100 font-bold"
                    >
                      +
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <button
            type="button"
            disabled={!icfActive || !dueValid}
            onClick={handleBorrow}
            className="w-full min-h-[44px] px-3 rounded-xl bg-gradient-to-b from-cyan-400 to-cyan-500 disabled:from-stone-800 disabled:to-stone-800 disabled:text-stone-500 text-stone-950 font-bold"
          >
            Issue 0% Interest Loan
          </button>
        </div>

        {/* Loans Filter Tabs */}
        <div className="grid grid-cols-3 gap-1.5">
          {(
            [
              ['active', `Active (${counts.active})`],
              ['overdue', `Overdue (${counts.overdue})`],
              ['repaid', `Repaid (${counts.repaid})`],
            ] as Array<[LoanFilterTab, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setLoanFilter(id)}
              className={`min-h-[44px] px-2 rounded-xl font-bold text-[11px] ${
                loanFilter === id
                  ? id === 'overdue'
                    ? 'bg-red-500 text-white'
                    : 'bg-amber-500 text-stone-950'
                  : 'bg-[#081912] border border-emerald-800/60 text-stone-300'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Loan Cards */}
        {filteredLoans.length === 0 ? (
          <div className="p-4 rounded-2xl bg-[#081912] border border-emerald-900/50 text-center text-stone-400">
            No {loanFilter} ICF loans.
          </div>
        ) : (
          <div className="space-y-2">
            {filteredLoans.map((loan) => {
              const totalDue = Number((loan.outstandingPrincipalFx + loan.outstandingPenaltyFx).toFixed(2));
              const draftRaw = repayInputs[loan.id] ?? String(Math.min(totalDue, Math.max(10, Math.ceil(totalDue * 0.5))));
              const draftAmt = Math.max(0.01, Number(draftRaw) || 0);
              const partialPreview =
                loan.status !== 'repaid' ? IcfSystem.previewRepayment(state, loan.id, draftAmt, false) : null;
              const fullPreview =
                loan.status !== 'repaid' ? IcfSystem.previewRepayment(state, loan.id, undefined, true) : null;

              return (
                <div
                  key={loan.id}
                  className={`p-3 rounded-2xl border space-y-2 ${
                    loan.status === 'overdue'
                      ? 'bg-red-950/35 border-red-700/60'
                      : 'bg-[#081912] border-emerald-900/60'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-bold text-stone-100">
                        Loan #{loan.id} · Issued {loan.principalFx.toFixed(2)} FX
                      </div>
                      <div className="text-[11px] text-stone-300">
                        Created {loan.createdDateLabel} · Due <strong className="text-amber-300">{loan.dueDateLabel}</strong>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-bold text-cyan-300">
                        {loan.status === 'repaid' ? 'Settled' : `${totalDue.toFixed(2)} FX Due`}
                      </div>
                      <div className="text-[10px] text-stone-400">
                        Repaid {loan.totalRepaidFx.toFixed(2)} FX
                      </div>
                    </div>
                  </div>

                  {loan.status !== 'repaid' ? (
                    <>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-stone-300">
                        <span>Principal: {loan.outstandingPrincipalFx.toFixed(2)} FX</span>
                        <span>Penalty: {loan.outstandingPenaltyFx.toFixed(2)} FX</span>
                        {loan.penaltyApplied ? (
                          <span className="inline-flex items-center gap-1 text-red-300 font-semibold">
                            <ShieldAlert className="w-3.5 h-3.5" /> One-time 2% overdue penalty applied
                          </span>
                        ) : null}
                      </div>

                      <div className="p-2 rounded-xl bg-[#05100b] border border-emerald-900/50 text-[10px] text-stone-300 space-y-0.5">
                        {fullPreview?.valid ? (
                          <div>
                            Full Payoff ({fullPreview.payFx.toFixed(2)} FX):{' '}
                            <strong className="text-cyan-300">{fullPreview.fxSpentDirect.toFixed(2)} FX</strong> direct
                            {fullPreview.fxShortfall > 0 ? (
                              <>
                                {' '}+ auto-convert{' '}
                                <strong className="text-amber-300">
                                  {fullPreview.localCoinsNeeded.toLocaleString()} Local C
                                </strong>{' '}
                                (@ {fxRate.toFixed(2)} C/FX)
                              </>
                            ) : null}
                          </div>
                        ) : null}
                        {partialPreview?.valid ? (
                          <div>
                            Partial ({partialPreview.payFx.toFixed(2)} FX):{' '}
                            <strong className="text-cyan-300">{partialPreview.fxSpentDirect.toFixed(2)} FX</strong> direct
                            {partialPreview.fxShortfall > 0 ? (
                              <>
                                {' '}+ auto-convert{' '}
                                <strong className="text-amber-300">
                                  {partialPreview.localCoinsNeeded.toLocaleString()} Local C
                                </strong>
                              </>
                            ) : null}
                          </div>
                        ) : null}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <input
                          type="number"
                          min={0.01}
                          max={totalDue}
                          step={10}
                          aria-label={`Repayment amount for Loan #${loan.id}`}
                          value={draftRaw}
                          onChange={(e) =>
                            setRepayInputs((prev) => ({ ...prev, [loan.id]: e.target.value }))
                          }
                          className="w-24 min-h-[44px] px-2 rounded-xl bg-[#05100b] border border-emerald-800/70 text-stone-100 font-bold"
                        />
                        <button
                          type="button"
                          disabled={!partialPreview?.valid || !partialPreview?.canAfford}
                          onClick={() => handleRepay(loan.id, false, draftAmt)}
                          className="flex-1 min-h-[44px] px-3 rounded-xl bg-emerald-600 disabled:bg-stone-800 disabled:text-stone-500 text-white font-bold text-[11px]"
                        >
                          Repay Amount
                        </button>
                        <button
                          type="button"
                          disabled={!fullPreview?.valid || !fullPreview?.canAfford}
                          onClick={() => handleRepay(loan.id, true)}
                          className="min-h-[44px] px-3 rounded-xl bg-gradient-to-b from-amber-400 to-amber-500 disabled:from-stone-800 disabled:to-stone-800 disabled:text-stone-500 text-stone-950 font-bold text-[11px] flex items-center gap-1"
                        >
                          <Coins className="w-3.5 h-3.5" /> Repay Full
                        </button>
                      </div>
                    </>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </SheetContainer>
  );
};
