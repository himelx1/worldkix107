import {
  DAYS_PER_WEEK,
  MONTHS_PER_YEAR,
  WEEKS_PER_MONTH,
  type BuildingInstance,
  type IcfLoanRecord,
  type IcfState,
  type WorldEngineState,
} from '../core/GameState';
import { FinanceSystem } from './FinanceSystem';

const OVERDUE_PENALTY_RATE = 0.02;
const DAYS_PER_MONTH = DAYS_PER_WEEK * WEEKS_PER_MONTH;

function round2(n: number): number {
  return Math.round((n + 1e-12) * 100) / 100;
}

export function formatCalendarDayLabel(totalDaysElapsed: number): string {
  const safeDays = Math.max(0, Math.floor(totalDaysElapsed));
  const daysPerYear = DAYS_PER_MONTH * MONTHS_PER_YEAR;
  const year = Math.floor(safeDays / daysPerYear) + 1;
  const remYear = safeDays % daysPerYear;
  const month = Math.floor(remYear / DAYS_PER_MONTH) + 1;
  const remMonth = remYear % DAYS_PER_MONTH;
  const week = Math.floor(remMonth / DAYS_PER_WEEK) + 1;
  const day = (remMonth % DAYS_PER_WEEK) + 1;
  return `Y${year} M${month} W${week} D${day}`;
}

export class IcfSystem {
  public static createInitialState(): IcfState {
    return {
      loans: [],
      nextLoanId: 1,
      maxActivePrincipalFx: 2500,
    };
  }

  public static ensureState(state: WorldEngineState): IcfState {
    if (!state.icf) {
      state.icf = this.createInitialState();
    }
    state.icf.loans ??= [];
    state.icf.nextLoanId = Math.max(1, Math.floor(state.icf.nextLoanId || 1));
    state.icf.maxActivePrincipalFx = Math.max(1000, state.icf.maxActivePrincipalFx || 2500);
    return state.icf;
  }

  public static getIcfBuilding(state: WorldEngineState): BuildingInstance | null {
    return state.buildings.find((b) => b.defId === 'icf') ?? null;
  }

  public static isIcfActive(state: WorldEngineState): boolean {
    const b = this.getIcfBuilding(state);
    return Boolean(b && b.status === 'active' && b.enabled);
  }

  public static getTotalActiveDebtFx(state: WorldEngineState): number {
    const icf = this.ensureState(state);
    let total = 0;
    for (const loan of icf.loans) {
      if (loan.status !== 'repaid') {
        total += (loan.outstandingPrincipalFx ?? 0) + (loan.outstandingPenaltyFx ?? 0);
      }
    }
    return round2(total);
  }

  public static getTotalActivePrincipalFx(state: WorldEngineState): number {
    const icf = this.ensureState(state);
    let total = 0;
    for (const loan of icf.loans) {
      if (loan.status !== 'repaid') {
        total += loan.outstandingPrincipalFx ?? 0;
      }
    }
    return round2(total);
  }

  public static getMaxCreditLimitFx(state: WorldEngineState): number {
    const b = this.getIcfBuilding(state);
    const lvl = b && b.status !== 'constructing' ? Math.max(1, b.level) : 0;
    if (lvl === 0) return 0;
    const econ = FinanceSystem.ensureEconomyState(state);
    const dynamicLimit = 2500 * lvl + Math.round((econ.gdpCurrent ?? 0) * 0.25);
    this.ensureState(state).maxActivePrincipalFx = dynamicLimit;
    return dynamicLimit;
  }

  public static getAvailableCreditFx(state: WorldEngineState): number {
    if (!this.isIcfActive(state)) return 0;
    return Math.max(0, round2(this.getMaxCreditLimitFx(state) - this.getTotalActivePrincipalFx(state)));
  }

  public static createLoan(
    state: WorldEngineState,
    rawAmountFx: number,
    rawDueTotalDays: number
  ): { ok: boolean; reason?: string; loan?: IcfLoanRecord } {
    if (!this.isIcfActive(state)) {
      const b = this.getIcfBuilding(state);
      return {
        ok: false,
        reason: b
          ? b.status === 'constructing'
            ? 'Wait for International Currency Fund construction to complete'
            : b.productionBottleneck || 'International Currency Fund must be road-connected and active'
          : 'Build the International Currency Fund (ICF) first',
      };
    }

    const amountFx = round2(rawAmountFx);
    if (!Number.isFinite(amountFx) || amountFx < 1) {
      return { ok: false, reason: 'Minimum ICF loan amount is 1.00 FX' };
    }

    const cal = state.calendar ?? {
      dayOfWeek: 1,
      weekOfMonth: 1,
      month: 1,
      year: state.year || 1,
      totalDaysElapsed: 0,
    };
    const currentDay = Math.max(0, Math.floor(cal.totalDaysElapsed));
    const dueDay = Math.floor(rawDueTotalDays);
    if (!Number.isFinite(dueDay) || dueDay <= currentDay) {
      return {
        ok: false,
        reason: `Due date must be strictly after today (${formatCalendarDayLabel(currentDay)})`,
      };
    }

    const available = this.getAvailableCreditFx(state);
    if (amountFx > available + 1e-6) {
      return {
        ok: false,
        reason: `Requested ${amountFx.toFixed(2)} FX exceeds available ICF credit (${available.toFixed(2)} FX)`,
      };
    }

    const icf = this.ensureState(state);
    const econ = FinanceSystem.ensureEconomyState(state);
    const loan: IcfLoanRecord = {
      id: icf.nextLoanId++,
      principalFx: amountFx,
      outstandingPrincipalFx: amountFx,
      outstandingPenaltyFx: 0,
      createdDay: currentDay,
      createdDateLabel: formatCalendarDayLabel(currentDay),
      dueDay,
      dueDateLabel: formatCalendarDayLabel(dueDay),
      status: 'active',
      penaltyApplied: false,
      penaltyRate: OVERDUE_PENALTY_RATE,
      totalRepaidFx: 0,
      totalLocalAutoConverted: 0,
    };
    icf.loans.unshift(loan);

    // 0% interest, 0% origination fee — proceeds appear directly in player FX balance
    state.foreignCurrency = round2((state.foreignCurrency ?? 0) + amountFx);

    FinanceSystem.recordTransaction(state, {
      type: 'icf_loan',
      currency: 'FX',
      amount: amountFx,
      fxRateUsed: econ.fxRate,
      summary: `ICF 0% Loan #${loan.id}: +${amountFx.toFixed(2)} FX (Due ${loan.dueDateLabel})`,
      source: 'icf',
      destination: 'foreign_currency',
    });

    return { ok: true, loan };
  }

  public static previewRepayment(
    state: WorldEngineState,
    loanId: number,
    requestedAmountFx?: number,
    payAll = false
  ): {
    valid: boolean;
    reason?: string;
    payFx: number;
    fxSpentDirect: number;
    fxShortfall: number;
    localCoinsNeeded: number;
    canAfford: boolean;
  } {
    const icf = this.ensureState(state);
    const loan = icf.loans.find((l) => l.id === loanId);
    if (!loan) {
      return {
        valid: false,
        reason: 'Loan not found',
        payFx: 0,
        fxSpentDirect: 0,
        fxShortfall: 0,
        localCoinsNeeded: 0,
        canAfford: false,
      };
    }
    if (loan.status === 'repaid') {
      return {
        valid: false,
        reason: 'Loan is already repaid',
        payFx: 0,
        fxSpentDirect: 0,
        fxShortfall: 0,
        localCoinsNeeded: 0,
        canAfford: false,
      };
    }

    const totalDue = round2((loan.outstandingPenaltyFx ?? 0) + (loan.outstandingPrincipalFx ?? 0));
    if (totalDue <= 0) {
      return {
        valid: false,
        reason: 'No remaining debt balance',
        payFx: 0,
        fxSpentDirect: 0,
        fxShortfall: 0,
        localCoinsNeeded: 0,
        canAfford: false,
      };
    }

    const targetFx = payAll
      ? totalDue
      : round2(Math.min(totalDue, Math.max(0, Number(requestedAmountFx ?? 0))));
    if (!Number.isFinite(targetFx) || targetFx < 0.01) {
      return {
        valid: false,
        reason: 'Enter at least 0.01 FX to repay',
        payFx: 0,
        fxSpentDirect: 0,
        fxShortfall: 0,
        localCoinsNeeded: 0,
        canAfford: false,
      };
    }

    const econ = FinanceSystem.ensureEconomyState(state);
    const curFx = round2(state.foreignCurrency ?? 0);
    const fxSpentDirect = round2(Math.min(curFx, targetFx));
    const fxShortfall = round2(Math.max(0, targetFx - fxSpentDirect));
    const localCoinsNeeded =
      fxShortfall > 0 ? Math.max(1, Math.ceil(fxShortfall * econ.fxRate - 1e-9)) : 0;
    const canAfford = state.coins + 1e-6 >= localCoinsNeeded;

    return {
      valid: true,
      payFx: targetFx,
      fxSpentDirect,
      fxShortfall,
      localCoinsNeeded,
      canAfford,
      reason: canAfford
        ? undefined
        : `Need ${localCoinsNeeded.toLocaleString()} Local Coins to cover ${fxShortfall.toFixed(2)} FX shortfall`,
    };
  }

  /**
   * Repays partial or full principal + penalty without resetting the due date.
   * If FX is insufficient, converts ONLY the exact needed Local Coins -> FX atomically.
   */
  public static repayLoan(
    state: WorldEngineState,
    loanId: number,
    requestedAmountFx?: number,
    payAll = false
  ): {
    ok: boolean;
    reason?: string;
    paidFx: number;
    localAutoConverted: number;
    loan?: IcfLoanRecord;
  } {
    const preview = this.previewRepayment(state, loanId, requestedAmountFx, payAll);
    if (!preview.valid) {
      return { ok: false, reason: preview.reason, paidFx: 0, localAutoConverted: 0 };
    }
    if (!preview.canAfford) {
      return { ok: false, reason: preview.reason, paidFx: 0, localAutoConverted: 0 };
    }

    const icf = this.ensureState(state);
    const loan = icf.loans.find((l) => l.id === loanId)!;
    const econ = FinanceSystem.ensureEconomyState(state);

    let localAutoConverted = 0;
    if (preview.fxShortfall > 0 && preview.localCoinsNeeded > 0) {
      const neededCoins = preview.localCoinsNeeded;
      if (state.coins + 1e-6 < neededCoins) {
        return { ok: false, reason: 'Insufficient Local Coins', paidFx: 0, localAutoConverted: 0 };
      }
      const fxAcquired = round2(neededCoins / econ.fxRate);
      state.coins = Math.max(0, state.coins - neededCoins);
      state.foreignCurrency = round2((state.foreignCurrency ?? 0) + fxAcquired);
      localAutoConverted = neededCoins;
      loan.totalLocalAutoConverted = round2((loan.totalLocalAutoConverted ?? 0) + neededCoins);

      FinanceSystem.recordTransaction(state, {
        type: 'fx_convert',
        currency: 'LOCAL',
        amount: -neededCoins,
        counterCurrency: 'FX',
        counterAmount: fxAcquired,
        fxRateUsed: econ.fxRate,
        summary: `Auto-converted ${neededCoins.toLocaleString()} Local -> ${fxAcquired.toFixed(2)} FX for ICF Loan #${loan.id}`,
        source: 'local_treasury',
        destination: 'icf_repayment',
      });
    }

    // Deduct FX payment cleanly without going negative
    const curFxAfterConv = round2(state.foreignCurrency ?? 0);
    if (curFxAfterConv + 1e-6 < preview.payFx) {
      return { ok: false, reason: 'Insufficient FX balance after conversion', paidFx: 0, localAutoConverted: 0 };
    }
    state.foreignCurrency = Math.max(0, round2(curFxAfterConv - preview.payFx));

    // Apply payment: penalty first, then principal (never reset or recalculate penalty or dueDay)
    let rem = preview.payFx;
    if (loan.outstandingPenaltyFx > 0) {
      const penPay = round2(Math.min(loan.outstandingPenaltyFx, rem));
      loan.outstandingPenaltyFx = Math.max(0, round2(loan.outstandingPenaltyFx - penPay));
      rem = round2(rem - penPay);
    }
    if (rem > 0 && loan.outstandingPrincipalFx > 0) {
      const prinPay = round2(Math.min(loan.outstandingPrincipalFx, rem));
      loan.outstandingPrincipalFx = Math.max(0, round2(loan.outstandingPrincipalFx - prinPay));
      rem = round2(rem - prinPay);
    }

    if (loan.outstandingPenaltyFx <= 0.009) loan.outstandingPenaltyFx = 0;
    if (loan.outstandingPrincipalFx <= 0.009) loan.outstandingPrincipalFx = 0;
    loan.totalRepaidFx = round2((loan.totalRepaidFx ?? 0) + preview.payFx);

    const cal = state.calendar ?? { totalDaysElapsed: 0 };
    if (loan.outstandingPrincipalFx === 0 && loan.outstandingPenaltyFx === 0) {
      loan.status = 'repaid';
      loan.repaidDay = Math.max(0, Math.floor(cal.totalDaysElapsed));
    }

    FinanceSystem.recordTransaction(state, {
      type: 'icf_repayment',
      currency: 'FX',
      amount: -preview.payFx,
      fxRateUsed: econ.fxRate,
      summary: `Repaid ${preview.payFx.toFixed(2)} FX on ICF Loan #${loan.id}${loan.status === 'repaid' ? ' (Settled)' : ''}`,
      source: 'foreign_currency',
      destination: 'icf',
    });

    return {
      ok: true,
      paidFx: preview.payFx,
      localAutoConverted,
      loan,
    };
  }

  /**
   * Evaluates overdue loans once per in-game calendar day.
   * Marks overdue status and applies the 2% penalty at most once per overdue loan.
   */
  public static onCalendarDayChanged(state: WorldEngineState): IcfLoanRecord[] {
    const icf = this.ensureState(state);
    const econ = FinanceSystem.ensureEconomyState(state);
    const currentDay = Math.max(0, Math.floor(state.calendar?.totalDaysElapsed ?? 0));
    const newlyPenalized: IcfLoanRecord[] = [];

    for (const loan of icf.loans) {
      if (loan.status === 'repaid') continue;
      if (currentDay > loan.dueDay) {
        loan.status = 'overdue';
        if (!loan.penaltyApplied) {
          const penaltyFx = round2(loan.outstandingPrincipalFx * OVERDUE_PENALTY_RATE);
          loan.penaltyApplied = true;
          loan.outstandingPenaltyFx = round2((loan.outstandingPenaltyFx ?? 0) + penaltyFx);
          newlyPenalized.push(loan);

          FinanceSystem.recordTransaction(state, {
            type: 'icf_penalty',
            currency: 'FX',
            amount: penaltyFx,
            fxRateUsed: econ.fxRate,
            summary: `ICF Loan #${loan.id} overdue penalty (+${penaltyFx.toFixed(2)} FX, one-time 2%)`,
            source: 'icf',
            destination: 'debt_ledger',
          });
        }
      }
    }

    return newlyPenalized;
  }
}
