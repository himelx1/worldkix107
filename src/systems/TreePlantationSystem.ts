import { BUILDINGS, getBuildingFootprint } from '../data/buildings.data';
import type { ChunkManager } from '../core/ChunkManager';
import {
  BuildingInstance,
  PlantationDepartmentStatus,
  PlantationExcavatorAgent,
  PlantationFelledLog,
  PlantationHarvesterAgent,
  PlantationTruckAgent,
  PlantationWorkerAgent,
  PlantationWorkerRole,
  TileFlag,
  TreePlantationState,
  WorldEngineState,
} from '../core/GameState';
import { localTileIndex } from '../core/IsoMath';
import {
  getPlantationLevelSpec,
  getPlantationTheoreticalHourlyWood,
  PLANTATION_DEFAULT_RESERVE_WOOD,
  PLANTATION_LEVEL_SPECS,
  PLANTATION_TOTAL_SLOTS,
  type PlantationLevelSpec,
} from './BuildingSimulation';
import { DistrictServiceSystem } from './DistrictServiceSystem';
import type { ClimateModifiers } from './EnvironmentSystem';
import { ProductionSystem } from './ProductionSystem';
import { ResourceSystem } from './ResourceSystem';
import type { RoadNetworkSystem } from './RoadNetworkSystem';
import type { TechModifiers } from './TechSystem';
import type { WorkforceSystem } from './WorkforceSystem';

export type PlantationLevelConfig = PlantationLevelSpec;
export { PLANTATION_TOTAL_SLOTS, PLANTATION_DEFAULT_RESERVE_WOOD };
export const PLANTATION_LEVELS: ReadonlyArray<PlantationLevelConfig> = PLANTATION_LEVEL_SPECS;

export interface PlantationGeometry {
  totalWidth: number;
  totalHeight: number;
  mainWidth: number;
  mainHeight: number;
  rotation: 0 | 1;
}

export interface PlantationRectUV {
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
}

/**
 * Canonical 20×50 interior layout (u ∈ [0..19], v ∈ [0..49]; swapped when rotation === 1):
 * - Main Office & Operations Hall (10×20): u ∈ [0..9], v ∈ [0..19]
 * - Main Entrance & Vehicle Gate: north wall u ∈ [11..14], v = 0
 * - Single Temporary Timber Storage Yard: u ∈ [12..18], v ∈ [2..10]
 * - Nursery Prep & Harvester/Loader Staging Depot: u ∈ [12..18], v ∈ [12..17]
 * - Central North-South Haul Avenue: u = 9.8, v ∈ [1..48]
 * - 18 Organised Plantation Rows (9 double-row beds × 2 column wings) = 288 plots
 */
export const PLANTATION_COLS: ReadonlyArray<number> = [
  1, 2, 3, 4, 5, 6, 7, 8, 11, 12, 13, 14, 15, 16, 17, 18,
];

export const PLANTATION_ROWS: ReadonlyArray<number> = [
  21, 22, 24, 25, 27, 28, 30, 31, 34, 35, 37, 38, 40, 41, 43, 44, 46, 47,
];

export const PLANTATION_AISLE_ROWS: ReadonlyArray<number> = [
  20, 23, 26, 29, 32, 33, 36, 39, 42, 45, 48,
];

export const PLANTATION_ROW_BLOCK_COUNT = 9;
export const PLANTATION_WING_COL_COUNT = 2;
export const PLANTATION_SECTOR_COUNT = PLANTATION_ROW_BLOCK_COUNT * PLANTATION_WING_COL_COUNT; // 18

export const PLANTATION_ZONES = {
  mainOffice: { uMin: 0, uMax: 9, vMin: 0, vMax: 19 } satisfies PlantationRectUV,
  gate: { uMin: 11, uMax: 14, vMin: 0, vMax: 0 } satisfies PlantationRectUV,
  timberYard: { uMin: 12, uMax: 18, vMin: 2, vMax: 10 } satisfies PlantationRectUV,
  timberYardDockUV: { ux: 11.35, vy: 6.0 },
  nurseryArea: { uMin: 12, uMax: 18, vMin: 12, vMax: 14 } satisfies PlantationRectUV,
  harvesterStaging: { uMin: 12, uMax: 18, vMin: 15, vMax: 17 } satisfies PlantationRectUV,
  collectionPadUV: { ux: 12.6, vy: 16.4 },
  excavatorPadUV: { ux: 11.6, vy: 16.0 },
  loadingBayBaseUV: { ux: 10.6, vy: 15.1 },
  plantationArea: { uMin: 1, uMax: 18, vMin: 20, vMax: 48 } satisfies PlantationRectUV,
  avenueU: 9.8,
} as const;

interface DepartmentWeightSpec {
  role: PlantationWorkerRole;
  label: string;
  weight: number;
}

export const PLANTATION_DEPARTMENT_SPECS: ReadonlyArray<DepartmentWeightSpec> = [
  { role: 'nursery', label: 'Nursery & Seedlings', weight: 4 },
  { role: 'planter', label: 'Tree Planting', weight: 5 },
  { role: 'waterer', label: 'Watering & Care', weight: 5 },
  { role: 'operator', label: 'Machinery Ops', weight: 5 },
  { role: 'harvester_assist', label: 'Harvest Assist', weight: 4 },
  { role: 'log_collector', label: 'Log Collection', weight: 4 },
  { role: 'transporter', label: 'Timber Transport', weight: 3 },
  { role: 'supervisor', label: 'Supervision', weight: 2 },
];

const TOTAL_DEPT_WEIGHT = PLANTATION_DEPARTMENT_SPECS.reduce((s, d) => s + d.weight, 0); // 32
const MAX_VISIBLE_INTERNAL_WORKERS = 22;

export class TreePlantationSystem {
  public static getLevelConfig(level: number): PlantationLevelConfig {
    return getPlantationLevelSpec(level);
  }

  public static getTheoreticalHourlyWood(level: number): number {
    return getPlantationTheoreticalHourlyWood(level);
  }

  public static getGeometry(rotation: 0 | 1 = 0): PlantationGeometry {
    const rot: 0 | 1 = rotation === 1 ? 1 : 0;
    return rot === 0
      ? { totalWidth: 20, totalHeight: 50, mainWidth: 10, mainHeight: 20, rotation: 0 }
      : { totalWidth: 50, totalHeight: 20, mainWidth: 20, mainHeight: 10, rotation: 1 };
  }

  public static uvToDxDy(u: number, v: number, rotation: 0 | 1 = 0): { dx: number; dy: number } {
    return rotation === 1 ? { dx: v, dy: u } : { dx: u, dy: v };
  }

  public static uvToGrid(
    b: Pick<BuildingInstance, 'gx' | 'gy' | 'rotation'>,
    ux: number,
    vy: number
  ): { gx: number; gy: number } {
    const rot: 0 | 1 = b.rotation === 1 ? 1 : 0;
    const { dx, dy } = this.uvToDxDy(ux, vy, rot);
    return { gx: b.gx + dx, gy: b.gy + dy };
  }

  private static readonly slotUVs: ReadonlyArray<{
    u: number;
    v: number;
    aisleV: number;
    rowIdx: number;
    colIdx: number;
    rowBlock: number;
    wingCol: 0 | 1;
    sectorId: number;
  }> = (() => {
    const list: Array<{
      u: number;
      v: number;
      aisleV: number;
      rowIdx: number;
      colIdx: number;
      rowBlock: number;
      wingCol: 0 | 1;
      sectorId: number;
    }> = [];
    for (let r = 0; r < PLANTATION_ROWS.length; r++) {
      const v = PLANTATION_ROWS[r];
      const aisleV = r % 2 === 0 ? v - 1 : v + 1;
      const rowBlock = Math.floor(r / 2);
      for (let c = 0; c < PLANTATION_COLS.length; c++) {
        const wingCol: 0 | 1 = c < 8 ? 0 : 1;
        const sectorId = rowBlock * 2 + wingCol;
        list.push({
          u: PLANTATION_COLS[c],
          v,
          aisleV,
          rowIdx: r,
          colIdx: c,
          rowBlock,
          wingCol,
          sectorId,
        });
      }
    }
    return list;
  })();

  private static readonly slotOffsetsRot0: ReadonlyArray<{ dx: number; dy: number }> =
    TreePlantationSystem.slotUVs.map((s) => ({ dx: s.u, dy: s.v }));

  private static readonly slotOffsetsRot1: ReadonlyArray<{ dx: number; dy: number }> =
    TreePlantationSystem.slotUVs.map((s) => ({ dx: s.v, dy: s.u }));

  public static getSlotOffsets(rotation: 0 | 1 = 0): ReadonlyArray<{ dx: number; dy: number }> {
    return rotation === 1 ? this.slotOffsetsRot1 : this.slotOffsetsRot0;
  }

  public static getSlotUV(slotIndex: number) {
    return this.slotUVs[slotIndex] ?? this.slotUVs[0];
  }

  public static getSlotAisleAccessUV(slotIndex: number): { ux: number; vy: number } {
    const s = this.getSlotUV(slotIndex);
    return { ux: s.u + 0.5, vy: s.aisleV + 0.5 };
  }

  public static getSlotCoords(
    b: Pick<BuildingInstance, 'gx' | 'gy' | 'rotation'>,
    slotIndex: number
  ): { gx: number; gy: number; dx: number; dy: number } {
    const rot: 0 | 1 = b.rotation === 1 ? 1 : 0;
    const offsets = this.getSlotOffsets(rot);
    const off = offsets[slotIndex];
    if (!off) return { gx: b.gx, gy: b.gy, dx: 0, dy: 0 };
    return { gx: b.gx + off.dx, gy: b.gy + off.dy, dx: off.dx, dy: off.dy };
  }

  public static isMainBuildingTile(dx: number, dy: number, rotation: 0 | 1 = 0): boolean {
    const geom = this.getGeometry(rotation);
    return dx >= 0 && dx < geom.mainWidth && dy >= 0 && dy < geom.mainHeight;
  }

  public static getTruckBayUV(truckId: number): { ux: number; vy: number } {
    const base = PLANTATION_ZONES.loadingBayBaseUV;
    return { ux: base.ux, vy: base.vy + (truckId % 4) * 1.15 };
  }

  public static getTruckDockUV(truckId: number): { ux: number; vy: number } {
    return {
      ux: 11.4 + (truckId % 2) * 1.25,
      vy: 4.2 + Math.floor(truckId / 2) * 2.2,
    };
  }

  public static computeWoodInTransit(ps: TreePlantationState): number {
    let total = ps.collectedLogsBuffer ?? 0;
    for (const fl of ps.felledLogs ?? []) total += fl.woodAmount;
    for (const ex of ps.excavators ?? []) total += ex.carryingWood;
    for (const tr of ps.transportTrucks ?? []) total += tr.carryingWood;
    for (const h of ps.harvesters ?? []) total += h.carryingWood ?? 0;
    for (const w of ps.workers ?? []) total += w.carryingWood ?? 0;
    return Number(total.toFixed(2));
  }

  public static getProtectedReserve(ps: TreePlantationState): number {
    const target = Math.max(0, Math.min(ps.timberYardCapacity, ps.reservedWoodTarget ?? PLANTATION_DEFAULT_RESERVE_WOOD));
    return Number(Math.min(ps.timberYardStored ?? 0, target).toFixed(2));
  }

  public static getAvailableSurplus(ps: TreePlantationState): number {
    const target = Math.max(0, Math.min(ps.timberYardCapacity, ps.reservedWoodTarget ?? PLANTATION_DEFAULT_RESERVE_WOOD));
    return Number(Math.max(0, (ps.timberYardStored ?? 0) - target).toFixed(2));
  }

  public static computeDepartmentAllocation(
    assignedWorkers: number,
    requiredWorkers: number
  ): PlantationDepartmentStatus[] {
    const assignedTotal = Math.max(0, Math.floor(assignedWorkers));
    const reqList = PLANTATION_DEPARTMENT_SPECS.map((spec) => ({
      role: spec.role,
      label: spec.label,
      required: Math.max(1, Math.round((requiredWorkers * spec.weight) / TOTAL_DEPT_WEIGHT)),
      assigned: 0,
    }));

    let reqSum = reqList.reduce((s, d) => s + d.required, 0);
    while (reqSum !== requiredWorkers) {
      if (reqSum < requiredWorkers) {
        reqList[1].required += 1;
        reqSum++;
      } else {
        const idx = reqList.findIndex((d) => d.required > 1);
        if (idx >= 0) {
          reqList[idx].required -= 1;
          reqSum--;
        } else {
          break;
        }
      }
    }

    let remaining = Math.min(assignedTotal, reqSum);
    const fillRatio = reqSum > 0 ? remaining / reqSum : 0;
    for (const d of reqList) {
      const target = Math.min(d.required, Math.floor(d.required * fillRatio));
      d.assigned = target;
      remaining -= target;
    }
    let guard = 0;
    while (remaining > 0 && guard < 128) {
      let progressed = false;
      for (const d of reqList) {
        if (remaining <= 0) break;
        if (d.assigned < d.required) {
          d.assigned += 1;
          remaining -= 1;
          progressed = true;
        }
      }
      if (!progressed) break;
      guard++;
    }

    return reqList;
  }

  private static createHarvester(id: number, cfg: PlantationLevelConfig): PlantationHarvesterAgent {
    const col = id % 3;
    const row = Math.floor(id / 3);
    const ux = 13.8 + col * 1.6;
    const vy = 15.3 + row * 0.9;
    return {
      id,
      ux,
      vy,
      targetUx: ux,
      targetVy: vy,
      facing: 1,
      state: 'idle',
      targetSlot: null,
      cutElapsed: 0,
      cutDuration: cfg.cutSeconds,
      collectTimer: 0,
      carryingWood: 0,
      stridePhase: (id * 0.7) % (Math.PI * 2),
      assignedRowBlock: id % PLANTATION_ROW_BLOCK_COUNT,
      lastWingCol: (id % 2) as 0 | 1,
    };
  }

  private static createExcavator(id: number, cfg: PlantationLevelConfig): PlantationExcavatorAgent {
    const ux = PLANTATION_ZONES.excavatorPadUV.ux + id * 1.1;
    const vy = PLANTATION_ZONES.excavatorPadUV.vy + id * 0.5;
    return {
      id,
      ux,
      vy,
      targetUx: ux,
      targetVy: vy,
      facing: 1,
      state: 'idle',
      targetTruckId: null,
      cycleElapsed: 0,
      cycleDuration: 1.2,
      carryingWood: 0,
      capacity: cfg.excavatorCapacity,
      stridePhase: (id * 1.1) % (Math.PI * 2),
    };
  }

  private static createTruck(id: number, cfg: PlantationLevelConfig): PlantationTruckAgent {
    const bay = this.getTruckBayUV(id);
    return {
      id,
      ux: bay.ux,
      vy: bay.vy,
      targetUx: bay.ux,
      targetVy: bay.vy,
      facing: 1,
      state: 'waiting_for_load',
      carryingWood: 0,
      capacity: cfg.truckCapacity,
      unloadElapsed: 0,
      idleWaitAfterPartial: 0,
      stridePhase: (id * 0.8) % (Math.PI * 2),
    };
  }

  private static getWorkerHomeAndTarget(
    id: number,
    role: PlantationWorkerRole,
    ps: TreePlantationState
  ): { ux: number; vy: number } {
    switch (role) {
      case 'nursery':
        return {
          ux: 12.5 + ((id * 1.37) % 5.2),
          vy: 12.4 + ((id * 0.89) % 2.1),
        };
      case 'planter': {
        const aisle = PLANTATION_AISLE_ROWS[(id * 3) % PLANTATION_AISLE_ROWS.length];
        return {
          ux: 2.0 + ((id * 3.7) % 15.5),
          vy: aisle + 0.5,
        };
      }
      case 'waterer': {
        const aisle = PLANTATION_AISLE_ROWS[(id * 5 + 1) % PLANTATION_AISLE_ROWS.length];
        return {
          ux: 1.8 + ((id * 4.1) % 15.8),
          vy: aisle + 0.5,
        };
      }
      case 'operator': {
        const h = ps.harvesters[id % Math.max(1, ps.harvesters.length)];
        return h ? { ux: Math.max(1.2, h.ux - 0.6), vy: h.vy } : { ux: 13.5, vy: 16.0 };
      }
      case 'harvester_assist': {
        const activeHarv = ps.harvesters.find((h) => h.state === 'cutting' || h.state === 'moving_to_tree');
        return activeHarv
          ? { ux: Math.min(18.5, activeHarv.ux + 0.7), vy: activeHarv.vy }
          : { ux: 10.2, vy: 22.5 + (id % 4) * 5 };
      }
      case 'log_collector':
        return {
          ux: PLANTATION_ZONES.collectionPadUV.ux + ((id % 3) - 1) * 0.6,
          vy: PLANTATION_ZONES.collectionPadUV.vy + (id % 2) * 0.5,
        };
      case 'transporter':
        return id % 2 === 0 ? { ux: 11.8, vy: 5.5 } : { ux: 10.8, vy: 14.5 };
      case 'supervisor':
      default:
        return { ux: 9.8, vy: 8.5 + (id % 3) * 7.5 };
    }
  }

  private static syncWorkerRoster(
    ps: TreePlantationState,
    departments: PlantationDepartmentStatus[]
  ): void {
    const roleSequence: PlantationWorkerRole[] = [];
    for (const dept of departments) {
      if (dept.assigned <= 0) continue;
      // Ensure log_collector gets extra visible workers for concurrent collection across rows
      const count =
        dept.role === 'log_collector'
          ? Math.min(6, Math.max(2, Math.round(dept.assigned * 0.75)))
          : Math.max(1, Math.round(dept.assigned / 3));
      for (let k = 0; k < count && roleSequence.length < MAX_VISIBLE_INTERNAL_WORKERS; k++) {
        roleSequence.push(dept.role);
      }
    }

    if (ps.workers.length !== roleSequence.length) {
      const nextWorkers: PlantationWorkerAgent[] = [];
      for (let i = 0; i < roleSequence.length; i++) {
        const existing = ps.workers[i];
        const role = roleSequence[i];
        if (existing) {
          if (existing.role !== role && existing.role === 'log_collector' && (existing.carryingWood ?? 0) > 0) {
            // Safely deposit any held wood into collection buffer before reassigning role
            ps.collectedLogsBuffer = Number(
              ((ps.collectedLogsBuffer ?? 0) + (existing.carryingWood ?? 0)).toFixed(2)
            );
            existing.carryingWood = 0;
            existing.carryingLog = false;
            existing.targetLogId = null;
          }
          existing.role = role;
          nextWorkers.push(existing);
        } else {
          const home = this.getWorkerHomeAndTarget(i, role, ps);
          nextWorkers.push({
            id: i,
            role,
            ux: home.ux,
            vy: home.vy,
            targetUx: home.ux,
            targetVy: home.vy,
            facing: 1,
            task: 'working',
            taskTimer: 1.5 + (i % 4),
            carryingLog: false,
            carryingWood: 0,
            targetLogId: null,
            stridePhase: (i * 0.9) % (Math.PI * 2),
          });
        }
      }
      // Reclaim any wood held by trimmed excess workers
      for (let i = roleSequence.length; i < ps.workers.length; i++) {
        const dropped = ps.workers[i];
        if (dropped && (dropped.carryingWood ?? 0) > 0) {
          ps.collectedLogsBuffer = Number(
            ((ps.collectedLogsBuffer ?? 0) + (dropped.carryingWood ?? 0)).toFixed(2)
          );
        }
      }
      ps.workers = nextWorkers;
    } else {
      for (let i = 0; i < ps.workers.length; i++) {
        const prevRole = ps.workers[i].role;
        const nextRole = roleSequence[i];
        if (prevRole !== nextRole && (ps.workers[i].carryingWood ?? 0) > 0) {
          ps.collectedLogsBuffer = Number(
            ((ps.collectedLogsBuffer ?? 0) + (ps.workers[i].carryingWood ?? 0)).toFixed(2)
          );
          ps.workers[i].carryingWood = 0;
          ps.workers[i].carryingLog = false;
          ps.workers[i].targetLogId = null;
        }
        ps.workers[i].role = nextRole;
      }
    }
  }

  public static ensurePlantationState(b: BuildingInstance, state: WorldEngineState): TreePlantationState {
    state.treePlantations ??= {};
    let ps = state.treePlantations[b.id];
    const cfg = this.getLevelConfig(b.level);

    // Migrate missing or legacy (e.g. 800-slot) plantation state cleanly
    if (!ps || !Array.isArray(ps.stages) || ps.stages.length !== PLANTATION_TOTAL_SLOTS) {
      const legacyStages = Array.isArray(ps?.stages) ? ps.stages : null;
      const legacyProgress = Array.isArray(ps?.progress) ? ps.progress : null;
      const stages = new Array<number>(PLANTATION_TOTAL_SLOTS).fill(0);
      const progress = new Array<number>(PLANTATION_TOTAL_SLOTS).fill(0);

      if (legacyStages && legacyStages.length > 0) {
        let filled = 0;
        for (let i = 0; i < legacyStages.length && filled < cfg.maxTrees; i++) {
          const s = legacyStages[i] ?? 0;
          if (s <= 0) continue;
          const mappedStage = s >= 3 ? 4 : s === 2 ? 2 : 1;
          stages[filled] = mappedStage;
          progress[filled] = legacyProgress?.[i] ?? (mappedStage === 4 ? 100 : mappedStage === 2 ? 35 : 10);
          filled++;
        }
      }

      const harvesters: PlantationHarvesterAgent[] = [];
      for (let i = 0; i < cfg.harvesterCount; i++) {
        harvesters.push(this.createHarvester(i, cfg));
      }
      const excavators: PlantationExcavatorAgent[] = [];
      for (let i = 0; i < cfg.excavatorCount; i++) {
        excavators.push(this.createExcavator(i, cfg));
      }
      const transportTrucks: PlantationTruckAgent[] = [];
      for (let i = 0; i < cfg.truckCount; i++) {
        transportTrucks.push(this.createTruck(i, cfg));
      }

      const departments = this.computeDepartmentAllocation(b.assignedWorkers, cfg.requiredWorkers);

      ps = {
        buildingId: b.id,
        stages,
        progress,
        activeTrees: 0,
        seedlingCount: 0,
        saplingCount: 0,
        youngCount: 0,
        developingCount: 0,
        matureCount: 0,
        beingHarvestedCount: 0,
        maxTreeCap: cfg.maxTrees,
        plantedTotal: ps?.plantedTotal ?? 0,
        harvestedTotal: ps?.harvestedTotal ?? 0,
        woodProducedTotal: ps?.woodProducedTotal ?? 0,
        woodHarvestedTotal: ps?.woodHarvestedTotal ?? ps?.woodProducedTotal ?? 0,
        woodSuppliedTotal: ps?.woodSuppliedTotal ?? b.realizedOutputTotal ?? 0,
        woodInTransit: 0,
        reservedWoodTarget: cfg.defaultReserveWood,
        collectedLogsBuffer: 0,
        nextLogId: 1,
        felledLogs: [],
        excavators,
        transportTrucks,
        sectorLastHarvestTick: new Array<number>(PLANTATION_SECTOR_COUNT).fill(0),
        rowHarvestCounts: new Array<number>(PLANTATION_ROW_BLOCK_COUNT).fill(0),
        colHarvestCounts: new Array<number>(PLANTATION_WING_COL_COUNT).fill(0),
        lastAction: 'idle',
        nurserySeedlings: Math.min(cfg.nurseryCapacity, 12),
        nurseryCapacity: cfg.nurseryCapacity,
        timberYardStored: 0,
        timberYardCapacity: cfg.timberYardCapacity,
        waterLevel: b.waterConnected && (b.waterSatisfaction ?? 0) > 0 ? 85 : 30,
        maintenanceLevel: 90,
        waterTickTimer: 0,
        harvesters,
        workers: [],
        departments,
        requiredWorkers: cfg.requiredWorkers,
        activeMachines: 0,
        idleMachines: harvesters.length,
        currentCuttingActivity: 'Waiting for mature trees',
        lastDeliveredWoodRate: 0,
        missingItems: [],
      };
      this.recountTreeStages(ps);
      this.syncWorkerRoster(ps, departments);
      state.treePlantations[b.id] = ps;
      return ps;
    }

    // Ensure all upgraded / newly added fields exist smoothly on existing saves
    if (!Array.isArray(ps.progress) || ps.progress.length !== PLANTATION_TOTAL_SLOTS) {
      ps.progress = new Array<number>(PLANTATION_TOTAL_SLOTS).fill(0);
    }
    ps.maxTreeCap = cfg.maxTrees;
    ps.nurseryCapacity = cfg.nurseryCapacity;
    ps.timberYardCapacity = Math.max(ps.timberYardCapacity ?? 0, cfg.timberYardCapacity);
    ps.timberYardCapacity = cfg.timberYardCapacity;
    ps.requiredWorkers = cfg.requiredWorkers;
    ps.nurserySeedlings ??= 8;
    ps.timberYardStored ??= 0;
    if (typeof ps.reservedWoodTarget !== 'number' || !Number.isFinite(ps.reservedWoodTarget)) {
      ps.reservedWoodTarget = cfg.defaultReserveWood;
    }
    ps.reservedWoodTarget = Math.max(0, Math.min(ps.timberYardCapacity, ps.reservedWoodTarget));
    ps.woodHarvestedTotal ??= ps.woodProducedTotal ?? 0;
    ps.woodSuppliedTotal ??= b.realizedOutputTotal ?? 0;
    ps.collectedLogsBuffer ??= 0;
    ps.nextLogId ??= 1;
    ps.felledLogs ??= [];
    ps.excavators ??= [];
    ps.transportTrucks ??= [];
    if (!Array.isArray(ps.sectorLastHarvestTick) || ps.sectorLastHarvestTick.length !== PLANTATION_SECTOR_COUNT) {
      ps.sectorLastHarvestTick = new Array<number>(PLANTATION_SECTOR_COUNT).fill(0);
    }
    if (!Array.isArray(ps.rowHarvestCounts) || ps.rowHarvestCounts.length !== PLANTATION_ROW_BLOCK_COUNT) {
      ps.rowHarvestCounts = new Array<number>(PLANTATION_ROW_BLOCK_COUNT).fill(0);
    }
    if (!Array.isArray(ps.colHarvestCounts) || ps.colHarvestCounts.length !== PLANTATION_WING_COL_COUNT) {
      ps.colHarvestCounts = new Array<number>(PLANTATION_WING_COL_COUNT).fill(0);
    }
    ps.waterLevel ??= 80;
    ps.maintenanceLevel ??= 85;
    ps.waterTickTimer ??= 0;
    ps.lastDeliveredWoodRate ??= 0;
    ps.missingItems ??= [];
    ps.harvesters ??= [];
    ps.workers ??= [];

    // Migrate any harvesters from old saves holding logs/delivering so zero wood is lost
    for (let i = 0; i < ps.harvesters.length; i++) {
      const h = ps.harvesters[i];
      h.cutDuration = cfg.cutSeconds;
      h.assignedRowBlock ??= i % PLANTATION_ROW_BLOCK_COUNT;
      h.lastWingCol ??= (i % 2) as 0 | 1;
      if ((h.carryingWood ?? 0) > 0) {
        ps.collectedLogsBuffer = Number((ps.collectedLogsBuffer + h.carryingWood).toFixed(2));
        h.carryingWood = 0;
      }
      if (h.state === 'collecting' || h.state === 'delivering_to_yard') {
        h.state = 'returning';
        h.collectTimer = 0;
        h.targetSlot = null;
      }
    }

    while (ps.harvesters.length < cfg.harvesterCount) {
      ps.harvesters.push(this.createHarvester(ps.harvesters.length, cfg));
    }
    if (ps.harvesters.length > cfg.harvesterCount) {
      ps.harvesters.length = cfg.harvesterCount;
    }

    while (ps.excavators.length < cfg.excavatorCount) {
      ps.excavators.push(this.createExcavator(ps.excavators.length, cfg));
    }
    if (ps.excavators.length > cfg.excavatorCount) {
      for (let i = cfg.excavatorCount; i < ps.excavators.length; i++) {
        if (ps.excavators[i].carryingWood > 0) {
          ps.collectedLogsBuffer = Number(
            (ps.collectedLogsBuffer + ps.excavators[i].carryingWood).toFixed(2)
          );
        }
      }
      ps.excavators.length = cfg.excavatorCount;
    }
    for (const ex of ps.excavators) {
      ex.capacity = cfg.excavatorCapacity;
    }

    while (ps.transportTrucks.length < cfg.truckCount) {
      ps.transportTrucks.push(this.createTruck(ps.transportTrucks.length, cfg));
    }
    if (ps.transportTrucks.length > cfg.truckCount) {
      for (let i = cfg.truckCount; i < ps.transportTrucks.length; i++) {
        if (ps.transportTrucks[i].carryingWood > 0) {
          ps.collectedLogsBuffer = Number(
            (ps.collectedLogsBuffer + ps.transportTrucks[i].carryingWood).toFixed(2)
          );
        }
      }
      ps.transportTrucks.length = cfg.truckCount;
    }
    for (const tr of ps.transportTrucks) {
      tr.capacity = cfg.truckCapacity;
    }

    const departments = this.computeDepartmentAllocation(b.assignedWorkers, cfg.requiredWorkers);
    ps.departments = departments;
    this.syncWorkerRoster(ps, departments);
    ps.woodInTransit = this.computeWoodInTransit(ps);
    this.recountTreeStages(ps);
    return ps;
  }

  private static recountTreeStages(ps: TreePlantationState): void {
    let seedlingCount = 0;
    let youngCount = 0;
    let developingCount = 0;
    let matureCount = 0;
    for (let i = 0; i < PLANTATION_TOTAL_SLOTS; i++) {
      const s = ps.stages[i];
      if (s === 1) seedlingCount++;
      else if (s === 2) youngCount++;
      else if (s === 3) developingCount++;
      else if (s >= 4) matureCount++;
    }
    ps.seedlingCount = seedlingCount;
    ps.saplingCount = seedlingCount;
    ps.youngCount = youngCount;
    ps.developingCount = developingCount;
    ps.matureCount = matureCount;
    ps.activeTrees = seedlingCount + youngCount + developingCount + matureCount;
    ps.beingHarvestedCount = ps.harvesters.filter((h) => h.state === 'cutting').length;
  }

  public static onDemolishBuilding(buildingId: number, state: WorldEngineState): void {
    if (state.treePlantations && buildingId in state.treePlantations) {
      delete state.treePlantations[buildingId];
    }
  }

  public static onMoveBuilding(
    b: BuildingInstance,
    state: WorldEngineState,
    chunks: ChunkManager
  ): void {
    const def = BUILDINGS[b.defId];
    if (!def?.isAutomatedTreePlantation) return;
    const ps = this.ensurePlantationState(b, state);
    const offsets = this.getSlotOffsets(b.rotation === 1 ? 1 : 0);
    for (let i = 0; i < PLANTATION_TOTAL_SLOTS; i++) {
      if (ps.stages[i] === 0) continue;
      const off = offsets[i];
      const gx = b.gx + off.dx;
      const gy = b.gy + off.dy;
      const chunk = chunks.getLoadedChunkForGrid(gx, gy) ?? chunks.getTile(gx, gy).chunk;
      const idx = localTileIndex(gx, gy);
      const validSlot =
        (chunk.flags[idx] & TileFlag.Unlocked) !== 0 && chunk.buildingRef[idx] === b.id;
      if (!validSlot) {
        ps.stages[i] = 0;
        ps.progress[i] = 0;
      }
    }
    for (const h of ps.harvesters) {
      if (h.targetSlot !== null && ps.stages[h.targetSlot] < 4) {
        h.targetSlot = null;
        if (h.state === 'cutting' || h.state === 'moving_to_tree') {
          h.state = 'returning';
          h.cutElapsed = 0;
        }
      }
    }
    this.recountTreeStages(ps);
  }

  private static getDeptEfficiency(ps: TreePlantationState, role: PlantationWorkerRole): number {
    const dept = ps.departments.find((d) => d.role === role);
    if (!dept || dept.required <= 0) return 1;
    return Math.max(0, Math.min(1, dept.assigned / dept.required));
  }

  private static moveAlongInternalCorridors(
    agent: { ux: number; vy: number; facing: 1 | -1; stridePhase: number },
    targetUx: number,
    targetVy: number,
    speed: number,
    dtSec: number
  ): boolean {
    const avenueU = PLANTATION_ZONES.avenueU;
    let wpX = targetUx;
    let wpY = targetVy;

    // Follow central North-South haul avenue whenever changing rows across zones
    if (Math.abs(agent.vy - targetVy) > 0.85 && Math.abs(agent.ux - avenueU) > 0.65) {
      wpX = avenueU;
      wpY = agent.vy;
    } else if (Math.abs(agent.vy - targetVy) > 0.45 && Math.abs(agent.ux - targetUx) > 1.2) {
      wpX = avenueU;
      wpY = targetVy;
    }

    const dx = wpX - agent.ux;
    const dy = wpY - agent.vy;
    const dist = Math.hypot(dx, dy);
    if (dist <= 0.01) {
      return Math.hypot(targetUx - agent.ux, targetVy - agent.vy) <= 0.16;
    }

    const step = Math.min(dist, speed * dtSec);
    agent.ux = Math.max(0.8, Math.min(19.2, agent.ux + (dx / dist) * step));
    agent.vy = Math.max(0.8, Math.min(49.2, agent.vy + (dy / dist) * step));
    if (Math.abs(dx) > 0.02) {
      agent.facing = dx >= 0 ? 1 : -1;
    }
    agent.stridePhase = (agent.stridePhase + dtSec * speed * 2.2) % (Math.PI * 2);
    return Math.hypot(targetUx - agent.ux, targetVy - agent.vy) <= 0.18;
  }

  /**
   * Distributes dedicated tree-cutting machines across ALL 9 row-blocks and BOTH columns
   * (West u∈[1..8], East u∈[11..18]), preventing duplicate work and ensuring no row or
   * column is permanently ignored.
   */
  private static pickBestMatureSlotForHarvester(
    ps: TreePlantationState,
    h: PlantationHarvesterAgent,
    currentTick: number
  ): number | null {
    const claimedSlots = new Set<number>();
    const sectorLoad = new Array<number>(PLANTATION_SECTOR_COUNT).fill(0);

    for (const other of ps.harvesters) {
      if (other.id !== h.id && other.targetSlot !== null) {
        claimedSlots.add(other.targetSlot);
        const info = this.getSlotUV(other.targetSlot);
        sectorLoad[info.sectorId] = (sectorLoad[info.sectorId] ?? 0) + 1;
      }
    }

    const activeRowSet = new Set<number>();
    for (let i = 0; i < PLANTATION_TOTAL_SLOTS; i++) {
      if (ps.stages[i] >= 4 && !claimedSlots.has(i)) {
        activeRowSet.add(this.getSlotUV(i).rowBlock);
      }
    }
    if (activeRowSet.size === 0) return null;

    const assignedRow =
      h.assignedRowBlock !== undefined && activeRowSet.has(h.assignedRowBlock)
        ? h.assignedRowBlock
        : Array.from(activeRowSet).sort((a, b) => a - b)[h.id % activeRowSet.size];
    const desiredWing: 0 | 1 = h.lastWingCol === 0 ? 1 : 0;

    let bestSlot: number | null = null;
    let bestScore = Infinity;

    for (let i = 0; i < PLANTATION_TOTAL_SLOTS; i++) {
      if (ps.stages[i] < 4 || claimedSlots.has(i)) continue;
      const info = this.getSlotUV(i);
      const access = this.getSlotAisleAccessUV(i);
      const dist = Math.hypot(access.ux - h.ux, access.vy - h.vy);

      const sectorAge = Math.max(0, currentTick - (ps.sectorLastHarvestTick[info.sectorId] ?? 0));
      const rowHarvestCount = ps.rowHarvestCounts[info.rowBlock] ?? 0;
      const colHarvestCount = ps.colHarvestCounts[info.wingCol] ?? 0;

      // Primary assigned row gets top priority; otherwise stalest/least-harvested rows & cols win
      const primaryRowPenalty = info.rowBlock === assignedRow ? -1200 : 0;
      const wingAlternationBonus = info.wingCol === desiredWing ? -140 : 0;
      const spreadPenalty = (sectorLoad[info.sectorId] ?? 0) * 420;
      const balancePenalty = rowHarvestCount * 22 + colHarvestCount * 8 - Math.min(600, sectorAge * 3);

      const score =
        primaryRowPenalty +
        wingAlternationBonus +
        spreadPenalty +
        balancePenalty +
        dist * 1.2;

      if (score < bestScore) {
        bestScore = score;
        bestSlot = i;
      }
    }

    return bestSlot;
  }

  private static computeHarvesterModifiers(
    b: BuildingInstance,
    ps: TreePlantationState,
    state: WorldEngineState
  ): {
    canOperateMachines: boolean;
    cuttingSpeedMult: number;
    moveSpeedMult: number;
    collectSpeedMult: number;
    excavatorSpeedMult: number;
    transportSpeedMult: number;
    yieldMult: number;
  } {
    const cfg = this.getLevelConfig(b.level);
    const operatorEff = this.getDeptEfficiency(ps, 'operator');
    const assistEff = this.getDeptEfficiency(ps, 'harvester_assist');
    const collectEff = this.getDeptEfficiency(ps, 'log_collector');
    const transporterEff = this.getDeptEfficiency(ps, 'transporter');
    const supervisorEff = this.getDeptEfficiency(ps, 'supervisor');
    const supervisorFactor = 0.65 + 0.35 * supervisorEff;

    const powerSat = b.powerConnected ? Math.max(0, b.powerSatisfaction ?? 0) : 0;
    const toolsBonus = (state.resources.tools ?? 0) >= 1 ? 1.12 : 1.0;
    const doubleShift = state.activePolicies?.includes('double_shift') ? 1.2 : 1.0;
    const stewards = state.activePolicies?.includes('timber_stewards') ? 1.35 : 1.0;
    const artisan = state.activePolicies?.includes('artisan_stipend') ? 1.15 : 1.0;

    const canOperateMachines =
      b.enabled &&
      b.status !== 'constructing' &&
      b.status !== 'no_road' &&
      b.status !== 'no_power' &&
      b.status !== 'no_workers' &&
      operatorEff > 0 &&
      powerSat > 0;

    const cuttingSpeedMult =
      operatorEff *
      (0.55 + 0.45 * assistEff) *
      supervisorFactor *
      Math.max(0.4, powerSat) *
      toolsBonus *
      doubleShift *
      stewards;

    const moveSpeedMult = (0.65 + 0.35 * operatorEff) * supervisorFactor * doubleShift;
    const collectSpeedMult = Math.max(0, collectEff * (0.7 + 0.3 * assistEff) * supervisorFactor * doubleShift);
    const excavatorSpeedMult =
      operatorEff * (0.6 + 0.4 * collectEff) * supervisorFactor * Math.max(0.4, powerSat) * doubleShift;
    const transportSpeedMult =
      Math.max(0, transporterEff) * supervisorFactor * Math.max(0.4, powerSat) * doubleShift;
    const yieldMult = cfg.efficiency * stewards * artisan;

    return {
      canOperateMachines,
      cuttingSpeedMult,
      moveSpeedMult,
      collectSpeedMult,
      excavatorSpeedMult,
      transportSpeedMult,
      yieldMult,
    };
  }

  /**
   * Advances all 4 decoupled forestry machinery & worker stages concurrently at 60fps
   * (or 1s steps in headless simulation):
   * 1. Tree-cutting machines continuously cut mature trees across all 9 rows × 2 columns.
   * 2. Log-collection workers gather felled logs and deliver them to the collection pad.
   * 3. Automated excavators scoop collected logs and load waiting transport trucks.
   * 4. Multiple transport trucks haul loaded logs to the single internal Timber Storage Yard.
   */
  public static updateAgents(
    dtSec: number,
    state: WorldEngineState,
    chunks: ChunkManager
  ): void {
    if (dtSec <= 0) return;
    for (const b of state.buildings) {
      if (b.status === 'constructing') continue;
      const def = BUILDINGS[b.defId];
      if (!def?.isAutomatedTreePlantation) continue;

      const ps = this.ensurePlantationState(b, state);
      const cfg = this.getLevelConfig(b.level);
      const mods = this.computeHarvesterModifiers(b, ps, state);
      const offsets = this.getSlotOffsets(b.rotation === 1 ? 1 : 0);

      const pausedByBuilding =
        !b.enabled ||
        b.status === 'no_power' ||
        b.status === 'no_road' ||
        b.status === 'no_workers';

      const woodInTransitBefore = this.computeWoodInTransit(ps);
      const yardAndPipelineHasRoom =
        ps.timberYardStored + woodInTransitBefore < ps.timberYardCapacity - 0.5;

      // Release any stale felled log worker claims cleanly
      const activeCollectorIds = new Set(
        ps.workers.filter((w) => w.role === 'log_collector').map((w) => w.id)
      );
      for (const fl of ps.felledLogs) {
        if (fl.assignedWorkerId !== null && !activeCollectorIds.has(fl.assignedWorkerId)) {
          fl.assignedWorkerId = null;
          fl.state = 'felled';
        }
      }

      // ── 1. Dedicated Tree-Cutting Machines (continuous cutting across 9 rows × 2 cols) ──
      for (const h of ps.harvesters) {
        h.cutDuration = cfg.cutSeconds;
        if (pausedByBuilding) continue;

        if (h.state === 'idle') {
          if (mods.canOperateMachines && yardAndPipelineHasRoom) {
            const slot = this.pickBestMatureSlotForHarvester(ps, h, state.tick);
            if (slot !== null) {
              h.targetSlot = slot;
              const access = this.getSlotAisleAccessUV(slot);
              h.targetUx = access.ux;
              h.targetVy = access.vy;
              h.cutElapsed = 0;
              h.state = 'moving_to_tree';
            }
          }
        } else if (h.state === 'moving_to_tree') {
          if (h.targetSlot === null || ps.stages[h.targetSlot] < 4) {
            h.targetSlot = null;
            h.state = 'returning';
            continue;
          }
          const arrived = this.moveAlongInternalCorridors(
            h,
            h.targetUx,
            h.targetVy,
            4.8 * mods.moveSpeedMult,
            dtSec
          );
          if (arrived) {
            const slotUV = this.getSlotUV(h.targetSlot);
            h.facing = slotUV.u + 0.5 >= h.ux ? 1 : -1;
            h.cutElapsed = 0;
            h.state = 'cutting';
          }
        } else if (h.state === 'cutting') {
          if (h.targetSlot === null || ps.stages[h.targetSlot] < 4) {
            h.targetSlot = null;
            h.cutElapsed = 0;
            h.state = 'returning';
            continue;
          }
          const curPipelineTotal = ps.timberYardStored + this.computeWoodInTransit(ps);
          if (!mods.canOperateMachines || curPipelineTotal >= ps.timberYardCapacity - 0.5) {
            continue; // Safely pause cut without destroying mature tree
          }

          h.cutElapsed += dtSec * Math.max(0.05, mods.cuttingSpeedMult);
          h.stridePhase = (h.stridePhase + dtSec * 12) % (Math.PI * 2);

          if (h.cutElapsed >= h.cutDuration) {
            const slot = h.targetSlot;
            const off = offsets[slot];
            const gx = b.gx + off.dx;
            const gy = b.gy + off.dy;
            const chunk = chunks.getLoadedChunkForGrid(gx, gy) ?? chunks.getTile(gx, gy).chunk;
            const idx = localTileIndex(gx, gy);
            const validOwned =
              (chunk.flags[idx] & TileFlag.Unlocked) !== 0 && chunk.buildingRef[idx] === b.id;

            if (validOwned && ps.stages[slot] >= 4) {
              const slotInfo = this.getSlotUV(slot);
              ps.stages[slot] = 0;
              ps.progress[slot] = 0;

              const woodYield = Number((cfg.woodPerTree * mods.yieldMult).toFixed(2));
              const felledLog: PlantationFelledLog = {
                id: ps.nextLogId++,
                slot,
                rowBlock: slotInfo.rowBlock,
                wingCol: slotInfo.wingCol,
                ux: slotInfo.u + 0.5,
                vy: slotInfo.v + 0.5,
                woodAmount: woodYield,
                state: 'felled',
                assignedWorkerId: null,
              };
              ps.felledLogs.push(felledLog);

              ps.harvestedTotal += 1;
              ps.woodHarvestedTotal = Number(((ps.woodHarvestedTotal ?? 0) + woodYield).toFixed(2));
              ps.sectorLastHarvestTick[slotInfo.sectorId] = state.tick;
              ps.rowHarvestCounts[slotInfo.rowBlock] = (ps.rowHarvestCounts[slotInfo.rowBlock] ?? 0) + 1;
              ps.colHarvestCounts[slotInfo.wingCol] = (ps.colHarvestCounts[slotInfo.wingCol] ?? 0) + 1;
              h.lastWingCol = slotInfo.wingCol;

              state.stats.treesCut += 1;
              state.xp += 1;
            }

            h.targetSlot = null;
            h.cutElapsed = 0;

            // Immediately select next mature tree across rows/columns without handling transportation!
            const afterPipelineTotal = ps.timberYardStored + this.computeWoodInTransit(ps);
            if (mods.canOperateMachines && afterPipelineTotal < ps.timberYardCapacity - 0.5) {
              const nextSlot = this.pickBestMatureSlotForHarvester(ps, h, state.tick);
              if (nextSlot !== null) {
                h.targetSlot = nextSlot;
                const access = this.getSlotAisleAccessUV(nextSlot);
                h.targetUx = access.ux;
                h.targetVy = access.vy;
                h.state = 'moving_to_tree';
                continue;
              }
            }
            const home = this.createHarvester(h.id, cfg);
            h.targetUx = home.ux;
            h.targetVy = home.vy;
            h.state = 'returning';
          }
        } else if (h.state === 'returning') {
          if (mods.canOperateMachines && yardAndPipelineHasRoom) {
            const nextSlot = this.pickBestMatureSlotForHarvester(ps, h, state.tick);
            if (nextSlot !== null) {
              h.targetSlot = nextSlot;
              const access = this.getSlotAisleAccessUV(nextSlot);
              h.targetUx = access.ux;
              h.targetVy = access.vy;
              h.cutElapsed = 0;
              h.state = 'moving_to_tree';
              continue;
            }
          }
          const home = this.createHarvester(h.id, cfg);
          h.targetUx = home.ux;
          h.targetVy = home.vy;
          const arrived = this.moveAlongInternalCorridors(
            h,
            home.ux,
            home.vy,
            4.2 * mods.moveSpeedMult,
            dtSec
          );
          if (arrived) {
            h.state = 'idle';
          }
        }
      }

      // ── 2. Internal Workers (including real log collection from rows -> collection pad) ──
      const colPad = PLANTATION_ZONES.collectionPadUV;
      for (const w of ps.workers) {
        if (w.role === 'log_collector') {
          if (pausedByBuilding || mods.collectSpeedMult <= 0) {
            w.task = 'idle';
            continue;
          }
          const walkSpeed =
            (ps.felledLogs.length > 6 ? 4.4 : 3.2) * Math.max(0.35, mods.collectSpeedMult);

          if ((w.carryingWood ?? 0) > 0) {
            w.carryingLog = true;
            w.targetUx = colPad.ux;
            w.targetVy = colPad.vy;
            const atPad = this.moveAlongInternalCorridors(w, colPad.ux, colPad.vy, walkSpeed, dtSec);
            w.task = 'carrying_log';
            if (atPad) {
              ps.collectedLogsBuffer = Number(
                ((ps.collectedLogsBuffer ?? 0) + (w.carryingWood ?? 0)).toFixed(2)
              );
              w.carryingWood = 0;
              w.carryingLog = false;
              w.targetLogId = null;
              w.task = 'working';
            }
            continue;
          }

          // Pick an available felled log in the plantation rows
          let targetLog =
            w.targetLogId !== null && w.targetLogId !== undefined
              ? ps.felledLogs.find((fl) => fl.id === w.targetLogId)
              : undefined;

          if (!targetLog) {
            targetLog = ps.felledLogs.find((fl) => fl.state === 'felled' && fl.assignedWorkerId === null);
            if (targetLog) {
              targetLog.state = 'being_collected';
              targetLog.assignedWorkerId = w.id;
              w.targetLogId = targetLog.id;
            }
          }

          if (targetLog) {
            const access = this.getSlotAisleAccessUV(targetLog.slot);
            w.targetUx = access.ux;
            w.targetVy = access.vy;
            w.task = 'moving';
            const atLog = this.moveAlongInternalCorridors(w, access.ux, access.vy, walkSpeed, dtSec);
            if (atLog) {
              w.carryingWood = targetLog.woodAmount;
              w.carryingLog = true;
              w.targetLogId = null;
              const remIdx = ps.felledLogs.findIndex((fl) => fl.id === targetLog!.id);
              if (remIdx >= 0) ps.felledLogs.splice(remIdx, 1);
              w.targetUx = colPad.ux;
              w.targetVy = colPad.vy;
              w.task = 'carrying_log';
            }
          } else {
            w.carryingLog = false;
            const standbyUx = colPad.ux + ((w.id % 3) - 1) * 0.55;
            const standbyVy = colPad.vy + (w.id % 2) * 0.45;
            const atPad = this.moveAlongInternalCorridors(w, standbyUx, standbyVy, 2.4, dtSec);
            w.task = atPad ? 'working' : 'moving';
          }
          continue;
        }

        const atTarget = this.moveAlongInternalCorridors(w, w.targetUx, w.targetVy, 2.2, dtSec);
        if (atTarget) {
          w.taskTimer -= dtSec;
          w.task =
            w.role === 'waterer'
              ? 'watering'
              : w.role === 'planter'
                ? 'planting'
                : w.role === 'transporter'
                  ? 'carrying_log'
                  : 'working';
          if (w.taskTimer <= 0) {
            const nextSeed = Math.floor(w.id + state.tick + Math.abs(w.ux * 7));
            if (w.role === 'transporter') {
              const toGate = w.vy > 3.5;
              w.targetUx = toGate ? 12.4 + (w.id % 2) : 11.4 + (w.id % 3);
              w.targetVy = toGate ? 1.4 : 4.5 + (w.id % 3) * 1.4;
              w.carryingLog = toGate && ps.timberYardStored > (ps.reservedWoodTarget ?? 0);
            } else if (w.role === 'planter') {
              const fromNursery = w.vy > 18;
              if (fromNursery) {
                w.targetUx = 13.5 + (w.id % 4);
                w.targetVy = 13.2;
              } else {
                const aisle = PLANTATION_AISLE_ROWS[nextSeed % PLANTATION_AISLE_ROWS.length];
                w.targetUx = 2.0 + ((nextSeed * 3.1) % 15.5);
                w.targetVy = aisle + 0.5;
              }
              w.carryingLog = false;
            } else if (w.role === 'waterer') {
              const aisle = PLANTATION_AISLE_ROWS[nextSeed % PLANTATION_AISLE_ROWS.length];
              w.targetUx = 1.6 + ((nextSeed * 4.3) % 16.0);
              w.targetVy = aisle + 0.5;
              w.carryingLog = false;
            } else if (w.role === 'harvester_assist') {
              const activeHarv = ps.harvesters.find((h) => h.state === 'cutting' || h.state === 'moving_to_tree');
              if (activeHarv) {
                w.targetUx = Math.min(18.5, activeHarv.ux + 0.7);
                w.targetVy = activeHarv.vy;
              } else {
                w.targetUx = 10.2;
                w.targetVy = 21.5 + (nextSeed % 5) * 4;
              }
            } else {
              const home = this.getWorkerHomeAndTarget(w.id + (nextSeed % 3), w.role, ps);
              w.targetUx = home.ux;
              w.targetVy = home.vy;
            }
            w.task = 'moving';
            w.taskTimer = 2.5 + (nextSeed % 4);
          }
        } else {
          w.task =
            w.carryingLog && w.role === 'transporter'
              ? 'carrying_log'
              : 'moving';
        }
      }

      // ── 3. Automated Excavator / Log Loader Cycle ──
      // Collects logs from collectionPadUV and loads them into waiting/loading transport trucks
      for (const exc of ps.excavators) {
        if (pausedByBuilding || mods.excavatorSpeedMult <= 0) continue;

        const excMoveSpeed = 3.6 * mods.moveSpeedMult;

        if (exc.state === 'idle') {
          if (exc.carryingWood > 0.01) {
            const availTruck = this.pickTruckForLoading(ps);
            exc.targetTruckId = availTruck?.id ?? null;
            const tx = availTruck ? availTruck.ux + 0.85 : PLANTATION_ZONES.loadingBayBaseUV.ux + 0.85;
            const ty = availTruck ? availTruck.vy : PLANTATION_ZONES.loadingBayBaseUV.vy;
            exc.targetUx = tx;
            exc.targetVy = ty;
            exc.state = 'moving_to_truck';
          } else if (ps.collectedLogsBuffer > 0.01) {
            exc.targetUx = colPad.ux;
            exc.targetVy = colPad.vy;
            exc.state = 'moving_to_collection';
          }
        } else if (exc.state === 'moving_to_collection') {
          exc.targetUx = colPad.ux;
          exc.targetVy = colPad.vy;
          const arrived = this.moveAlongInternalCorridors(exc, colPad.ux, colPad.vy, excMoveSpeed, dtSec);
          if (arrived) {
            if (ps.collectedLogsBuffer > 0.01) {
              exc.cycleElapsed = 0;
              exc.cycleDuration = 1.1;
              exc.state = 'picking_logs';
            } else {
              exc.state = 'idle';
            }
          }
        } else if (exc.state === 'picking_logs') {
          exc.cycleElapsed += dtSec * Math.max(0.25, mods.excavatorSpeedMult);
          exc.stridePhase = (exc.stridePhase + dtSec * 8) % (Math.PI * 2);
          if (exc.cycleElapsed >= exc.cycleDuration) {
            const room = Math.max(0, exc.capacity - exc.carryingWood);
            const scoop = Math.min(room, ps.collectedLogsBuffer);
            if (scoop > 0.001) {
              ps.collectedLogsBuffer = Number(Math.max(0, ps.collectedLogsBuffer - scoop).toFixed(2));
              exc.carryingWood = Number((exc.carryingWood + scoop).toFixed(2));
            }
            exc.cycleElapsed = 0;
            if (exc.carryingWood > 0.01) {
              const truck = this.pickTruckForLoading(ps);
              exc.targetTruckId = truck?.id ?? null;
              exc.targetUx = truck ? truck.ux + 0.85 : PLANTATION_ZONES.loadingBayBaseUV.ux + 0.85;
              exc.targetVy = truck ? truck.vy : PLANTATION_ZONES.loadingBayBaseUV.vy;
              exc.state = 'moving_to_truck';
            } else {
              exc.state = 'idle';
            }
          }
        } else if (exc.state === 'moving_to_truck') {
          let truck =
            exc.targetTruckId !== null
              ? ps.transportTrucks.find(
                  (t) =>
                    t.id === exc.targetTruckId &&
                    (t.state === 'waiting_for_load' || t.state === 'loading') &&
                    t.carryingWood < t.capacity - 0.5
                )
              : undefined;
          if (!truck) {
            truck = this.pickTruckForLoading(ps) ?? undefined;
            exc.targetTruckId = truck?.id ?? null;
          }
          const destUx = truck ? truck.ux + 0.85 : PLANTATION_ZONES.loadingBayBaseUV.ux + 0.85;
          const destVy = truck ? truck.vy : PLANTATION_ZONES.loadingBayBaseUV.vy;
          exc.targetUx = destUx;
          exc.targetVy = destVy;

          const arrived = this.moveAlongInternalCorridors(exc, destUx, destVy, excMoveSpeed, dtSec);
          if (arrived && truck) {
            exc.facing = -1;
            exc.cycleElapsed = 0;
            exc.cycleDuration = 0.85;
            exc.state = 'loading_truck';
            truck.state = 'loading';
          }
        } else if (exc.state === 'loading_truck') {
          const truck =
            exc.targetTruckId !== null
              ? ps.transportTrucks.find(
                  (t) =>
                    t.id === exc.targetTruckId &&
                    (t.state === 'waiting_for_load' || t.state === 'loading') &&
                    t.carryingWood < t.capacity - 0.5
                )
              : undefined;

          if (!truck) {
            const alt = this.pickTruckForLoading(ps);
            exc.targetTruckId = alt?.id ?? null;
            exc.state = 'moving_to_truck';
            continue;
          }

          exc.cycleElapsed += dtSec * Math.max(0.25, mods.excavatorSpeedMult);
          exc.stridePhase = (exc.stridePhase + dtSec * 8) % (Math.PI * 2);
          if (exc.cycleElapsed >= exc.cycleDuration) {
            const room = Math.max(0, truck.capacity - truck.carryingWood);
            const transfer = Math.min(room, exc.carryingWood);
            if (transfer > 0.001) {
              truck.carryingWood = Number((truck.carryingWood + transfer).toFixed(2));
              exc.carryingWood = Number(Math.max(0, exc.carryingWood - transfer).toFixed(2));
              truck.idleWaitAfterPartial = 0;
              truck.state = 'loading';
            }
            exc.cycleElapsed = 0;

            if (exc.carryingWood <= 0.01) {
              exc.carryingWood = 0;
              exc.targetTruckId = null;
              if (ps.collectedLogsBuffer > 0.01) {
                exc.targetUx = colPad.ux;
                exc.targetVy = colPad.vy;
                exc.state = 'moving_to_collection';
              } else {
                exc.state = 'idle';
              }
            } else {
              const nextTruck = this.pickTruckForLoading(ps);
              exc.targetTruckId = nextTruck?.id ?? null;
              exc.state = 'moving_to_truck';
            }
          }
        }
      }

      // ── 4. Continuous Multi-Truck Transport to Internal Factory Timber Storage ──
      const anyLoaderBusyWithLogs =
        ps.collectedLogsBuffer > 0.01 ||
        ps.excavators.some((e) => e.carryingWood > 0.01 || e.state === 'picking_logs');

      for (const tr of ps.transportTrucks) {
        if (pausedByBuilding) continue;

        const bay = this.getTruckBayUV(tr.id);
        const dock = this.getTruckDockUV(tr.id);
        const speedMult = Math.max(0.25, mods.transportSpeedMult);

        if (tr.state === 'waiting_for_load') {
          tr.ux = bay.ux;
          tr.vy = bay.vy;
          if (tr.carryingWood > 0.01) {
            tr.state = 'loading';
          }
        } else if (tr.state === 'loading') {
          const excavatorTargetingThis = ps.excavators.some(
            (e) =>
              e.targetTruckId === tr.id &&
              (e.state === 'moving_to_truck' || e.state === 'loading_truck')
          );
          if (tr.carryingWood >= tr.capacity - 0.5) {
            tr.idleWaitAfterPartial = 0;
            tr.targetUx = dock.ux;
            tr.targetVy = dock.vy;
            tr.state = 'hauling_to_storage';
          } else if (tr.carryingWood > 0.01 && !excavatorTargetingThis && !anyLoaderBusyWithLogs) {
            tr.idleWaitAfterPartial += dtSec;
            if (tr.idleWaitAfterPartial >= 1.5 && mods.transportSpeedMult > 0) {
              tr.idleWaitAfterPartial = 0;
              tr.targetUx = dock.ux;
              tr.targetVy = dock.vy;
              tr.state = 'hauling_to_storage';
            }
          } else {
            tr.idleWaitAfterPartial = 0;
          }
        } else if (tr.state === 'hauling_to_storage') {
          if (mods.transportSpeedMult <= 0) continue;
          const arrived = this.moveAlongInternalCorridors(
            tr,
            dock.ux,
            dock.vy,
            4.5 * speedMult,
            dtSec
          );
          if (arrived) {
            tr.unloadElapsed = 0;
            tr.state = 'unloading';
          }
        } else if (tr.state === 'unloading') {
          if (mods.transportSpeedMult <= 0) continue;
          tr.unloadElapsed += dtSec * speedMult;
          if (tr.unloadElapsed >= 0.85) {
            const freeYardSpace = Math.max(0, ps.timberYardCapacity - ps.timberYardStored);
            if (freeYardSpace > 0.01 && tr.carryingWood > 0.01) {
              const deposit = Math.min(freeYardSpace, tr.carryingWood);
              ps.timberYardStored = Number((ps.timberYardStored + deposit).toFixed(2));
              tr.carryingWood = Number(Math.max(0, tr.carryingWood - deposit).toFixed(2));
              ps.woodProducedTotal = Number((ps.woodProducedTotal + deposit).toFixed(2));
            }
            if (tr.carryingWood <= 0.01) {
              tr.carryingWood = 0;
              tr.targetUx = bay.ux;
              tr.targetVy = bay.vy;
              tr.state = 'returning_to_loader';
            }
          }
        } else if (tr.state === 'returning_to_loader') {
          if (mods.transportSpeedMult <= 0) continue;
          const arrived = this.moveAlongInternalCorridors(
            tr,
            bay.ux,
            bay.vy,
            4.8 * speedMult,
            dtSec
          );
          if (arrived) {
            tr.idleWaitAfterPartial = 0;
            tr.state = 'waiting_for_load';
          }
        }
      }

      this.recountTreeStages(ps);
      ps.woodInTransit = this.computeWoodInTransit(ps);
      ps.activeMachines =
        ps.harvesters.filter((h) => h.state !== 'idle').length +
        ps.excavators.filter((e) => e.state !== 'idle').length +
        ps.transportTrucks.filter((t) => t.state !== 'waiting_for_load').length;
      ps.idleMachines =
        ps.harvesters.length + ps.excavators.length + ps.transportTrucks.length - ps.activeMachines;

      const cuttingNow = ps.harvesters.filter((h) => h.state === 'cutting');
      const haulingNow = ps.transportTrucks.filter(
        (t) => t.state === 'hauling_to_storage' || t.state === 'unloading'
      );
      const loadingNow = ps.excavators.filter((e) => e.state !== 'idle');

      if (cuttingNow.length > 0) {
        const first = cuttingNow[0];
        const pct = Math.min(100, Math.round((first.cutElapsed / Math.max(0.1, first.cutDuration)) * 100));
        ps.currentCuttingActivity =
          cuttingNow.length === 1
            ? `Cutting mature tree (${pct}%)`
            : `Cutting ${cuttingNow.length} trees (${pct}%)`;
        if (haulingNow.length > 0) {
          ps.currentCuttingActivity += ` · ${haulingNow.length} truck hauling`;
        } else if (loadingNow.length > 0) {
          ps.currentCuttingActivity += ` · Loader active`;
        }
      } else if (haulingNow.length > 0) {
        ps.currentCuttingActivity = `Hauling logs to factory storage (${haulingNow.length} trucks)`;
      } else if (loadingNow.length > 0) {
        ps.currentCuttingActivity = 'Excavator loading collected logs into trucks';
      } else if (ps.felledLogs.length > 0) {
        ps.currentCuttingActivity = `Workers collecting ${ps.felledLogs.length} felled log batch(es)`;
      } else if (ps.timberYardStored >= ps.timberYardCapacity - 0.5) {
        ps.currentCuttingActivity = 'Paused — Factory timber storage full';
      } else if (ps.matureCount === 0) {
        ps.currentCuttingActivity = 'Idle — Waiting for trees to mature';
      } else {
        ps.currentCuttingActivity = 'Ready';
      }
    }
  }

  private static pickTruckForLoading(ps: TreePlantationState): PlantationTruckAgent | null {
    const candidates = ps.transportTrucks.filter(
      (t) =>
        (t.state === 'waiting_for_load' || t.state === 'loading') &&
        t.carryingWood < t.capacity - 0.5
    );
    if (candidates.length === 0) return null;
    // Prefer a partially filled truck first so it dispatches sooner
    candidates.sort((a, b) => b.carryingWood - a.carryingWood || a.id - b.id);
    return candidates[0];
  }

  /**
   * Executes one 1-second simulation tick for a single Automated Tree Plantation Factory:
   * 1. Validates road, minimum workers, power, and water using shared city systems.
   * 2. Updates 8 worker departments, water moisture, and plantation maintenance.
   * 3. Nursery prepares seedlings -> Planters plant into empty rows -> Trees grow across 4 stages.
   * 4. Retains the factory's protected wood reserve first, distributing ONLY surplus above reserve
   *    into city/world storage via ResourceSystem.routeProducedOutput.
   */
  public static tickPlantationFactory(
    b: BuildingInstance,
    state: WorldEngineState,
    chunks: ChunkManager,
    roadNet: RoadNetworkSystem,
    workforce: WorkforceSystem,
    techMods: TechModifiers,
    climate: ClimateModifiers
  ): { woodAdded: number } {
    const def = BUILDINGS[b.defId];
    if (!def?.isAutomatedTreePlantation) return { woodAdded: 0 };

    const ps = this.ensurePlantationState(b, state);
    const cfg = this.getLevelConfig(b.level);
    ps.maxTreeCap = cfg.maxTrees;

    const theoreticalHourly = this.getTheoreticalHourlyWood(b.level);
    b.theoreticalHourlyRate = theoreticalHourly;
    b.realizedOutputTotal ??= 0;
    ps.missingItems = [];

    if (!b.enabled) {
      b.status = 'disabled';
      b.actualHourlyRate = 0;
      ps.lastDeliveredWoodRate = 0;
      b.productionBottleneck = 'Paused by player';
      ps.lastAction = 'idle';
      return { woodAdded: 0 };
    }

    if (def.requiresRoad) {
      const { connectedCluster, bestRoadTier } = roadNet.getCachedRoadAccess(b, chunks);
      if (connectedCluster === 0) {
        b.roadReason = 'No adjacent drivable road';
        b.status = 'no_road';
        b.actualHourlyRate = 0;
        ps.lastDeliveredWoodRate = 0;
        b.productionBottleneck = 'Road: Connect a road along factory entrance';
        ps.lastAction = 'blocked';
        ps.missingItems.push('Road access at factory gate');
        return { woodAdded: 0 };
      }
      if (def.minRoadTier && bestRoadTier < def.minRoadTier) {
        b.roadReason = 'Adjacent road tier too low';
        b.status = 'no_road';
        b.actualHourlyRate = 0;
        ps.lastDeliveredWoodRate = 0;
        b.productionBottleneck = 'Road: Upgrade adjacent road tier';
        ps.lastAction = 'blocked';
        ps.missingItems.push('Higher-tier road connection');
        return { woodAdded: 0 };
      }
      b.roadReason = 'Connected';
    }

    if (def.maxWorkers > 0 && b.assignedWorkers < def.minWorkers) {
      b.status = 'no_workers';
      b.actualHourlyRate = 0;
      ps.lastDeliveredWoodRate = 0;
      b.productionBottleneck = `Workers ${b.assignedWorkers}/${def.minWorkers} min needed`;
      ps.lastAction = 'blocked';
      ps.missingItems.push(`Workers (${b.assignedWorkers}/${cfg.requiredWorkers})`);
      return { woodAdded: 0 };
    }

    if (def.powerDemand && (!b.powerConnected || (b.powerSatisfaction ?? 0) <= 0)) {
      b.status = 'no_power';
      b.actualHourlyRate = 0;
      ps.lastDeliveredWoodRate = 0;
      b.productionBottleneck = 'Power: Connect building to power grid';
      ps.lastAction = 'blocked';
      ps.missingItems.push('Electricity supply');
      return { woodAdded: 0 };
    }

    if (def.waterDemand && (!b.waterConnected || (b.waterSatisfaction ?? 0) <= 0)) {
      b.status = 'no_water';
      b.actualHourlyRate = 0;
      ps.lastDeliveredWoodRate = 0;
      b.productionBottleneck = 'Water: Connect building to piped water';
      ps.lastAction = 'blocked';
      ps.missingItems.push('Piped water connection');
      return { woodAdded: 0 };
    }

    const workerEff = workforce.getWorkerEfficiency(b, state, techMods.workerNeedReduction);
    if (workerEff <= 0) {
      b.status = 'no_workers';
      b.actualHourlyRate = 0;
      ps.lastDeliveredWoodRate = 0;
      b.productionBottleneck = `Workers ${b.assignedWorkers}/${def.minWorkers} min needed`;
      ps.lastAction = 'blocked';
      ps.missingItems.push('Assigned workers');
      return { woodAdded: 0 };
    }

    const nurseryEff = this.getDeptEfficiency(ps, 'nursery');
    const planterEff = this.getDeptEfficiency(ps, 'planter');
    const watererEff = this.getDeptEfficiency(ps, 'waterer');
    const operatorEff = this.getDeptEfficiency(ps, 'operator');
    const transporterEff = this.getDeptEfficiency(ps, 'transporter');
    const supervisorEff = this.getDeptEfficiency(ps, 'supervisor');
    const supervisorFactor = 0.65 + 0.35 * supervisorEff;

    for (const d of ps.departments) {
      if (d.assigned < d.required) {
        ps.missingItems.push(`${d.label}: ${d.assigned}/${d.required}`);
      }
    }

    const roadMult = roadNet.getBuildingLogisticsMultiplier(b, state, chunks);
    const adjBonus = ProductionSystem.getBuildingAdjacencyBonus(b, state, chunks);
    const tileZoneId = chunks.getTileZone(b.gx, b.gy);
    const districtCov = DistrictServiceSystem.getBuildingCoverage(b, state, tileZoneId);
    const powerSat = def.powerDemand ? (b.powerSatisfaction ?? 0) : 1;
    const waterSat = def.waterDemand ? (b.waterSatisfaction ?? 0) : 1;

    // 1. Update water & plantation maintenance levels
    const treeRatio = ps.activeTrees / Math.max(1, cfg.maxTrees);
    const moistureDrain = (0.35 + treeRatio * 0.95) * Math.max(0.7, climate.waterDemandMult);
    const weatherRainBonus = state.weather === 'rain' ? 0.8 : state.weather === 'storm' ? 1.1 : 0;
    const irrigationSupply = waterSat * watererEff * supervisorFactor * 1.9 + weatherRainBonus;
    ps.waterLevel = Number(
      Math.max(0, Math.min(100, ps.waterLevel - moistureDrain + irrigationSupply)).toFixed(1)
    );

    const maintenanceWear = 0.25 + treeRatio * 0.35;
    const maintenanceCare = (0.65 * watererEff + 0.35 * supervisorEff) * 0.95;
    ps.maintenanceLevel = Number(
      Math.max(10, Math.min(100, ps.maintenanceLevel - maintenanceWear + maintenanceCare)).toFixed(1)
    );
    ps.waterTickTimer = (ps.waterTickTimer + 1) % 60;

    if (ps.waterLevel < 45) {
      ps.missingItems.push(`Low irrigation (${Math.round(ps.waterLevel)}%)`);
    }
    if (ps.maintenanceLevel < 55) {
      ps.missingItems.push(`Low maintenance (${Math.round(ps.maintenanceLevel)}%)`);
    }

    const waterGrowthMult = Math.max(0.2, Math.min(1.12, ps.waterLevel / 72));
    const maintGrowthMult = Math.max(0.35, Math.min(1.08, ps.maintenanceLevel / 75));

    let policyGrowthMult = 1.0;
    if (state.activePolicies?.includes('double_shift')) policyGrowthMult *= 1.15;
    if (state.activePolicies?.includes('timber_stewards')) policyGrowthMult *= 1.35;
    if (state.activePolicies?.includes('green_charter')) policyGrowthMult *= 1.2;

    if ((state.resources.tools ?? 0) >= 1 && state.tick % 45 === 0 && b.id % 3 === 0) {
      state.resources.tools = Math.max(0, state.resources.tools - 0.5);
    }

    const growthSpeedMult =
      Math.max(0.35, powerSat) *
      waterGrowthMult *
      maintGrowthMult *
      techMods.prodSpeedMult *
      adjBonus.multiplier *
      districtCov.prodBonusMult *
      policyGrowthMult *
      Math.max(0.7, Math.min(1.3, climate.farmMult));

    // 2. Nursery prepares seedlings inside the facility
    const nurseryRate = (0.35 + cfg.harvesterCount * 0.28) * nurseryEff * supervisorFactor * Math.max(0.4, waterSat);
    if (ps.nurserySeedlings < ps.nurseryCapacity) {
      ps.nurserySeedlings = Number(Math.min(ps.nurseryCapacity, ps.nurserySeedlings + nurseryRate).toFixed(2));
    }

    // 3. Validate tile ownership inside 20x50 perimeter & advance 4-stage tree growth
    const offsets = this.getSlotOffsets(b.rotation === 1 ? 1 : 0);
    const progressStep = (100 / cfg.growSeconds) * growthSpeedMult;
    let activeTrees = 0;

    for (let i = 0; i < PLANTATION_TOTAL_SLOTS; i++) {
      const off = offsets[i];
      const gx = b.gx + off.dx;
      const gy = b.gy + off.dy;
      const chunk = chunks.getLoadedChunkForGrid(gx, gy) ?? chunks.getTile(gx, gy).chunk;
      const idx = localTileIndex(gx, gy);
      const ownedUnlocked =
        (chunk.flags[idx] & TileFlag.Unlocked) !== 0 && chunk.buildingRef[idx] === b.id;

      if (!ownedUnlocked) {
        ps.stages[i] = 0;
        ps.progress[i] = 0;
        continue;
      }

      const stage = ps.stages[i];
      if (stage > 0) {
        if (stage < 4) {
          const nextProg = Math.min(100, ps.progress[i] + progressStep);
          ps.progress[i] = nextProg;
          if (nextProg >= 100) {
            ps.stages[i] = 4; // Mature
          } else if (nextProg >= 55) {
            ps.stages[i] = 3; // Developing
          } else if (nextProg >= 25) {
            ps.stages[i] = 2; // Young
          } else {
            ps.stages[i] = 1; // Seedling
          }
        }
        activeTrees++;
      }
    }

    // 4. Planters plant prepared seedlings into empty unlocked plantation plots
    let plantedThisTick = 0;
    const maxPlantBudget = Math.max(0, Math.floor(2.2 * planterEff * supervisorFactor));
    const claimedForCut = new Set<number>(
      ps.harvesters.map((h) => h.targetSlot).filter((s): s is number => s !== null)
    );
    if (maxPlantBudget > 0 && ps.nurserySeedlings >= 1 && activeTrees < cfg.maxTrees) {
      for (let i = 0; i < PLANTATION_TOTAL_SLOTS && activeTrees < cfg.maxTrees && plantedThisTick < maxPlantBudget && ps.nurserySeedlings >= 1; i++) {
        if (ps.stages[i] !== 0 || claimedForCut.has(i)) continue;
        const off = offsets[i];
        const gx = b.gx + off.dx;
        const gy = b.gy + off.dy;
        const chunk = chunks.getLoadedChunkForGrid(gx, gy) ?? chunks.getTile(gx, gy).chunk;
        const idx = localTileIndex(gx, gy);
        if ((chunk.flags[idx] & TileFlag.Unlocked) === 0 || chunk.buildingRef[idx] !== b.id) {
          continue;
        }
        ps.stages[i] = 1;
        ps.progress[i] = 1;
        ps.nurserySeedlings = Number((ps.nurserySeedlings - 1).toFixed(2));
        activeTrees++;
        plantedThisTick++;
      }
    }
    if (plantedThisTick > 0) {
      ps.plantedTotal += plantedThisTick;
    }

    // 5. Internal Factory Timber Storage & Protected Reserve Distribution
    // All harvested wood MUST enter ps.timberYardStored first.
    // The factory retains up to reservedWoodTarget (default 20,000); ONLY surplus above reserve
    // can be distributed to world storage / Trade House. If inventory drops below reserveTarget,
    // new deliveries replenish the reserve first before any surplus leaves.
    const reserveTarget = Math.max(
      0,
      Math.min(ps.timberYardCapacity, ps.reservedWoodTarget ?? cfg.defaultReserveWood)
    );
    const surplusAvailable = Math.max(0, ps.timberYardStored - reserveTarget);

    let woodAddedThisTick = 0;
    const maxTransferPerSec =
      ((cfg.woodPerTree * cfg.harvesterCount) / cfg.cutSeconds) *
      1.6 *
      transporterEff *
      roadMult *
      supervisorFactor;

    const testRoute = ResourceSystem.getRoutingBreakdown(state, 'wood', 1);
    const cityStorageFull = testRoute.toOrdinary + testRoute.toTradeHouse <= 1e-6;

    if (surplusAvailable > 0.001 && maxTransferPerSec > 0 && !cityStorageFull) {
      const batch = Math.min(surplusAvailable, maxTransferPerSec);
      const routed = ResourceSystem.routeProducedOutput(state, 'wood', batch);
      const added = routed.totalAdded;
      if (added > 1e-6) {
        // Strictly preserve protected reserve
        ps.timberYardStored = Number(Math.max(reserveTarget, ps.timberYardStored - added).toFixed(2));
        woodAddedThisTick = Number(added.toFixed(2));
        ps.woodSuppliedTotal = Number(((ps.woodSuppliedTotal ?? 0) + woodAddedThisTick).toFixed(2));
        b.realizedOutputTotal = Number(((b.realizedOutputTotal ?? 0) + woodAddedThisTick).toFixed(1));
      }
    }

    this.recountTreeStages(ps);
    ps.woodInTransit = this.computeWoodInTransit(ps);

    const yardFull = ps.timberYardStored >= ps.timberYardCapacity - 0.5;
    if (yardFull && (cityStorageFull || transporterEff <= 0 || surplusAvailable <= 0.01)) {
      b.status = 'storage_full';
      b.actualHourlyRate = 0;
      ps.lastDeliveredWoodRate = 0;
      b.productionBottleneck =
        transporterEff <= 0
          ? 'Factory storage full — assign Timber Transport workers'
          : surplusAvailable <= 0.01
            ? 'Factory storage at reserve cap'
            : 'Factory storage & City Wood storage full';
      ps.lastAction = 'idle';
      ps.missingItems.push('City Wood storage space');
      return { woodAdded: woodAddedThisTick };
    }

    b.status = 'active';
    const mods = this.computeHarvesterModifiers(b, ps, state);
    const effectiveGrowthRate = (cfg.maxTrees / cfg.growSeconds) * growthSpeedMult;
    const effectiveCutRate =
      operatorEff > 0
        ? cfg.harvesterCount / (cfg.cutSeconds / Math.max(0.05, mods.cuttingSpeedMult) + 2.0)
        : 0;
    const expectedWoodPerSec = Math.min(effectiveGrowthRate, effectiveCutRate) * cfg.woodPerTree * mods.yieldMult;
    const smoothedRate = Number((expectedWoodPerSec * 12.5).toFixed(1));
    b.actualHourlyRate = smoothedRate;
    ps.lastDeliveredWoodRate =
      woodAddedThisTick > 0
        ? Number((woodAddedThisTick * 12.5).toFixed(1))
        : smoothedRate;
    b.prodProgress = Math.min(0.99, ps.activeTrees / Math.max(1, cfg.maxTrees));

    if (ps.beingHarvestedCount > 0) {
      ps.lastAction = 'harvesting';
      b.productionBottleneck = `${ps.currentCuttingActivity} · Yard ${Math.round(ps.timberYardStored).toLocaleString()}/${ps.timberYardCapacity.toLocaleString()}`;
    } else if (woodAddedThisTick > 0) {
      ps.lastAction = 'transporting';
      b.productionBottleneck = `Supplying surplus wood (${Math.round(ps.timberYardStored).toLocaleString()}/${ps.timberYardCapacity.toLocaleString()} stored)`;
    } else if (ps.woodInTransit > 0.1) {
      ps.lastAction = 'transporting';
      b.productionBottleneck = `Loading & hauling ${Math.round(ps.woodInTransit)} wood to factory storage`;
    } else if (plantedThisTick > 0) {
      ps.lastAction = 'planting';
      b.productionBottleneck = `Planting rows (${ps.activeTrees}/${cfg.maxTrees} trees)`;
    } else {
      ps.lastAction = 'growing';
      b.productionBottleneck = `Growing ${ps.activeTrees}/${cfg.maxTrees} trees (${ps.matureCount} mature)`;
    }

    return { woodAdded: woodAddedThisTick };
  }

  public static getFootprintRef(): typeof getBuildingFootprint {
    return getBuildingFootprint;
  }
}
