import React from 'react';
import { ArrowLeftRight, Building2, Globe, Landmark, PackageCheck } from 'lucide-react';
import { formatCompactNumber } from '../../core/Formatters';
import { EconomySystem } from '../../systems/EconomySystem';
import { IcfSystem } from '../../systems/IcfSystem';
import { TradeHouseSystem } from '../../systems/TradeHouseSystem';
import { GameController, GameSnapshot } from '../bridge/GameController';
import { SheetContainer } from './SheetContainer';

export const EconomySheet: React.FC<{ snap: GameSnapshot }> = ({ snap }) => {
  const { state } = snap;
  const fireDiscount = Math.round(EconomySystem.getFireUpkeepDiscount(state) * 100);
  const latestLedger = state.ledger[state.ledger.length - 1];

  const thBuilding = TradeHouseSystem.getTradeHouseBuilding(state);
  const thLevel = TradeHouseSystem.getLevel(state);
  const thCapPerItem = thBuilding ? TradeHouseSystem.getStorageCapPerItem(state) : 0;
  const thHourlyCap = thBuilding ? TradeHouseSystem.getHourlySellCapPerItem(state) : 0;
  const thStored = TradeHouseSystem.getTotalStoredUnits(state);
  const thAutoSell = TradeHouseSystem.ensureState(state).autoSellEnabled;

  const icfBuilding = IcfSystem.getIcfBuilding(state);
  const icfAvailable = IcfSystem.getAvailableCreditFx(state);
  const icfDebt = IcfSystem.getTotalActiveDebtFx(state);

  return (
    <SheetContainer
      title="Economy & National Finance"
      subtitle={`Treasury: ${Math.floor(state.coins).toLocaleString()} C · Foreign Reserve: ${(state.foreignCurrency ?? 0).toFixed(2)} FX`}
    >
      <div className="space-y-4 min-w-0 tabular-nums">
        {/* Tax Policy Selector with Live Preview */}
        <div className="p-3 rounded-2xl bg-emerald-950/50 border border-emerald-900/50 space-y-2.5 min-w-0">
          <div className="flex items-center justify-between text-xs gap-2">
            <span className="font-semibold text-stone-200">Tax Rate Policy</span>
            <span className="text-stone-300">
              {state.taxRate <= 0.6
                ? '+8 Happiness'
                : state.taxRate <= 1.05
                  ? 'Balanced (0 Happiness)'
                  : state.taxRate <= 1.55
                    ? '-12 Happiness'
                    : '-26 Happiness'}
            </span>
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            {[
              [0.5, 'Low 0.5×'],
              [1.0, 'Normal 1×'],
              [1.5, 'High 1.5×'],
              [2.0, 'Max 2×'],
            ].map(([rate, label]) => {
              const numRate = Number(rate);
              const preview = EconomySystem.getTaxImpactPreview(state, numRate);
              const active = Math.abs(state.taxRate - numRate) < 0.05;
              return (
                <button
                  key={String(rate)}
                  type="button"
                  onClick={() => GameController.dispatch({ type: 'SET_TAX_RATE', rate: numRate })}
                  className={`min-h-[48px] px-1 rounded-xl text-[11px] font-medium transition-colors flex flex-col items-center justify-center ${
                    active
                      ? 'bg-amber-500 text-stone-950 font-bold'
                      : 'bg-stone-900 text-stone-300 hover:text-white'
                  }`}
                >
                  <span>{label}</span>
                  <span className={`text-[9px] ${active ? 'text-stone-900' : 'text-stone-400'}`}>
                    {preview.netPerMin >= 0 ? `+${preview.netPerMin}` : preview.netPerMin}C/m
                    {preview.happinessDelta !== 0
                      ? ` · ${preview.happinessDelta > 0 ? `+${preview.happinessDelta}` : preview.happinessDelta}H`
                      : ''}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Rolling Financial Ledger */}
        <div className="grid grid-cols-4 gap-2 text-center text-xs">
          <div className="p-2.5 rounded-xl bg-emerald-950/45 border border-emerald-900/45">
            <div className="text-[10px] text-stone-400">Tax/min</div>
            <div className="font-bold text-emerald-300">+{latestLedger?.taxIncome ?? 0}</div>
          </div>
          <div className="p-2.5 rounded-xl bg-emerald-950/45 border border-emerald-900/45">
            <div className="text-[10px] text-stone-400">Upkeep/m</div>
            <div className="font-bold text-orange-300">-{latestLedger?.upkeepExpense ?? 0}</div>
          </div>
          <div className="p-2.5 rounded-xl bg-emerald-950/45 border border-emerald-900/45">
            <div className="text-[10px] text-stone-400">Wages/m</div>
            <div className="font-bold text-orange-300">-{latestLedger?.wageExpense ?? 0}</div>
          </div>
          <div className="p-2.5 rounded-xl bg-emerald-950/45 border border-emerald-900/45">
            <div className="text-[10px] text-stone-400">Net/min</div>
            <div
              className={`font-bold ${
                (latestLedger?.net ?? 0) >= 0 ? 'text-amber-300' : 'text-red-400'
              }`}
            >
              {(latestLedger?.net ?? 0) >= 0 ? `+${latestLedger?.net ?? 0}` : latestLedger?.net ?? 0}
            </div>
          </div>
        </div>

        {fireDiscount > 0 || state.activeEvent?.id === 'merchant_caravan' || state.activePolicies?.includes('free_trade_act') ? (
          <div className="px-3 py-2 rounded-xl bg-amber-950/45 border border-amber-700/45 text-[11px] text-amber-200 flex flex-wrap gap-3">
            {fireDiscount > 0 ? <span>Fire Brigade Upkeep Savings: -{fireDiscount}%</span> : null}
            {state.activePolicies?.includes('free_trade_act') ? (
              <span>Open Harbor Charter: +10% Export FX Prices</span>
            ) : null}
            {state.activeEvent?.id === 'merchant_caravan' ? (
              <span>Merchant Caravan: +18% Export FX Prices ({state.activeEvent.ticksRemaining}s)</span>
            ) : null}
          </div>
        ) : null}

        {/* International Trade House & ICF Access Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div className="p-3 rounded-2xl bg-[#081912] border border-emerald-700/55 space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-bold text-emerald-300">
                <PackageCheck className="w-4 h-4 shrink-0" />
                Trade House
              </span>
              <span className="text-[11px] text-stone-300">
                {thBuilding ? `Lv.${thLevel}/10` : 'Not Built'}
              </span>
            </div>
            <div className="text-[11px] text-stone-300">
              {thBuilding ? (
                <>
                  Yard Stock: <strong className="text-stone-100">{formatCompactNumber(thStored)}</strong> · Auto-Sell{' '}
                  <strong className={thAutoSell ? 'text-emerald-300' : 'text-amber-300'}>
                    {thAutoSell ? 'ON' : 'OFF'}
                  </strong>
                  <div className="text-[10px] text-stone-400 mt-0.5">
                    Cap/Item: {Number.isFinite(thCapPerItem) ? formatCompactNumber(thCapPerItem) : 'Unlimited'} · Sell Cap:{' '}
                    {formatCompactNumber(thHourlyCap)}/hr
                  </div>
                </>
              ) : (
                'International FX exports, imports, retention targets & one-way temporary yard (3×20).'
              )}
            </div>
            <button
              type="button"
              onClick={() => GameController.openTradeHouse()}
              className="w-full min-h-[44px] px-3 rounded-xl bg-gradient-to-b from-amber-400 to-amber-500 text-stone-950 font-bold text-xs"
            >
              Open Trade House
            </button>
          </div>

          <div className="p-3 rounded-2xl bg-[#081912] border border-cyan-700/55 space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-bold text-cyan-300">
                <Landmark className="w-4 h-4 shrink-0" />
                ICF Credit &amp; Loans
              </span>
              <span className="text-[11px] text-stone-300">
                {icfBuilding ? `Lv.${icfBuilding.level}/5` : 'Not Built'}
              </span>
            </div>
            <div className="text-[11px] text-stone-300">
              {icfBuilding ? (
                <>
                  Available: <strong className="text-emerald-300">{icfAvailable.toFixed(0)} FX</strong> · Debt:{' '}
                  <strong className={icfDebt > 0 ? 'text-orange-300' : 'text-stone-200'}>
                    {icfDebt.toFixed(2)} FX
                  </strong>
                  <div className="text-[10px] text-stone-400 mt-0.5">
                    0% Interest · 0% Origination Fee · 2% Overdue Penalty
                  </div>
                </>
              ) : (
                '0% interest FX sovereign loans with custom calendar due dates (2×2).'
              )}
            </div>
            <button
              type="button"
              onClick={() => GameController.openIcf()}
              className="w-full min-h-[44px] px-3 rounded-xl bg-cyan-500/20 border border-cyan-500/60 text-cyan-200 font-bold text-xs"
            >
              Open ICF Facility
            </button>
          </div>
        </div>

        {/* International Macro, FX Reserve & Central Converter Link */}
        <div className="p-3 rounded-2xl bg-gradient-to-b from-[#0d2433] to-[#081722] border border-cyan-700/50 space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="flex items-center gap-1.5 font-bold text-cyan-200">
              <Globe className="w-4 h-4 text-cyan-400 shrink-0" />
              Forex Reserve &amp; Macro Economy
            </span>
            <span className="text-[11px] text-cyan-300 font-semibold">
              1 FX = {(state.economy?.fxRate ?? 10).toFixed(2)} C · Reserve {(state.economy?.fxReserveTargetFx ?? 0).toFixed(0)} FX
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2 text-center text-xs">
            <div className="p-2 rounded-xl bg-[#07151f] border border-cyan-900/50">
              <div className="text-[10px] text-stone-400">Foreign Reserve</div>
              <div className="font-bold text-cyan-300">{(state.foreignCurrency ?? 0).toFixed(2)} FX</div>
            </div>
            <div className="p-2 rounded-xl bg-[#07151f] border border-cyan-900/50">
              <div className="text-[10px] text-stone-400">GDP / Inflation</div>
              <div className="font-bold text-stone-100">
                {(state.economy?.gdpCurrent ?? 0).toLocaleString()} · {(state.economy?.inflationRate ?? 0).toFixed(1)}%
              </div>
            </div>
            <div className="p-2 rounded-xl bg-[#07151f] border border-cyan-900/50">
              <div className="text-[10px] text-stone-400">Trade Balance</div>
              <div
                className={`font-bold ${
                  (state.tradeBalance ?? 0) >= 0 ? 'text-emerald-300' : 'text-red-300'
                }`}
              >
                {(state.tradeBalance ?? 0) >= 0 ? '+' : ''}
                {Math.round(state.tradeBalance ?? 0)}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => GameController.openNationalStats('economy')}
            className="w-full min-h-[44px] px-3 rounded-xl bg-cyan-500/20 border border-cyan-500/55 text-cyan-200 font-bold text-xs flex items-center justify-center gap-1.5"
          >
            <ArrowLeftRight className="w-4 h-4" />
            Open Central FX Converter &amp; Annual GDP Reports
          </button>
        </div>

        {/* Corporate Competition & Sector Market Share */}
        {(state.corporateStats?.length ?? 0) > 0 ? (
          <div className="p-3 rounded-2xl bg-[#0b1f16] border border-emerald-700/50 space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="flex items-center gap-1.5 font-bold text-amber-300">
                <Building2 className="w-4 h-4 shrink-0" />
                Corporate Competition &amp; Sectors
              </span>
              <span className="text-[11px] text-stone-400">
                {state.corporateStats!.length} active sectors
              </span>
            </div>
            <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
              {state.corporateStats!.map((cs) => (
                <div
                  key={cs.sector}
                  className="p-2 rounded-xl bg-[#07150e] border border-emerald-900/50 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-stone-100 truncate capitalize">
                      {cs.sector.replace(/_/g, ' ')}
                    </div>
                    <div className="text-[10px] text-stone-400">
                      {cs.buildings} HQ/Offices · {cs.workers} staff
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-bold text-emerald-300">+{cs.profitPerMin}C/m</div>
                    <div className="text-[10px] text-amber-300">{cs.marketSharePct}% share</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </SheetContainer>
  );
};
