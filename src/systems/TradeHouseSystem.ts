import { BUILDINGS } from '../data/buildings.data';
import { RESOURCE_LIST, RESOURCES, ResourceId } from '../data/resources.data';
import type { BuildingInstance, TradeHouseState, WorldEngineState } from '../core/GameState';
import { getTradeHouseLevelSpec, TRADE_HOUSE_LEVEL_SPECS } from './BuildingSimulation';
import { FinanceSystem } from './FinanceSystem';

const DEFAULT_WORLD_FX_DIVISOR = 10.0;

function round2(n: number): number {
  return Math.round((n + 1e-12) * 100) / 100;
}

function round4(n: number): number {
  return Math.round((n + 1e-12) * 10000) / 10000;
}

export interface TradeHouseTransactionResult {
  ok: boolean;
  reason?: string;
  quantity: number;
  fxAmount: number;
  localConvertedFromReserve: number;
}

export class TradeHouseSystem {
  public static createInitialState(state?: Pick<WorldEngineState, 'calendar' | 'timeOfDayHours'>): TradeHouseState {
    const hourIdx = state ? this.computeHourIndex(state) : 8;
    return {
      autoSellEnabled: false,
      defaultRetentionPct: 25,
      itemRetentionPct: {},
      inventory: {},
      hourlySoldCounts: {},
      currentHourIndex: hourIdx,
      lifetimeExportUnits: 0,
      lifetimeExportFx: 0,
      lifetimeImportUnits: 0,
      lifetimeImportFx: 0,
    };
  }

  public static computeHourIndex(state: Pick<WorldEngineState, 'calendar' | 'timeOfDayHours'>): number {
    const totalDays = Math.max(0, Math.floor(state.calendar?.totalDaysElapsed ?? 0));
    const rawHours = Number.isFinite(state.timeOfDayHours) ? state.timeOfDayHours : 0;
    const hourOfDay = Math.floor(((rawHours % 24) + 24) % 24);
    return totalDays * 24 + hourOfDay;
  }

  public static ensureState(state: WorldEngineState): TradeHouseState {
    if (!state.tradeHouse) {
      state.tradeHouse = this.createInitialState(state);
    }
    const th = state.tradeHouse;
    th.autoSellEnabled = Boolean(th.autoSellEnabled);
    th.defaultRetentionPct = this.clampPct(
      typeof th.defaultRetentionPct === 'number' ? th.defaultRetentionPct : 25
    );
    th.itemRetentionPct ??= {};
    th.inventory ??= {};
    th.hourlySoldCounts ??= {};
    if (typeof th.currentHourIndex !== 'number' || !Number.isFinite(th.currentHourIndex)) {
      th.currentHourIndex = this.computeHourIndex(state);
    }
    th.lifetimeExportUnits = Math.max(0, th.lifetimeExportUnits ?? 0);
    th.lifetimeExportFx = Math.max(0, th.lifetimeExportFx ?? 0);
    th.lifetimeImportUnits = Math.max(0, th.lifetimeImportUnits ?? 0);
    th.lifetimeImportFx = Math.max(0, th.lifetimeImportFx ?? 0);
    this.pruneZeroEntries(th);
    return th;
  }

  public static syncHourlyWindow(state: WorldEngineState): boolean {
    const th = this.ensureState(state);
    const curHour = this.computeHourIndex(state);
    if (th.currentHourIndex !== curHour) {
      th.currentHourIndex = curHour;
      th.hourlySoldCounts = {};
      return true;
    }
    return false;
  }

  private static pruneZeroEntries(th: TradeHouseState): void {
    for (const key of Object.keys(th.inventory) as ResourceId[]) {
      const val = th.inventory[key];
      if (typeof val !== 'number' || !Number.isFinite(val) || val <= 1e-6) {
        delete th.inventory[key];
      }
    }
  }

  private static clampPct(pct: number): number {
    if (!Number.isFinite(pct)) return 25;
    return Math.max(0, Math.min(100, Math.round(pct)));
  }

  public static getTradeHouseBuilding(state: WorldEngineState): BuildingInstance | null {
    return state.buildings.find((b) => b.defId === 'trade_house') ?? null;
  }

  public static isTradeHouseConstructed(state: WorldEngineState): boolean {
    const b = this.getTradeHouseBuilding(state);
    return Boolean(b && b.status !== 'constructing' && b.enabled);
  }

  public static isTradeHouseActive(state: WorldEngineState): boolean {
    const b = this.getTradeHouseBuilding(state);
    return Boolean(b && b.status === 'active' && b.enabled);
  }

  public static getLevel(state: WorldEngineState): number {
    const b = this.getTradeHouseBuilding(state);
    if (!b) return 0;
    return Math.max(1, Math.min(TRADE_HOUSE_LEVEL_SPECS.length, Math.floor(b.level || 1)));
  }

  public static getStorageCapPerItem(state: WorldEngineState): number {
    const b = this.getTradeHouseBuilding(state);
    if (!b || b.status === 'constructing') return 0;
    return getTradeHouseLevelSpec(b.level).storageCapPerItem;
  }

  public static getHourlySellCapPerItem(state: WorldEngineState): number {
    const b = this.getTradeHouseBuilding(state);
    if (!b || b.status === 'constructing') return 0;
    return getTradeHouseLevelSpec(b.level).hourlySellCapPerItem;
  }

  public static getStoredAmount(state: WorldEngineState, rid: ResourceId): number {
    const th = this.ensureState(state);
    const val = th.inventory[rid];
    return typeof val === 'number' && val > 1e-6 ? val : 0;
  }

  public static getTotalStoredUnits(state: WorldEngineState): number {
    const th = this.ensureState(state);
    let total = 0;
    for (const v of Object.values(th.inventory)) {
      if (typeof v === 'number' && v > 1e-6) total += v;
    }
    return round2(total);
  }

  public static getTotalStoredValueFx(state: WorldEngineState): number {
    const th = this.ensureState(state);
    let total = 0;
    for (const [k, v] of Object.entries(th.inventory)) {
      if (typeof v === 'number' && v > 1e-6) {
        total += v * this.getExportUnitPriceFx(state, k as ResourceId);
      }
    }
    return round2(total);
  }

  public static getRetentionPct(state: WorldEngineState, rid: ResourceId): number {
    const th = this.ensureState(state);
    const override = th.itemRetentionPct[rid];
    if (typeof override === 'number' && Number.isFinite(override)) {
      return this.clampPct(override);
    }
    return th.defaultRetentionPct;
  }

  public static hasRetentionOverride(state: WorldEngineState, rid: ResourceId): boolean {
    const th = this.ensureState(state);
    return typeof th.itemRetentionPct[rid] === 'number';
  }

  /**
   * Retention target for a specific item based strictly on that item's combined
   * ordinary storage capacity (never Trade House storage or cross-item capacity totals).
   */
  public static getRetentionTarget(state: WorldEngineState, rid: ResourceId): number {
    const ordinaryCap = Math.max(0, state.capacities[rid] ?? RESOURCES[rid]?.baseCap ?? 0);
    const pct = this.getRetentionPct(state, rid);
    return Math.floor((ordinaryCap * pct) / 100);
  }

  public static setDefaultRetentionPct(state: WorldEngineState, pct: number): { ok: boolean; pct: number } {
    const th = this.ensureState(state);
    th.defaultRetentionPct = this.clampPct(pct);
    return { ok: true, pct: th.defaultRetentionPct };
  }

  public static setItemRetentionPct(
    state: WorldEngineState,
    rid: ResourceId,
    pct: number | null
  ): { ok: boolean; pct: number } {
    const th = this.ensureState(state);
    if (!RESOURCES[rid]) return { ok: false, pct: th.defaultRetentionPct };
    if (pct === null) {
      delete th.itemRetentionPct[rid];
      return { ok: true, pct: th.defaultRetentionPct };
    }
    const clamped = this.clampPct(pct);
    th.itemRetentionPct[rid] = clamped;
    return { ok: true, pct: clamped };
  }

  public static setAutoSellEnabled(state: WorldEngineState, enabled: boolean): void {
    const th = this.ensureState(state);
    th.autoSellEnabled = Boolean(enabled);
  }

  public static getHourlySoldForItem(state: WorldEngineState, rid: ResourceId): number {
    this.syncHourlyWindow(state);
    const val = state.tradeHouse.hourlySoldCounts[rid];
    return typeof val === 'number' && val > 0 ? val : 0;
  }

  public static getRemainingHourlySellCap(state: WorldEngineState, rid: ResourceId): number {
    if (!this.isTradeHouseActive(state)) return 0;
    const cap = this.getHourlySellCapPerItem(state);
    const sold = this.getHourlySoldForItem(state, rid);
    return Math.max(0, round4(cap - sold));
  }

  /**
   * Deposits production surplus atomically into sparse Trade House temp storage.
   * Respects per-item Level 1-9 capacity and supports dynamic Level 10 unlimited storage.
   */
  public static depositFromProduction(state: WorldEngineState, rid: ResourceId, amount: number): number {
    if (amount <= 1e-6 || !this.isTradeHouseConstructed(state)) return 0;
    const th = this.ensureState(state);
    const cap = this.getStorageCapPerItem(state);
    const cur = this.getStoredAmount(state, rid);
    const room = Number.isFinite(cap) ? Math.max(0, cap - cur) : amount;
    const added = Math.min(amount, room);
    if (added <= 1e-6) return 0;
    th.inventory[rid] = round4(cur + added);
    return added;
  }

  public static getExportUnitPriceFx(state: WorldEngineState, rid: ResourceId): number {
    const baseMarket = state.marketPrices[rid] ?? RESOURCES[rid]?.basePrice ?? 1;
    let worldFx = baseMarket / DEFAULT_WORLD_FX_DIVISOR;
    let mult = 0.9;
    if (state.activePolicies?.includes('free_trade_act')) mult *= 1.1;
    if (state.activeEvent?.id === 'merchant_caravan') mult *= 1.18;
    const hasCustoms = state.buildings.some((b) => b.status === 'active' && BUILDINGS[b.defId]?.isCustoms);
    if (hasCustoms) mult *= 1.04;
    worldFx *= mult;
    return Math.max(0.05, round2(worldFx));
  }

  public static getImportUnitPriceFx(state: WorldEngineState, rid: ResourceId): number {
    const baseMarket = state.marketPrices[rid] ?? RESOURCES[rid]?.basePrice ?? 1;
    const exportFx = this.getExportUnitPriceFx(state, rid);
    const rawImport = (baseMarket / DEFAULT_WORLD_FX_DIVISOR) * 1.2;
    // Enforce clean buy > sell spread so manual import can never arbitrage exports
    return Math.max(0.08, round2(Math.max(rawImport, exportFx * 1.18)));
  }

  public static manualSell(
    state: WorldEngineState,
    rid: ResourceId,
    requestedAmount: number
  ): TradeHouseTransactionResult {
    this.syncHourlyWindow(state);
    if (!RESOURCES[rid]) {
      return { ok: false, reason: 'Unknown item', quantity: 0, fxAmount: 0, localConvertedFromReserve: 0 };
    }
    if (!this.isTradeHouseConstructed(state)) {
      return {
        ok: false,
        reason: 'Construct an enabled Trade House first',
        quantity: 0,
        fxAmount: 0,
        localConvertedFromReserve: 0,
      };
    }
    if (!this.isTradeHouseActive(state)) {
      const b = this.getTradeHouseBuilding(state);
      return {
        ok: false,
        reason: b?.productionBottleneck || 'Trade House must be road-connected and active',
        quantity: 0,
        fxAmount: 0,
        localConvertedFromReserve: 0,
      };
    }

    const th = this.ensureState(state);
    const inv = this.getStoredAmount(state, rid);
    if (inv <= 1e-6) {
      return {
        ok: false,
        reason: `No ${RESOURCES[rid].name} available in Trade House temporary storage`,
        quantity: 0,
        fxAmount: 0,
        localConvertedFromReserve: 0,
      };
    }

    const remainingCap = this.getRemainingHourlySellCap(state, rid);
    if (remainingCap <= 1e-6) {
      return {
        ok: false,
        reason: `Hourly sell limit (${this.getHourlySellCapPerItem(state).toLocaleString()}/hr) reached for ${RESOURCES[rid].name}`,
        quantity: 0,
        fxAmount: 0,
        localConvertedFromReserve: 0,
      };
    }

    const req = Number.isFinite(requestedAmount) ? Math.max(0, requestedAmount) : 0;
    if (req <= 0) {
      return { ok: false, reason: 'Enter a positive sell quantity', quantity: 0, fxAmount: 0, localConvertedFromReserve: 0 };
    }

    const sellQty = round4(Math.min(req, inv, remainingCap));
    if (sellQty <= 1e-6) {
      return { ok: false, reason: 'Sellable quantity is zero', quantity: 0, fxAmount: 0, localConvertedFromReserve: 0 };
    }

    return this.executeSale(state, th, rid, sellQty, 'manual');
  }

  private static executeSale(
    state: WorldEngineState,
    th: TradeHouseState,
    rid: ResourceId,
    sellQty: number,
    mode: 'manual' | 'auto'
  ): TradeHouseTransactionResult {
    const unitFx = this.getExportUnitPriceFx(state, rid);
    const grossFx = round2(sellQty * unitFx);
    if (grossFx < 0.01) {
      return {
        ok: false,
        reason: 'Quantity too small to settle 0.01 FX',
        quantity: 0,
        fxAmount: 0,
        localConvertedFromReserve: 0,
      };
    }

    const prevInv = this.getStoredAmount(state, rid);
    const nextInv = round4(Math.max(0, prevInv - sellQty));
    if (nextInv <= 1e-6) {
      delete th.inventory[rid];
    } else {
      th.inventory[rid] = nextInv;
    }

    th.hourlySoldCounts[rid] = round4((th.hourlySoldCounts[rid] ?? 0) + sellQty);
    th.lifetimeExportUnits = round2(th.lifetimeExportUnits + sellQty);
    th.lifetimeExportFx = round2(th.lifetimeExportFx + grossFx);

    state.stats.tradesCompleted = (state.stats.tradesCompleted ?? 0) + 1;

    const econ = FinanceSystem.ensureEconomyState(state);
    const yearNow = state.calendar?.year ?? state.year ?? 1;
    econ.yearlyAccumulators ??= { year: yearNow, exportFx: 0, importFx: 0 };
    if (econ.yearlyAccumulators.year !== yearNow) {
      econ.yearlyAccumulators = { year: yearNow, exportFx: 0, importFx: 0 };
    }
    econ.yearlyAccumulators.exportFx = round2(econ.yearlyAccumulators.exportFx + grossFx);

    const settlement = FinanceSystem.creditExportFxWithReserve(state, grossFx, {
      summary: `${mode === 'auto' ? 'Auto-sold' : 'Exported'} ${sellQty.toLocaleString()} ${RESOURCES[rid].name} (+${grossFx.toFixed(2)} FX)`,
      itemId: rid,
      quantity: sellQty,
      source: 'trade_house',
      destination: 'foreign_buyer',
    });

    state.tradeBalance = Math.round((state.tradeBalance ?? 0) + grossFx * econ.fxRate);

    // Gentle international supply price drift
    state.marketPrevPrices ??= {};
    const curPrice = state.marketPrices[rid] ?? RESOURCES[rid].basePrice;
    state.marketPrevPrices[rid] = curPrice;
    const base = RESOURCES[rid].basePrice;
    state.marketPrices[rid] = Number(
      Math.max(base * 0.6, curPrice * (1 - Math.min(0.06, sellQty * 0.0002))).toFixed(2)
    );

    return {
      ok: true,
      quantity: sellQty,
      fxAmount: grossFx,
      localConvertedFromReserve: settlement.convertedLocal,
    };
  }

  public static manualBuy(
    state: WorldEngineState,
    rid: ResourceId,
    requestedAmount: number
  ): TradeHouseTransactionResult {
    if (!RESOURCES[rid]) {
      return { ok: false, reason: 'Unknown item', quantity: 0, fxAmount: 0, localConvertedFromReserve: 0 };
    }
    if (!this.isTradeHouseConstructed(state)) {
      return {
        ok: false,
        reason: 'Construct an enabled Trade House first',
        quantity: 0,
        fxAmount: 0,
        localConvertedFromReserve: 0,
      };
    }
    if (!this.isTradeHouseActive(state)) {
      const b = this.getTradeHouseBuilding(state);
      return {
        ok: false,
        reason: b?.productionBottleneck || 'Trade House must be road-connected and active',
        quantity: 0,
        fxAmount: 0,
        localConvertedFromReserve: 0,
      };
    }

    const req = Number.isFinite(requestedAmount) ? Math.floor(requestedAmount) : 0;
    if (req <= 0) {
      return { ok: false, reason: 'Enter a positive purchase quantity', quantity: 0, fxAmount: 0, localConvertedFromReserve: 0 };
    }

    const ordCap = Math.max(0, state.capacities[rid] ?? RESOURCES[rid].baseCap);
    const curOrd = Math.max(0, state.resources[rid] ?? 0);
    const freeSpace = Math.floor(Math.max(0, ordCap - curOrd));
    if (freeSpace <= 0) {
      return {
        ok: false,
        reason: `Ordinary city storage full for ${RESOURCES[rid].name} (${Math.floor(curOrd)}/${ordCap})`,
        quantity: 0,
        fxAmount: 0,
        localConvertedFromReserve: 0,
      };
    }

    const buyQty = Math.min(req, freeSpace);
    const unitFx = this.getImportUnitPriceFx(state, rid);
    const totalFx = round2(buyQty * unitFx);
    const curFx = round2(state.foreignCurrency ?? 0);
    if (curFx + 1e-6 < totalFx) {
      return {
        ok: false,
        reason: `Insufficient FX (need ${totalFx.toFixed(2)} FX, have ${curFx.toFixed(2)} FX)`,
        quantity: 0,
        fxAmount: 0,
        localConvertedFromReserve: 0,
      };
    }

    const th = this.ensureState(state);
    // Spend FX directly (allowed below FX reserve target) and deliver strictly into ordinary city storage
    state.foreignCurrency = Math.max(0, round2(curFx - totalFx));
    state.resources[rid] = Math.min(ordCap, curOrd + buyQty);

    th.lifetimeImportUnits = round2(th.lifetimeImportUnits + buyQty);
    th.lifetimeImportFx = round2(th.lifetimeImportFx + totalFx);
    state.stats.tradesCompleted = (state.stats.tradesCompleted ?? 0) + 1;

    const econ = FinanceSystem.ensureEconomyState(state);
    const yearNow = state.calendar?.year ?? state.year ?? 1;
    econ.yearlyAccumulators ??= { year: yearNow, exportFx: 0, importFx: 0 };
    if (econ.yearlyAccumulators.year !== yearNow) {
      econ.yearlyAccumulators = { year: yearNow, exportFx: 0, importFx: 0 };
    }
    econ.yearlyAccumulators.importFx = round2(econ.yearlyAccumulators.importFx + totalFx);

    state.tradeBalance = Math.round((state.tradeBalance ?? 0) - totalFx * econ.fxRate);

    FinanceSystem.recordTransaction(state, {
      type: 'trade_import',
      currency: 'FX',
      amount: -totalFx,
      fxRateUsed: econ.fxRate,
      summary: `Imported ${buyQty.toLocaleString()} ${RESOURCES[rid].name} (-${totalFx.toFixed(2)} FX)`,
      itemId: rid,
      quantity: buyQty,
      source: 'foreign_market',
      destination: 'ordinary_storage',
    });

    state.marketPrevPrices ??= {};
    const curPrice = state.marketPrices[rid] ?? RESOURCES[rid].basePrice;
    state.marketPrevPrices[rid] = curPrice;
    const base = RESOURCES[rid].basePrice;
    state.marketPrices[rid] = Number(
      Math.min(base * 1.65, curPrice * (1 + Math.min(0.06, buyQty * 0.0002))).toFixed(2)
    );

    return {
      ok: true,
      quantity: buyQty,
      fxAmount: totalFx,
      localConvertedFromReserve: 0,
    };
  }

  /**
   * Executes one simulation tick of Trade House automation:
   * resets hourly quota when the in-game hour advances and auto-sells items
   * strictly from Trade House temporary storage within shared hourly caps.
   */
  public static tickTradeHouse(state: WorldEngineState): {
    itemsSold: number;
    fxEarned: number;
    localConverted: number;
  } {
    this.syncHourlyWindow(state);
    const th = this.ensureState(state);
    if (!th.autoSellEnabled || !this.isTradeHouseActive(state)) {
      return { itemsSold: 0, fxEarned: 0, localConverted: 0 };
    }

    let itemsSold = 0;
    let fxEarned = 0;
    let localConverted = 0;

    for (const rid of Object.keys(th.inventory) as ResourceId[]) {
      if (!RESOURCES[rid]) continue;
      const inv = this.getStoredAmount(state, rid);
      if (inv <= 1e-6) continue;
      const remainingCap = this.getRemainingHourlySellCap(state, rid);
      if (remainingCap <= 1e-6) continue;

      const batchQty = round4(Math.min(inv, remainingCap));
      if (batchQty <= 1e-6) continue;

      const res = this.executeSale(state, th, rid, batchQty, 'auto');
      if (res.ok) {
        itemsSold += res.quantity;
        fxEarned = round2(fxEarned + res.fxAmount);
        localConverted = round2(localConverted + res.localConvertedFromReserve);
      }
    }

    this.pruneZeroEntries(th);
    return { itemsSold, fxEarned, localConverted };
  }

  public static getAllRegisteredResourceIds(): ResourceId[] {
    return RESOURCE_LIST.map((r) => r.id);
  }
}
