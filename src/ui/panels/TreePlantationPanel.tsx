import React, { useState } from 'react';
import {
  ArrowUpCircle,
  Copy,
  Move,
  Pause,
  Play,
  Trash2,
  X,
} from 'lucide-react';
import { formatInGameHourlyRate } from '../../core/Formatters';
import type { BuildingInstance, WorldEngineState } from '../../core/GameState';
import { BUILDINGS, getBuildingFootprint } from '../../data/buildings.data';
import {
  BuildingCostCalculator,
  getEffectiveMaxLevel,
} from '../../systems/BuildingSimulation';
import { BuildingSystem } from '../../systems/BuildingSystem';
import {
  PLANTATION_TOTAL_SLOTS,
  TreePlantationSystem,
} from '../../systems/TreePlantationSystem';
import { GameController } from '../bridge/GameController';

interface TreePlantationPanelProps {
  building: BuildingInstance;
  state: WorldEngineState;
}

const SHORT_DEPT_LABEL: Record<string, string> = {
  nursery: 'Nursery',
  planter: 'Planting',
  waterer: 'Watering',
  operator: 'Machines',
  harvester_assist: 'Harvest',
  log_collector: 'Log Collect',
  transporter: 'Transport',
  supervisor: 'Supervise',
};

export const TreePlantationPanel: React.FC<TreePlantationPanelProps> = ({
  building: b,
  state,
}) => {
  const [confirmDemolish, setConfirmDemolish] = useState(false);

  const def = BUILDINGS[b.defId];
  if (!def) return null;

  const fp = getBuildingFootprint(def, b.rotation ?? 0);
  const geom = TreePlantationSystem.getGeometry(b.rotation === 1 ? 1 : 0);
  const cfg = TreePlantationSystem.getLevelConfig(b.level);
  const maxLevel = getEffectiveMaxLevel(def);
  const canUpgrade = b.status !== 'constructing' && b.level < maxLevel;
  const preview = BuildingSystem.getBuildingUpgradePreview(b, state);
  const copyCost = BuildingCostCalculator.getCopyCost(def, b.level);

  const existingDefCount = state.buildings.filter((item) => item.defId === b.defId).length;
  const atWorldLimit = def.maxPerWorld !== undefined && existingDefCount >= def.maxPerWorld;
  const copyUnlocked =
    !atWorldLimit &&
    state.level >= def.unlockLevel &&
    (!def.requiredTech || state.unlockedTechIds.includes(def.requiredTech));

  const ps = state.treePlantations?.[b.id];
  const requiredWorkers = ps?.requiredWorkers ?? cfg.requiredWorkers;
  const effMax = GameController.engine.workforce.getEffectiveMaxWorkers(b);

  const activeTrees = ps?.activeTrees ?? 0;
  const seedlingCount = ps?.seedlingCount ?? ps?.saplingCount ?? 0;
  const youngCount = ps?.youngCount ?? 0;
  const developingCount = ps?.developingCount ?? 0;
  const matureCount = ps?.matureCount ?? 0;
  const nurserySeedlings = Math.floor(ps?.nurserySeedlings ?? 0);
  const nurseryCapacity = ps?.nurseryCapacity ?? cfg.nurseryCapacity;

  const totalCutters = ps?.harvesters?.length ?? cfg.harvesterCount;
  const activeCutters = ps?.harvesters?.filter((h) => h.state !== 'idle').length ?? 0;
  const totalExcavators = ps?.excavators?.length ?? cfg.excavatorCount;
  const activeExcavators = ps?.excavators?.filter((e) => e.state !== 'idle').length ?? 0;
  const totalTrucks = ps?.transportTrucks?.length ?? cfg.truckCount;
  const activeTrucks =
    ps?.transportTrucks?.filter((t) => t.state !== 'waiting_for_load').length ?? 0;

  const yardStored = Math.round(ps?.timberYardStored ?? 0);
  const yardCapacity = ps?.timberYardCapacity ?? cfg.timberYardCapacity;
  const reserveTarget = Math.max(
    0,
    Math.min(yardCapacity, Math.round(ps?.reservedWoodTarget ?? cfg.defaultReserveWood))
  );
  const protectedReserve = ps ? Math.round(TreePlantationSystem.getProtectedReserve(ps)) : 0;
  const surplusWood = ps ? Math.round(TreePlantationSystem.getAvailableSurplus(ps)) : 0;
  const woodHarvestedTotal = Math.round(ps?.woodHarvestedTotal ?? 0);
  const woodInTransit = Math.round(ps?.woodInTransit ?? 0);
  const woodSuppliedTotal = Math.round(ps?.woodSuppliedTotal ?? b.realizedOutputTotal ?? 0);

  const yardPct = Math.min(100, Math.round((yardStored / Math.max(1, yardCapacity)) * 100));
  const reserveLinePct = Math.min(100, Math.round((reserveTarget / Math.max(1, yardCapacity)) * 100));

  const theoreticalRate = b.theoreticalHourlyRate ?? TreePlantationSystem.getTheoreticalHourlyWood(b.level);
  const actualRate = b.status === 'active' ? (b.actualHourlyRate ?? 0) : 0;
  const efficiencyPct =
    b.status === 'active' && theoreticalRate > 0
      ? Math.min(150, Math.round((actualRate / theoreticalRate) * 100))
      : 0;

  const waterSatPct = b.waterConnected ? Math.round((b.waterSatisfaction ?? 0) * 100) : 0;
  const powerSatPct = b.powerConnected ? Math.round((b.powerSatisfaction ?? 0) * 100) : 0;
  const waterLevelPct = Math.round(ps?.waterLevel ?? 0);
  const maintLevelPct = Math.round(ps?.maintenanceLevel ?? 0);
  const roadConnected =
    GameController.engine.roadNet.getCachedRoadAccess(b, GameController.engine.chunks)
      .connectedCluster > 0;

  const statusText =
    b.status === 'constructing'
      ? `Building (${Math.round(b.buildProgress * 100)}%)`
      : b.status.replace(/_/g, ' ');

  const departments =
    ps?.departments ?? TreePlantationSystem.computeDepartmentAllocation(b.assignedWorkers, requiredWorkers);

  const missingItems = ps?.missingItems ?? [];

  return (
    <div className="pointer-events-auto fixed bottom-24 inset-x-0 z-30 flex justify-center px-3">
      <div className="w-full max-w-md min-w-0 max-h-[68vh] overflow-y-auto bg-[#0c1d15]/96 backdrop-blur-md border border-emerald-700/60 rounded-2xl p-3.5 shadow-[0_16px_40px_rgba(0,0,0,0.6)] space-y-3 text-xs tabular-nums">
        {/* 1. Factory Overview */}
        <section className="space-y-1.5">
          <div className="flex items-start justify-between gap-2 min-w-0">
            <div className="min-w-0">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
                Factory Overview
              </div>
              <div className="text-sm font-bold text-stone-100 truncate">
                {def.name} · Lv.{b.level}/{maxLevel}
              </div>
              <div className="text-[11px] text-stone-300 mt-0.5">
                Status:{' '}
                <span className={b.status === 'active' ? 'text-emerald-300 font-semibold capitalize' : 'text-amber-300 font-semibold capitalize'}>
                  {statusText}
                </span>
                {' · '}
                {fp.width}×{fp.height} Yard ({geom.mainWidth}×{geom.mainHeight} Office)
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setConfirmDemolish(false);
                GameController.clearSelection();
              }}
              className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl bg-[#07130d] border border-emerald-800/60 text-stone-300 hover:text-white shrink-0"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-3 gap-1.5 text-[11px] bg-[#07130d] border border-emerald-900/60 rounded-xl p-2">
            <div>
              <div className="text-[10px] text-stone-400">Efficiency</div>
              <div className={`font-bold ${efficiencyPct >= 75 ? 'text-emerald-300' : efficiencyPct > 0 ? 'text-amber-300' : 'text-rose-300'}`}>
                {efficiencyPct}%
              </div>
            </div>
            <div>
              <div className="text-[10px] text-stone-400">Plots</div>
              <div className="font-bold text-stone-100">
                {cfg.maxTrees} / {PLANTATION_TOTAL_SLOTS}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-stone-400">Location</div>
              <div className="font-bold text-stone-200">
                ({b.gx}, {b.gy})
              </div>
            </div>
          </div>
        </section>

        {/* 2. Workers and Machinery */}
        <section className="bg-[#08150f] border border-emerald-800/55 rounded-xl p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
              Workers and Machinery
            </span>
            <span className={`text-[11px] font-bold ${b.assignedWorkers >= requiredWorkers ? 'text-emerald-300' : 'text-amber-300'}`}>
              {b.assignedWorkers}/{effMax} Staff {b.lockedWorkers !== null ? '(Pinned)' : '(Auto)'}
            </span>
          </div>

          <div className="flex items-center justify-between gap-2 text-[11px]">
            <div className="text-stone-300 leading-snug">
              <div>
                Cutters: <strong className="text-amber-300">{activeCutters}/{totalCutters}</strong>
                {' · '}
                Excavators: <strong className="text-orange-300">{activeExcavators}/{totalExcavators}</strong>
              </div>
              <div>
                Transport Trucks: <strong className="text-emerald-300">{activeTrucks}/{totalTrucks}</strong>
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() =>
                  GameController.dispatch({
                    type: 'SET_BUILDING_WORKERS',
                    buildingId: b.id,
                    lockedWorkers: Math.max(0, (b.lockedWorkers ?? b.assignedWorkers) - 2),
                  })
                }
                className="min-w-[44px] min-h-[44px] rounded-lg bg-[#12291d] border border-emerald-800/60 text-stone-100 font-bold"
              >
                -
              </button>
              <button
                type="button"
                onClick={() =>
                  GameController.dispatch({
                    type: 'SET_BUILDING_WORKERS',
                    buildingId: b.id,
                    lockedWorkers: Math.min(effMax, (b.lockedWorkers ?? b.assignedWorkers) + 2),
                  })
                }
                className="min-w-[44px] min-h-[44px] rounded-lg bg-[#12291d] border border-emerald-800/60 text-stone-100 font-bold"
              >
                +
              </button>
              {b.lockedWorkers !== null ? (
                <button
                  type="button"
                  onClick={() =>
                    GameController.dispatch({
                      type: 'SET_BUILDING_WORKERS',
                      buildingId: b.id,
                      lockedWorkers: null,
                    })
                  }
                  className="min-h-[44px] px-2.5 rounded-lg bg-emerald-700 text-white text-[11px] font-semibold"
                >
                  Auto
                </button>
              ) : null}
            </div>
          </div>

          <div className="text-[11px] text-amber-200 truncate">
            Activity: {ps?.currentCuttingActivity ?? 'Waiting for trees'}
          </div>

          <div className="grid grid-cols-4 gap-1 text-[10px] pt-0.5">
            {departments.map((d) => {
              const full = d.assigned >= d.required;
              return (
                <div
                  key={d.role}
                  className="bg-[#05100b] border border-emerald-900/50 rounded-lg px-1.5 py-1"
                >
                  <div className="text-stone-400 truncate">{SHORT_DEPT_LABEL[d.role] ?? d.label}</div>
                  <div className={`font-bold ${full ? 'text-emerald-300' : d.assigned > 0 ? 'text-amber-300' : 'text-rose-300'}`}>
                    {d.assigned}/{d.required}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* 3. Plantation */}
        <section className="bg-[#08150f] border border-emerald-800/55 rounded-xl p-2.5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
              Plantation
            </span>
            <span className="text-[11px] font-bold text-stone-100">
              {activeTrees} / {cfg.maxTrees} Trees · Nursery {nurserySeedlings}/{nurseryCapacity}
            </span>
          </div>

          <div className="grid grid-cols-4 gap-1.5 text-[11px]">
            <div className="bg-[#05100b] border border-emerald-900/50 rounded-lg p-1.5">
              <div className="text-[10px] text-stone-400">Seedlings</div>
              <div className="font-bold text-lime-200">{seedlingCount}</div>
            </div>
            <div className="bg-[#05100b] border border-emerald-900/50 rounded-lg p-1.5">
              <div className="text-[10px] text-stone-400">Young</div>
              <div className="font-bold text-emerald-300">{youngCount}</div>
            </div>
            <div className="bg-[#05100b] border border-emerald-900/50 rounded-lg p-1.5">
              <div className="text-[10px] text-stone-400">Developing</div>
              <div className="font-bold text-teal-300">{developingCount}</div>
            </div>
            <div className="bg-[#05100b] border border-emerald-900/50 rounded-lg p-1.5">
              <div className="text-[10px] text-stone-400">Mature</div>
              <div className="font-bold text-amber-300">{matureCount}</div>
            </div>
          </div>
        </section>

        {/* 4. Production */}
        <section className="bg-[#08150f] border border-emerald-800/55 rounded-xl p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
              Production &amp; Storage
            </span>
            <span className="text-[11px] font-bold text-amber-300">
              {woodHarvestedTotal.toLocaleString()} Harvested
            </span>
          </div>

          <div className="grid grid-cols-3 gap-1.5 text-[11px]">
            <div className="bg-[#05100b] border border-emerald-900/50 rounded-lg p-1.5">
              <div className="text-[10px] text-stone-400">Output/hr</div>
              <div className={`font-bold ${actualRate > 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                {formatInGameHourlyRate(actualRate)}
              </div>
            </div>
            <div className="bg-[#05100b] border border-emerald-900/50 rounded-lg p-1.5">
              <div className="text-[10px] text-stone-400">Capacity/hr</div>
              <div className="font-bold text-stone-100">{formatInGameHourlyRate(theoreticalRate)}</div>
            </div>
            <div className="bg-[#05100b] border border-emerald-900/50 rounded-lg p-1.5">
              <div className="text-[10px] text-stone-400">Cut Speed</div>
              <div className="font-bold text-sky-300">{cfg.cutSeconds.toFixed(1)}s/tree</div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5 text-[11px]">
            <div className="bg-[#05100b] border border-emerald-900/50 rounded-lg p-1.5">
              <div className="text-[10px] text-stone-400">Total Harvested Wood</div>
              <div className="font-bold text-stone-100">{woodHarvestedTotal.toLocaleString()}</div>
            </div>
            <div className="bg-[#05100b] border border-emerald-900/50 rounded-lg p-1.5">
              <div className="text-[10px] text-stone-400">Internal Wood Inventory</div>
              <div className="font-bold text-amber-300">{yardStored.toLocaleString()}</div>
            </div>
            <div className="bg-[#05100b] border border-emerald-900/50 rounded-lg p-1.5">
              <div className="text-[10px] text-stone-400">Reserved Wood</div>
              <div className="font-bold text-sky-300">
                {protectedReserve.toLocaleString()} / {reserveTarget.toLocaleString()}
              </div>
            </div>
            <div className="bg-[#05100b] border border-emerald-900/50 rounded-lg p-1.5">
              <div className="text-[10px] text-stone-400">Available Surplus Wood</div>
              <div className={`font-bold ${surplusWood > 0 ? 'text-emerald-300' : 'text-stone-300'}`}>
                {surplusWood.toLocaleString()}
              </div>
            </div>
            <div className="bg-[#05100b] border border-emerald-900/50 rounded-lg p-1.5">
              <div className="text-[10px] text-stone-400">Being Transported</div>
              <div className="font-bold text-orange-300">{woodInTransit.toLocaleString()}</div>
            </div>
            <div className="bg-[#05100b] border border-emerald-900/50 rounded-lg p-1.5">
              <div className="text-[10px] text-stone-400">Supplied Elsewhere</div>
              <div className="font-bold text-emerald-300">{woodSuppliedTotal.toLocaleString()}</div>
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-stone-300">Storage Capacity</span>
              <span className={`font-bold ${yardPct >= 95 ? 'text-rose-300' : 'text-amber-300'}`}>
                {yardStored.toLocaleString()} / {yardCapacity.toLocaleString()} ({yardPct}%)
              </span>
            </div>
            <div className="relative w-full h-2.5 rounded-full bg-[#040c08] overflow-hidden border border-emerald-900/60">
              <div
                className={`h-full transition-all ${yardPct >= 95 ? 'bg-rose-500' : 'bg-amber-400'}`}
                style={{ width: `${yardPct}%` }}
              />
              {reserveLinePct > 0 && reserveLinePct < 100 ? (
                <div
                  className="absolute inset-y-0 w-0.5 bg-sky-300"
                  style={{ left: `${reserveLinePct}%` }}
                  title={`Protected Reserve Target: ${reserveTarget.toLocaleString()}`}
                />
              ) : null}
            </div>
            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-[10px] text-stone-400">
                Reserve Target: {reserveTarget.toLocaleString()} Wood
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() =>
                    GameController.dispatch({
                      type: 'SET_PLANTATION_RESERVE',
                      buildingId: b.id,
                      reservedWoodTarget: Math.max(0, reserveTarget - 5000),
                    })
                  }
                  className="min-w-[44px] min-h-[44px] px-2 rounded-lg bg-[#12291d] border border-emerald-800/60 text-stone-100 text-[11px] font-bold"
                >
                  -5k
                </button>
                <button
                  type="button"
                  onClick={() =>
                    GameController.dispatch({
                      type: 'SET_PLANTATION_RESERVE',
                      buildingId: b.id,
                      reservedWoodTarget: Math.min(yardCapacity, reserveTarget + 5000),
                    })
                  }
                  className="min-w-[44px] min-h-[44px] px-2 rounded-lg bg-[#12291d] border border-emerald-800/60 text-stone-100 text-[11px] font-bold"
                >
                  +5k
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* 5. Resources */}
        <section className="bg-[#08150f] border border-emerald-800/55 rounded-xl p-2.5 space-y-1.5">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
            Resources
          </div>

          <div className="grid grid-cols-2 gap-1.5 text-[11px]">
            <div className="flex items-center justify-between bg-[#05100b] border border-emerald-900/50 rounded-lg px-2 py-1.5">
              <span className="text-stone-400">Irrigation</span>
              <span className={`font-bold ${waterLevelPct >= 50 ? 'text-sky-300' : 'text-amber-300'}`}>
                {waterLevelPct}% ({waterSatPct}% pipe)
              </span>
            </div>
            <div className="flex items-center justify-between bg-[#05100b] border border-emerald-900/50 rounded-lg px-2 py-1.5">
              <span className="text-stone-400">Maintenance</span>
              <span className={`font-bold ${maintLevelPct >= 60 ? 'text-emerald-300' : 'text-amber-300'}`}>
                {maintLevelPct}%
              </span>
            </div>
            <div className="flex items-center justify-between bg-[#05100b] border border-emerald-900/50 rounded-lg px-2 py-1.5">
              <span className="text-stone-400">Power</span>
              <span className={`font-bold ${powerSatPct > 0 ? 'text-amber-200' : 'text-rose-300'}`}>
                {b.powerConnected ? `${powerSatPct}%` : 'Off-Grid'}
              </span>
            </div>
            <div className="flex items-center justify-between bg-[#05100b] border border-emerald-900/50 rounded-lg px-2 py-1.5">
              <span className="text-stone-400">Gate Road</span>
              <span className={`font-bold ${roadConnected ? 'text-emerald-300' : 'text-rose-300'}`}>
                {roadConnected ? 'Connected' : 'Missing'}
              </span>
            </div>
          </div>

          {missingItems.length > 0 ? (
            <div className="text-[10px] text-amber-300 leading-snug pt-0.5">
              Attention: {missingItems.slice(0, 3).join(' · ')}
            </div>
          ) : null}
        </section>

        {/* Upgrade Preview */}
        {canUpgrade && preview ? (
          <div className="p-2.5 rounded-xl bg-[#0c2117] border border-amber-600/45 text-[11px] space-y-1">
            <div className="flex items-center justify-between font-bold text-amber-300">
              <span>Upgrade to Lv.{b.level + 1}</span>
              <span>{preview.cost.coinCost}C</span>
            </div>
            {(() => {
              const nextCfg = TreePlantationSystem.getLevelConfig(b.level + 1);
              return (
                <div className="text-emerald-300 font-medium">
                  Plots: {cfg.maxTrees} → {nextCfg.maxTrees} · Harvesters: {cfg.harvesterCount} →{' '}
                  {nextCfg.harvesterCount} · Yard: {cfg.timberYardCapacity} → {nextCfg.timberYardCapacity}
                </div>
              );
            })()}
          </div>
        ) : null}

        {/* Building Actions */}
        <div className="space-y-2 pt-0.5">
          <div className="flex items-center gap-2">
            {canUpgrade && preview ? (
              <button
                type="button"
                disabled={!preview.cost.canAfford}
                onClick={() => GameController.dispatch({ type: 'UPGRADE_BUILDING', buildingId: b.id })}
                className="flex-1 min-h-[44px] px-3 rounded-xl bg-gradient-to-b from-amber-400 to-amber-500 disabled:from-stone-700 disabled:to-stone-800 disabled:text-stone-400 text-stone-950 font-bold text-xs flex items-center justify-center gap-1.5"
              >
                <ArrowUpCircle className="w-4 h-4 shrink-0" />
                {preview.cost.canAfford
                  ? `Upgrade (${preview.cost.coinCost}C)`
                  : `Need Resources (${preview.cost.coinCost}C)`}
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => GameController.dispatch({ type: 'TOGGLE_BUILDING', buildingId: b.id })}
              className="flex-1 min-h-[44px] px-3.5 rounded-xl bg-[#142c20] border border-emerald-700/60 text-stone-100 text-xs font-semibold flex items-center justify-center gap-1.5"
            >
              {b.enabled ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              {b.enabled ? 'Pause' : 'Resume'}
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setConfirmDemolish(false);
                GameController.startMoveBuilding(b.id);
              }}
              className="flex-1 min-h-[44px] px-3 rounded-xl bg-[#0d2433] border border-sky-700/60 text-sky-200 hover:text-white text-xs font-semibold flex items-center justify-center gap-1.5"
            >
              <Move className="w-4 h-4" />
              Move
            </button>
            {copyUnlocked ? (
              <button
                type="button"
                onClick={() => {
                  setConfirmDemolish(false);
                  GameController.setTool({
                    mode: 'build',
                    defId: b.defId,
                    rotation: b.rotation ?? 0,
                    targetLevel: b.level,
                    copiedFromBuildingId: b.id,
                  });
                }}
                className="flex-1 min-h-[44px] px-2.5 rounded-xl bg-[#10261b] border border-emerald-700/60 text-emerald-200 hover:text-white text-xs font-semibold flex items-center justify-center gap-1"
              >
                <Copy className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">
                  Copy Lv.{b.level} ({copyCost.coinCost}C)
                </span>
              </button>
            ) : null}
            {!confirmDemolish ? (
              <button
                type="button"
                onClick={() => setConfirmDemolish(true)}
                className="min-h-[44px] min-w-[44px] px-3 rounded-xl bg-red-950/80 text-red-200 border border-red-800/60 flex items-center justify-center gap-1 text-xs font-semibold"
                aria-label="Demolish"
              >
                <Trash2 className="w-4 h-4" />
                Remove
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  GameController.dispatch({ type: 'DEMOLISH_BUILDING', buildingId: b.id });
                  setConfirmDemolish(false);
                  GameController.clearSelection();
                }}
                className="min-h-[44px] px-3.5 rounded-xl bg-red-600 text-white text-xs font-bold"
              >
                Confirm
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
