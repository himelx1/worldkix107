import React, { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowUpCircle,
  Check,
  Coins,
  Globe,
  Hammer,
  Package,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import { formatCompactNumber } from '../../core/Formatters';
import { RESOURCE_LIST, RESOURCES, ResourceId } from '../../data/resources.data';
import { TRADE_HOUSE_LEVEL_SPECS, getTradeHouseLevelSpec } from '../../systems/BuildingSimulation';
import { BuildingSystem } from '../../systems/BuildingSystem';
import { TradeHouseSystem } from '../../systems/TradeHouseSystem';
import { GameController, GameSnapshot } from '../bridge/GameController';
import { SheetContainer } from './SheetContainer';

type TradeHouseTab = 'trade' | 'storage' | 'retention' | 'upgrades';
type CategoryFilter = 'all' | 'materials' | 'food' | 'goods';

const CATEGORY_MAP: Record<CategoryFilter, (cat: string) => boolean> = {
  all: () => true,
  materials: (c) => c === 'raw' || c === 'intermediate',
  food: (c) => c === 'food',
  goods: (c) => c === 'manufactured',
};

export const TradeHouseSheet: React.FC<{ snap: GameSnapshot }> = ({ snap }) => {
  const { state } = snap;
  const [tab, setTab] = useState<TradeHouseTab>('trade');
  const [query, setQuery] = useState('');
  const [catFilter, setCatFilter] = useState<CategoryFilter>('all');
  const [customQtyMap, setCustomQtyMap] = useState<Partial<Record<ResourceId, string>>>({});
  const [retentionDraftMap, setRetentionDraftMap] = useState<Partial<Record<ResourceId, string>>>({});
  const [defaultRetentionDraft, setDefaultRetentionDraft] = useState<string>(() =>
    String(TradeHouseSystem.ensureState(state).defaultRetentionPct)
  );
  const [fxReserveDraft, setFxReserveDraft] = useState<string>(() =>
    String(state.economy?.fxReserveTargetFx ?? 0)
  );
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const thBuilding = TradeHouseSystem.getTradeHouseBuilding(state);
  const thState = TradeHouseSystem.ensureState(state);
  const isConstructed = TradeHouseSystem.isTradeHouseConstructed(state);
  const isActive = TradeHouseSystem.isTradeHouseActive(state);
  const level = TradeHouseSystem.getLevel(state);
  const curSpec = getTradeHouseLevelSpec(Math.max(1, level));
  const storageCapText = Number.isFinite(curSpec.storageCapPerItem)
    ? formatCompactNumber(curSpec.storageCapPerItem)
    : 'Unlimited';

  const upgradePreview = thBuilding ? BuildingSystem.getBuildingUpgradePreview(thBuilding, state) : null;
  const totalStoredUnits = TradeHouseSystem.getTotalStoredUnits(state);
  const totalStoredFxValue = TradeHouseSystem.getTotalStoredValueFx(state);

  const q = query.trim().toLowerCase();
  const filteredResources = useMemo(() => {
    return RESOURCE_LIST.filter((r) => {
      if (!CATEGORY_MAP[catFilter](r.category)) return false;
      if (q && !r.name.toLowerCase().includes(q) && !r.shortCode.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [catFilter, q]);

  const storedItems = useMemo(() => {
    return RESOURCE_LIST.map((r) => {
      const amount = TradeHouseSystem.getStoredAmount(state, r.id);
      return {
        def: r,
        amount,
        exportFx: TradeHouseSystem.getExportUnitPriceFx(state, r.id),
      };
    }).filter((entry) => entry.amount > 0);
  }, [state, state.tradeHouse?.inventory, state.tick]);

  const handleManualSell = (rid: ResourceId, qty: number) => {
    const res = GameController.dispatchResult({
      type: 'TRADE_HOUSE_MANUAL_SELL',
      resourceId: rid,
      amount: qty,
    });
    setFeedback({
      ok: res.ok,
      text: res.ok
        ? `Exported ${RESOURCES[rid].name} settled in FX.`
        : res.reason ?? 'Export failed.',
    });
  };

  const handleManualBuy = (rid: ResourceId, qty: number) => {
    const res = GameController.dispatchResult({
      type: 'TRADE_HOUSE_MANUAL_BUY',
      resourceId: rid,
      amount: qty,
    });
    setFeedback({
      ok: res.ok,
      text: res.ok
        ? `Imported ${RESOURCES[rid].name} delivered to ordinary city storage.`
        : res.reason ?? 'Import failed.',
    });
  };

  const handleApplyDefaultRetention = (rawVal: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(rawVal)));
    setDefaultRetentionDraft(String(clamped));
    const res = GameController.dispatchResult({
      type: 'TRADE_HOUSE_SET_DEFAULT_RETENTION',
      pct: clamped,
    });
    setFeedback({
      ok: res.ok,
      text: res.ok ? `Global default retention set to ${clamped}%.` : res.reason ?? 'Failed.',
    });
  };

  const handleSetItemRetention = (rid: ResourceId, pct: number | null) => {
    const res = GameController.dispatchResult({
      type: 'TRADE_HOUSE_SET_ITEM_RETENTION',
      resourceId: rid,
      pct,
    });
    if (pct === null) {
      setRetentionDraftMap((prev) => {
        const next = { ...prev };
        delete next[rid];
        return next;
      });
    }
    setFeedback({
      ok: res.ok,
      text: res.ok
        ? pct === null
          ? `${RESOURCES[rid].name} retention reset to global default (${thState.defaultRetentionPct}%).`
          : `${RESOURCES[rid].name} retention override set to ${pct}%.`
        : res.reason ?? 'Failed.',
    });
  };

  const handleApplyFxReserve = (rawTarget: number) => {
    const safeTarget = Math.max(0, Number(rawTarget.toFixed(2)));
    setFxReserveDraft(String(safeTarget));
    const res = GameController.dispatchResult({
      type: 'SET_FX_RESERVE_TARGET',
      targetFx: safeTarget,
    });
    setFeedback({
      ok: res.ok,
      text: res.ok
        ? `FX reserve target updated to ${safeTarget.toFixed(2)} FX.`
        : res.reason ?? 'Failed to update FX reserve target.',
    });
  };

  return (
    <SheetContainer
      title={thBuilding ? `Trade House · Lv.${level}/10` : 'Trade House (Not Built)'}
      subtitle={`FX ${(state.foreignCurrency ?? 0).toFixed(2)} · Treasury ${Math.floor(state.coins).toLocaleString()} C · 1 FX = ${(state.economy?.fxRate ?? 10).toFixed(2)} C`}
    >
      <div className="space-y-3 tabular-nums text-xs min-w-0">
        {/* Placement / Status Callout */}
        {!thBuilding ? (
          <div className="p-3 rounded-2xl bg-[#0d2433] border border-cyan-700/60 space-y-2">
            <div className="font-bold text-cyan-200">Build Your Integrated Trade House (3×20)</div>
            <p className="text-[11px] text-stone-300 leading-relaxed">
              Combines a 3×2 Main Customs Hall and a 3×18 Temporary Export Yard into one facility. Retention settings still configure automatically in advance.
            </p>
            <button
              type="button"
              onClick={() => {
                GameController.setTool({ mode: 'build', defId: 'trade_house', rotation: 0, targetLevel: 1 });
                GameController.setActiveSheet('none');
              }}
              className="w-full min-h-[44px] px-3 rounded-xl bg-gradient-to-b from-amber-400 to-amber-500 text-stone-950 font-bold flex items-center justify-center gap-1.5"
            >
              <Hammer className="w-4 h-4" />
              Place Trade House (3×20)
            </button>
          </div>
        ) : !isActive ? (
          <div className="p-3 rounded-2xl bg-amber-950/60 border border-amber-700/60 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="font-bold text-amber-200">
                {thBuilding.status === 'constructing'
                  ? `Under Construction (${Math.round(thBuilding.buildProgress * 100)}%)`
                  : thBuilding.productionBottleneck || 'Connect Trade House to a road & power/water'}
              </div>
              <div className="text-[11px] text-stone-300">
                Storage Cap/Item: {storageCapText} · Hourly Sell Cap/Item: {curSpec.hourlySellCapPerItem.toLocaleString()}/hr
              </div>
            </div>
            <button
              type="button"
              onClick={() => GameController.focusBuilding(thBuilding.id)}
              className="min-h-[44px] px-3 rounded-xl bg-amber-500 text-stone-950 font-bold shrink-0"
            >
              Locate
            </button>
          </div>
        ) : null}

        {/* Top KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
          <div className="p-2 rounded-xl bg-[#081912] border border-emerald-800/55">
            <div className="text-[10px] text-stone-400">Temp Stock</div>
            <div className="font-bold text-stone-100">{formatCompactNumber(totalStoredUnits)}</div>
          </div>
          <div className="p-2 rounded-xl bg-[#081912] border border-cyan-800/55">
            <div className="text-[10px] text-stone-400">Cap / Item</div>
            <div className="font-bold text-cyan-300">{thBuilding ? storageCapText : '—'}</div>
          </div>
          <div className="p-2 rounded-xl bg-[#081912] border border-amber-800/55">
            <div className="text-[10px] text-stone-400">Sell Cap / Hr</div>
            <div className="font-bold text-amber-300">
              {thBuilding ? `${formatCompactNumber(curSpec.hourlySellCapPerItem)}` : '—'}
            </div>
          </div>
          <div className="p-2 rounded-xl bg-[#081912] border border-emerald-800/55">
            <div className="text-[10px] text-stone-400">FX Reserve</div>
            <div className="font-bold text-emerald-300">
              {(state.economy?.fxReserveTargetFx ?? 0) > 0
                ? `${(state.economy?.fxReserveTargetFx ?? 0).toFixed(0)} FX`
                : 'Off (0)'}
            </div>
          </div>
        </div>

        {/* Sub-Tabs */}
        <div className="grid grid-cols-4 gap-1.5 pb-1 border-b border-emerald-900/50">
          {(
            [
              ['trade', 'Trade'],
              ['storage', `Storage (${storedItems.length})`],
              ['retention', 'Retention'],
              ['upgrades', 'Lv & FX'],
            ] as Array<[TradeHouseTab, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`min-h-[44px] px-2 rounded-xl font-bold text-[11px] transition-colors ${
                tab === id
                  ? 'bg-gradient-to-b from-amber-400 to-amber-500 text-stone-950'
                  : 'bg-[#081912] border border-emerald-800/60 text-stone-300'
              }`}
            >
              {label}
            </button>
          ))}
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

        {/* TAB 1: INTERNATIONAL TRADE */}
        {tab === 'trade' && (
          <div className="space-y-2.5">
            {/* Auto-Sell Master Switch */}
            <div className="p-3 rounded-2xl bg-[#081912] border border-emerald-800/60 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="font-bold text-stone-100">Automatic International Exporting</div>
                <div className="text-[11px] text-stone-400">
                  Exports items from Trade House storage using each item&apos;s shared hourly quota.
                </div>
              </div>
              <button
                type="button"
                disabled={!thBuilding}
                onClick={() =>
                  GameController.dispatch({
                    type: 'TRADE_HOUSE_SET_AUTO_SELL',
                    enabled: !thState.autoSellEnabled,
                  })
                }
                className={`min-h-[44px] px-3.5 rounded-xl font-bold text-xs shrink-0 ${
                  thState.autoSellEnabled
                    ? 'bg-emerald-500 text-stone-950'
                    : 'bg-stone-800 border border-stone-600 text-stone-200 disabled:opacity-50'
                }`}
              >
                {thState.autoSellEnabled ? 'Auto-Sell ON' : 'Auto-Sell OFF'}
              </button>
            </div>

            {/* Search & Category Buttons */}
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search international goods..."
              className="w-full min-h-[44px] px-3 rounded-xl bg-[#07150e] border border-emerald-800/60 text-xs text-stone-100 placeholder:text-stone-500 focus:outline-none focus:border-amber-400"
            />
            <div className="grid grid-cols-4 gap-1.5">
              {(
                [
                  ['all', 'All'],
                  ['materials', 'Materials'],
                  ['food', 'Food'],
                  ['goods', 'Goods'],
                ] as Array<[CategoryFilter, string]>
              ).map(([cid, label]) => (
                <button
                  key={cid}
                  type="button"
                  onClick={() => setCatFilter(cid)}
                  className={`min-h-[44px] px-2 rounded-xl font-semibold text-[11px] ${
                    catFilter === cid
                      ? 'bg-emerald-500 text-stone-950 font-bold'
                      : 'bg-[#081912] border border-emerald-800/60 text-stone-300'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Trade Item Rows */}
            <div className="space-y-2">
              {filteredResources.map((r) => {
                const exportFx = TradeHouseSystem.getExportUnitPriceFx(state, r.id);
                const importFx = TradeHouseSystem.getImportUnitPriceFx(state, r.id);
                const thStock = TradeHouseSystem.getStoredAmount(state, r.id);
                const ordStock = Math.floor(state.resources[r.id] ?? 0);
                const ordCap = Math.max(0, Math.floor(state.capacities[r.id] ?? r.baseCap));
                const soldHr = TradeHouseSystem.getHourlySoldForItem(state, r.id);
                const remCap = TradeHouseSystem.getRemainingHourlySellCap(state, r.id);
                const customVal = Math.max(1, Math.floor(Number(customQtyMap[r.id] ?? '50') || 50));

                return (
                  <div
                    key={r.id}
                    className="p-3 rounded-2xl bg-[#081912] border border-emerald-900/60 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-bold text-stone-100 truncate">{r.name}</div>
                        <div className="text-[11px] text-stone-300">
                          Export <strong className="text-emerald-300">{exportFx.toFixed(2)} FX</strong> · Import{' '}
                          <strong className="text-sky-300">{importFx.toFixed(2)} FX</strong>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-[11px] font-bold text-amber-300">
                          TH Yard: {Math.floor(thStock).toLocaleString()}
                        </div>
                        <div className="text-[10px] text-stone-400">
                          City: {ordStock.toLocaleString()} / {ordCap.toLocaleString()}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-[10px] text-stone-400">
                      <span>
                        Hourly Quota Used: <strong className="text-stone-200">{Math.floor(soldHr).toLocaleString()}</strong> /{' '}
                        {curSpec.hourlySellCapPerItem.toLocaleString()}
                      </span>
                      <span>Remaining: {Math.floor(remCap).toLocaleString()}</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={!isActive || thStock < 1 || remCap < 1}
                        onClick={() => handleManualSell(r.id, 10)}
                        className="min-h-[44px] px-2.5 rounded-xl bg-amber-500/90 disabled:bg-stone-800 disabled:text-stone-500 text-stone-950 font-bold text-[11px]"
                      >
                        Sell 10
                      </button>
                      <button
                        type="button"
                        disabled={!isActive || thStock < 1 || remCap < 1}
                        onClick={() => handleManualSell(r.id, 100)}
                        className="min-h-[44px] px-2.5 rounded-xl bg-amber-500/90 disabled:bg-stone-800 disabled:text-stone-500 text-stone-950 font-bold text-[11px]"
                      >
                        Sell 100
                      </button>
                      <button
                        type="button"
                        disabled={!isActive || thStock <= 0 || remCap <= 0}
                        onClick={() => handleManualSell(r.id, Math.min(thStock, remCap))}
                        className="min-h-[44px] px-2.5 rounded-xl bg-emerald-600 disabled:bg-stone-800 disabled:text-stone-500 text-white font-bold text-[11px]"
                      >
                        Sell Max
                      </button>

                      <input
                        type="number"
                        min={1}
                        aria-label={`Custom trade quantity for ${r.name}`}
                        value={customQtyMap[r.id] ?? '50'}
                        onChange={(e) => setCustomQtyMap((prev) => ({ ...prev, [r.id]: e.target.value }))}
                        className="w-16 min-h-[44px] px-2 rounded-xl bg-[#05100b] border border-emerald-800/70 text-center font-bold text-stone-100 text-[11px]"
                      />
                      <button
                        type="button"
                        disabled={!isActive || thStock < 1 || remCap < 1}
                        onClick={() => handleManualSell(r.id, customVal)}
                        className="min-h-[44px] px-2.5 rounded-xl bg-amber-400/20 border border-amber-500/60 disabled:opacity-45 text-amber-200 font-bold text-[11px]"
                      >
                        Sell Qty
                      </button>
                      <button
                        type="button"
                        disabled={!isActive || ordStock >= ordCap}
                        onClick={() => handleManualBuy(r.id, customVal)}
                        className="min-h-[44px] px-2.5 rounded-xl bg-sky-700 hover:bg-sky-600 disabled:bg-stone-800 disabled:text-stone-500 text-white font-bold text-[11px]"
                      >
                        Buy Qty → City
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* TAB 2: TEMPORARY EXPORT STORAGE (STRICTLY ONE-WAY, ZERO RETURN CONTROLS) */}
        {tab === 'storage' && (
          <div className="space-y-2.5">
            <div className="p-3 rounded-2xl bg-[#081912] border border-cyan-800/55 space-y-1">
              <div className="flex items-center justify-between font-bold text-cyan-200">
                <span className="flex items-center gap-1.5">
                  <Package className="w-4 h-4 text-cyan-400" /> Trade House Temporary Export Storage
                </span>
                <span>Value: {totalStoredFxValue.toFixed(2)} FX</span>
              </div>
              <p className="text-[11px] text-stone-300 leading-relaxed">
                Dedicated one-way international export yard ({thBuilding ? `Lv.${level} · Cap ${storageCapText}/item` : 'Not built'}). Goods routed here cannot be returned to city storage or used for domestic construction.
              </p>
            </div>

            {storedItems.length === 0 ? (
              <div className="p-4 rounded-2xl bg-[#081912] border border-emerald-900/50 text-center text-stone-400">
                No goods currently held in Trade House temporary export storage.
              </div>
            ) : (
              <div className="space-y-1.5">
                {storedItems.map(({ def, amount, exportFx }) => {
                  const remCap = TradeHouseSystem.getRemainingHourlySellCap(state, def.id);
                  return (
                    <div
                      key={def.id}
                      className="p-3 rounded-2xl bg-[#081912] border border-emerald-900/55 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-stone-100 truncate">{def.name}</div>
                        <div className="text-[11px] text-stone-400">
                          {Math.floor(amount).toLocaleString()} / {storageCapText} · Est.{' '}
                          <strong className="text-cyan-300">{(amount * exportFx).toFixed(2)} FX</strong>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={!isActive || remCap < 1}
                        onClick={() => handleManualSell(def.id, Math.min(amount, remCap))}
                        className="min-h-[44px] px-3 rounded-xl bg-amber-500 disabled:bg-stone-800 disabled:text-stone-500 text-stone-950 font-bold text-[11px] shrink-0"
                      >
                        Export Now
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB 3: PRODUCTION RETENTION SETTINGS */}
        {tab === 'retention' && (
          <div className="space-y-2.5">
            <div className="p-3 rounded-2xl bg-[#081912] border border-emerald-800/60 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-bold text-stone-100">
                  <SlidersHorizontal className="w-4 h-4 text-emerald-400" /> Global Default Retention
                </span>
                <span className="font-bold text-amber-300">{thState.defaultRetentionPct}%</span>
              </div>
              <p className="text-[11px] text-stone-400 leading-snug">
                Production first fills ordinary city storage up to each item&apos;s retention target, then routes surplus permanently to Trade House storage.
              </p>
              <div className="grid grid-cols-5 gap-1.5">
                {[0, 25, 50, 75, 100].map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => handleApplyDefaultRetention(pct)}
                    className={`min-h-[44px] rounded-xl font-bold text-[11px] ${
                      thState.defaultRetentionPct === pct
                        ? 'bg-emerald-500 text-stone-950'
                        : 'bg-[#05100b] border border-emerald-800/60 text-stone-200'
                    }`}
                  >
                    {pct}%
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={0}
                  max={100}
                  aria-label="Custom default retention percentage"
                  value={defaultRetentionDraft}
                  onChange={(e) => setDefaultRetentionDraft(e.target.value)}
                  className="w-24 min-h-[44px] px-3 rounded-xl bg-[#05100b] border border-emerald-800/70 text-stone-100 font-bold"
                />
                <button
                  type="button"
                  onClick={() => handleApplyDefaultRetention(Number(defaultRetentionDraft) || 0)}
                  className="flex-1 min-h-[44px] px-3 rounded-xl bg-amber-500 text-stone-950 font-bold flex items-center justify-center gap-1"
                >
                  <Check className="w-4 h-4" /> Apply Default %
                </button>
              </div>
            </div>

            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Search all ${RESOURCE_LIST.length} items for retention overrides...`}
              className="w-full min-h-[44px] px-3 rounded-xl bg-[#07150e] border border-emerald-800/60 text-xs text-stone-100 placeholder:text-stone-500 focus:outline-none focus:border-amber-400"
            />

            <div className="space-y-1.5">
              {filteredResources.map((r) => {
                const effPct = TradeHouseSystem.getRetentionPct(state, r.id);
                const hasOverride = TradeHouseSystem.hasRetentionOverride(state, r.id);
                const ordCap = Math.max(0, state.capacities[r.id] ?? r.baseCap);
                const target = TradeHouseSystem.getRetentionTarget(state, r.id);
                const draft = retentionDraftMap[r.id] ?? String(effPct);

                return (
                  <div
                    key={r.id}
                    className="p-2.5 rounded-2xl bg-[#081912] border border-emerald-900/55 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-bold text-stone-100 truncate">
                          {r.name}{' '}
                          <span className={hasOverride ? 'text-amber-300 text-[10px]' : 'text-stone-400 text-[10px]'}>
                            · {hasOverride ? 'Override' : 'Default'} ({effPct}%)
                          </span>
                        </div>
                        <div className="text-[10px] text-stone-400">
                          Retention Target: <strong className="text-emerald-300">{target.toLocaleString()}</strong> /{' '}
                          {ordCap.toLocaleString()} ordinary cap
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min={0}
                        max={100}
                        aria-label={`Retention percentage for ${r.name}`}
                        value={draft}
                        onChange={(e) =>
                          setRetentionDraftMap((prev) => ({ ...prev, [r.id]: e.target.value }))
                        }
                        className="w-20 min-h-[44px] px-2 rounded-xl bg-[#05100b] border border-emerald-800/70 text-center font-bold text-amber-300"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          handleSetItemRetention(
                            r.id,
                            Math.max(0, Math.min(100, Math.round(Number(draft) || 0)))
                          )
                        }
                        className="flex-1 min-h-[44px] px-3 rounded-xl bg-emerald-600 text-white font-bold text-[11px]"
                      >
                        Set Override
                      </button>
                      {hasOverride ? (
                        <button
                          type="button"
                          onClick={() => handleSetItemRetention(r.id, null)}
                          className="min-h-[44px] px-3 rounded-xl bg-[#0b1f16] border border-stone-600 text-stone-200 font-semibold text-[11px] flex items-center gap-1"
                        >
                          <RefreshCw className="w-3.5 h-3.5" /> Reset
                        </button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* TAB 4: 10 UPGRADE LEVELS & FX RESERVE RULE */}
        {tab === 'upgrades' && (
          <div className="space-y-3">
            {/* Building Upgrade Card */}
            {thBuilding ? (
              <div className="p-3 rounded-2xl bg-[#081912] border border-amber-700/55 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-amber-300">
                    Trade House Upgrade · Lv.{level}/10
                  </span>
                  <span className="text-[11px] text-stone-300">3×2 Hall + 3×18 Yard</span>
                </div>

                {level < 10 && upgradePreview?.next ? (
                  <>
                    <div className="text-[11px] text-emerald-300">
                      Next Level (Lv.{level + 1}): Storage Cap{' '}
                      {Number.isFinite(getTradeHouseLevelSpec(level + 1).storageCapPerItem)
                        ? getTradeHouseLevelSpec(level + 1).storageCapPerItem.toLocaleString()
                        : 'Unlimited'}{' '}
                      / item · Sell Cap {getTradeHouseLevelSpec(level + 1).hourlySellCapPerItem.toLocaleString()}/hr
                    </div>
                    <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
                      <span
                        className={
                          state.coins >= upgradePreview.cost.coinCost ? 'text-amber-300 font-bold' : 'text-red-300 font-bold'
                        }
                      >
                        Coins: {Math.floor(state.coins).toLocaleString()} / {upgradePreview.cost.coinCost.toLocaleString()}
                      </span>
                      {upgradePreview.cost.materials.map((m) => (
                        <span key={m.resourceId} className={m.missing > 0 ? 'text-red-300 font-semibold' : 'text-stone-300'}>
                          {m.name}: {m.have}/{m.need}
                        </span>
                      ))}
                    </div>
                    <button
                      type="button"
                      disabled={!upgradePreview.cost.canAfford || thBuilding.status === 'constructing'}
                      onClick={() =>
                        GameController.dispatchResult({ type: 'UPGRADE_BUILDING', buildingId: thBuilding.id })
                      }
                      className="w-full min-h-[44px] px-3 rounded-xl bg-gradient-to-b from-amber-400 to-amber-500 disabled:from-stone-800 disabled:to-stone-800 disabled:text-stone-500 text-stone-950 font-bold flex items-center justify-center gap-1.5"
                    >
                      <ArrowUpCircle className="w-4 h-4" />
                      Upgrade Trade House to Lv.{level + 1} ({upgradePreview.cost.coinCost.toLocaleString()} C)
                    </button>
                  </>
                ) : (
                  <div className="text-[11px] text-emerald-300 font-semibold">
                    Maximum Level 10 reached — dynamic unlimited temporary storage active &amp; 1,000,000/hr export limit per item.
                  </div>
                )}
              </div>
            ) : null}

            {/* Level 1-10 Progression Reference Table */}
            <div className="p-3 rounded-2xl bg-[#081912] border border-emerald-800/55 space-y-2">
              <div className="font-bold text-stone-100">Level 1–10 Trade House Capacities (Per Item)</div>
              <div className="space-y-1">
                {TRADE_HOUSE_LEVEL_SPECS.map((spec) => {
                  const isCurrent = thBuilding && level === spec.level;
                  return (
                    <div
                      key={spec.level}
                      className={`px-2.5 py-2 rounded-xl flex items-center justify-between text-[11px] ${
                        isCurrent
                          ? 'bg-amber-500/20 border border-amber-400/70 text-amber-200 font-bold'
                          : 'bg-[#05100b] border border-emerald-900/45 text-stone-300'
                      }`}
                    >
                      <span>Lv.{spec.level}{isCurrent ? ' (Current)' : ''}</span>
                      <span>
                        Cap:{' '}
                        <strong className="text-cyan-300">
                          {Number.isFinite(spec.storageCapPerItem)
                            ? spec.storageCapPerItem.toLocaleString()
                            : 'Unlimited'}
                        </strong>
                      </span>
                      <span>
                        Sell:{' '}
                        <strong className="text-emerald-300">
                          {spec.hourlySellCapPerItem.toLocaleString()}/hr
                        </strong>
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* FX Reserve Auto-Convert Rule & Central Converter Deep-Link */}
            <div className="p-3 rounded-2xl bg-[#0d2433] border border-cyan-700/60 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-bold text-cyan-200">
                  <ShieldCheck className="w-4 h-4 text-cyan-400" /> Foreign Currency Reserve Target
                </span>
                <span className="font-bold text-cyan-300">
                  {(state.economy?.fxReserveTargetFx ?? 0).toFixed(2)} FX
                </span>
              </div>
              <p className="text-[11px] text-stone-300 leading-snug">
                Any FX earned above this reserve target automatically converts into Local Coins at the central exchange rate.
              </p>
              <div className="grid grid-cols-4 gap-1.5">
                {[0, 100, 500, 1000].map((val) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => handleApplyFxReserve(val)}
                    className={`min-h-[44px] rounded-xl font-bold text-[11px] ${
                      Math.abs((state.economy?.fxReserveTargetFx ?? 0) - val) < 0.01
                        ? 'bg-cyan-400 text-stone-950'
                        : 'bg-[#06121b] border border-cyan-900/60 text-cyan-200'
                    }`}
                  >
                    {val === 0 ? '0 (Auto All)' : `${val} FX`}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={0}
                  step={50}
                  aria-label="Custom FX reserve target"
                  value={fxReserveDraft}
                  onChange={(e) => setFxReserveDraft(e.target.value)}
                  className="w-28 min-h-[44px] px-3 rounded-xl bg-[#06121b] border border-cyan-800/70 text-stone-100 font-bold"
                />
                <button
                  type="button"
                  onClick={() => handleApplyFxReserve(Math.max(0, Number(fxReserveDraft) || 0))}
                  className="flex-1 min-h-[44px] px-3 rounded-xl bg-cyan-500 text-stone-950 font-bold"
                >
                  Save Reserve Target
                </button>
              </div>
              <button
                type="button"
                onClick={() => GameController.openNationalStats('economy')}
                className="w-full min-h-[44px] px-3 rounded-xl bg-[#06121b] border border-cyan-600/60 text-cyan-200 font-bold flex items-center justify-center gap-1.5"
              >
                <ArrowLeftRight className="w-4 h-4" />
                Open Central Bank FX Converter
              </button>
            </div>
          </div>
        )}
      </div>
    </SheetContainer>
  );
};
