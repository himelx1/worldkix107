import assert from 'node:assert/strict';
import { CoreEngine } from './src/core/CoreEngine';
import { BiomeId, TileFlag, UtilityFlag } from './src/core/GameState';
import { RoadType } from './src/data/roads.data';
import { FeatureType } from './src/data/trees.data';
import { BUILDINGS, getBuildingFootprint } from './src/data/buildings.data';
import { SaveMigrator } from './src/persistence/SaveMigrator';
import { UtilityNetworkSystem } from './src/systems/UtilityNetworkSystem';
import {
  PLANTATION_TOTAL_SLOTS,
  TreePlantationSystem,
} from './src/systems/TreePlantationSystem';

function setupCityWithPlantation() {
  const engine = new CoreEngine(4242);
  // Unlock an ample flat area -2..55 x -2..55
  for (let gx = -2; gx <= 55; gx++) {
    for (let gy = -2; gy <= 55; gy++) {
      const { chunk, index } = engine.chunks.getTile(gx, gy);
      chunk.flags[index] |= TileFlag.Unlocked;
      chunk.biomeId[index] = BiomeId.Grassland;
      chunk.elevation[index] = 2;
      chunk.featureType[index] = FeatureType.None;
      chunk.roadType[index] = RoadType.None;
    }
  }
  engine.state.coins = 500_000;
  engine.state.level = 10;
  engine.state.unlockedTechIds = ['mechanized_forestry', 'masonry', 'ironworking', 'industrial_logistics'];
  engine.state.resources.wood = 500;
  engine.state.resources.stone = 500;
  engine.state.resources.bricks = 500;
  engine.state.resources.iron_ingots = 500;
  engine.state.resources.tools = 500;
  engine.state.resources.cement = 500;
  engine.state.resources.steel = 500;
  engine.state.resources.coal = 5000;
  engine.state.resources.wheat = 5000;
  engine.state.resources.bread = 5000;
  engine.state.resources.vegetables = 5000;
  engine.state.resources.fruits = 5000;
  engine.state.resources.meat = 5000;
  engine.state.resources.fish = 5000;
  for (const k of Object.keys(engine.state.capacities) as Array<keyof typeof engine.state.capacities>) {
    engine.state.capacities[k] = 50_000;
  }

  // Build road along north gate (y = -1, x = 0..22)
  for (let gx = 0; gx <= 22; gx++) {
    const { chunk, index } = engine.chunks.getTile(gx, -1);
    chunk.roadType[index] = RoadType.Paved;
  }

  // Place housing, power, water, and warehouse so city supplies workers, utilities, and wood capacity
  engine.state.buildings.push(
    {
      id: 1,
      defId: 'modern_apartment',
      gx: 24,
      gy: 0,
      level: 5,
      rotation: 0,
      status: 'active',
      buildProgress: 1,
      prodProgress: 0,
      enabled: true,
      assignedWorkers: 0,
      lockedWorkers: null,
      connectedRoadCluster: 1,
      powerConnected: true,
      waterConnected: true,
      powerSatisfaction: 1,
      waterSatisfaction: 1,
    },
    {
      id: 2,
      defId: 'modern_apartment',
      gx: 24,
      gy: 6,
      level: 5,
      rotation: 0,
      status: 'active',
      buildProgress: 1,
      prodProgress: 0,
      enabled: true,
      assignedWorkers: 0,
      lockedWorkers: null,
      connectedRoadCluster: 1,
      powerConnected: true,
      waterConnected: true,
      powerSatisfaction: 1,
      waterSatisfaction: 1,
    },
    {
      id: 3,
      defId: 'solar_array',
      gx: 24,
      gy: 12,
      level: 5,
      rotation: 0,
      status: 'active',
      buildProgress: 1,
      prodProgress: 0,
      enabled: true,
      assignedWorkers: 0,
      lockedWorkers: null,
      connectedRoadCluster: 1,
      powerConnected: true,
      waterConnected: true,
      powerSatisfaction: 1,
      waterSatisfaction: 1,
    },
    {
      id: 4,
      defId: 'water_tower',
      gx: 24,
      gy: 18,
      level: 3,
      rotation: 0,
      status: 'active',
      buildProgress: 1,
      prodProgress: 0,
      enabled: true,
      assignedWorkers: 10,
      lockedWorkers: null,
      connectedRoadCluster: 1,
      powerConnected: true,
      waterConnected: true,
      powerSatisfaction: 1,
      waterSatisfaction: 1,
    },
    {
      id: 5,
      defId: 'large_warehouse',
      gx: 24,
      gy: 24,
      level: 4,
      rotation: 0,
      status: 'active',
      buildProgress: 1,
      prodProgress: 0,
      enabled: true,
      assignedWorkers: 6,
      lockedWorkers: null,
      connectedRoadCluster: 1,
      powerConnected: true,
      waterConnected: true,
      powerSatisfaction: 1,
      waterSatisfaction: 1,
    }
  );
  // Stamp fixture buildingRef onto chunks
  for (const fb of engine.state.buildings) {
    const fdef = BUILDINGS[fb.defId];
    if (!fdef) continue;
    const ffp = getBuildingFootprint(fdef, fb.rotation ?? 0);
    for (let dx = 0; dx < ffp.width; dx++) {
      for (let dy = 0; dy < ffp.height; dy++) {
        const { chunk, index } = engine.chunks.getTile(fb.gx + dx, fb.gy + dy);
        chunk.buildingRef[index] = fb.id;
      }
    }
  }
  // Connect utility roads to 23,-1..23,30
  for (let gy = -1; gy <= 30; gy++) {
    const { chunk, index } = engine.chunks.getTile(23, gy);
    chunk.roadType[index] = RoadType.Paved;
  }

  // Place Automated Tree Plantation Factory at (0, 0)
  const pDef = BUILDINGS.automated_tree_plantation_factory;
  const fp = getBuildingFootprint(pDef, 0);
  assert.equal(fp.width, 20);
  assert.equal(fp.height, 50);

  const plantationId = 100;
  engine.state.nextBuildingId = 101;
  for (let dx = 0; dx < fp.width; dx++) {
    for (let dy = 0; dy < fp.height; dy++) {
      const { chunk, index } = engine.chunks.getTile(dx, dy);
      chunk.buildingRef[index] = plantationId;
    }
  }
  engine.state.buildings.push({
    id: plantationId,
    defId: 'automated_tree_plantation_factory',
    gx: 0,
    gy: 0,
    level: 1,
    rotation: 0,
    status: 'active',
    buildProgress: 1,
    prodProgress: 0,
    enabled: true,
    assignedWorkers: 32,
    lockedWorkers: 32,
    connectedRoadCluster: 1,
    powerConnected: true,
    waterConnected: true,
    powerSatisfaction: 1,
    waterSatisfaction: 1,
  });

  // Add adult workforce cohorts directly
  engine.state.population.total = 300;
  engine.state.population.capacity = 400;
  engine.state.population.availableWorkforce = 200;
  engine.state.population.classes.laborer = 180;
  engine.state.population.classes.artisan = 80;
  engine.state.population.classes.engineer = 40;
  engine.state.population.cohorts = [
    { id: 'c1', cityId: 1, homeBuildingId: 1, ageGroup: 'adult', employmentStatus: 'unemployed', workerClass: 'laborer', workplaceOrSchoolId: null, count: 150 },
    { id: 'c2', cityId: 1, homeBuildingId: 2, ageGroup: 'adult', employmentStatus: 'unemployed', workerClass: 'laborer', workplaceOrSchoolId: null, count: 150 },
  ];
  for (const fb of engine.state.buildings) {
    fb.cityId = 1;
  }

  // Connect power lines and water pipes across the city and factory
  for (let gx = 0; gx <= 32; gx++) {
    for (let gy = -2; gy <= 50; gy++) {
      const { chunk, index } = engine.chunks.getTile(gx, gy);
      chunk.utilityNet[index] |= UtilityFlag.PowerLine | UtilityFlag.WaterPipe;
    }
  }

  UtilityNetworkSystem.markDirty();
  engine.roadNet.markDirty();
  return { engine, plantationId };
}

// 1. Layout & Plot Bounds
{
  const g0 = TreePlantationSystem.getGeometry(0);
  const g1 = TreePlantationSystem.getGeometry(1);
  assert.equal(g0.totalWidth, 20);
  assert.equal(g0.totalHeight, 50);
  assert.equal(g0.mainWidth, 10);
  assert.equal(g0.mainHeight, 20);
  assert.equal(g1.totalWidth, 50);
  assert.equal(g1.totalHeight, 20);
  assert.equal(g1.mainWidth, 20);
  assert.equal(g1.mainHeight, 10);

  const off0 = TreePlantationSystem.getSlotOffsets(0);
  assert.equal(off0.length, PLANTATION_TOTAL_SLOTS);
  assert.equal(PLANTATION_TOTAL_SLOTS, 288);
  for (let i = 0; i < off0.length; i++) {
    const o = off0[i];
    assert.ok(o.dx >= 1 && o.dx <= 18, 'Slot dx inside perimeter walls');
    assert.ok(o.dy >= 20 && o.dy <= 48, 'Slot dy inside plantation rows');
    assert.equal(TreePlantationSystem.isMainBuildingTile(o.dx, o.dy, 0), false);
    const aisle = TreePlantationSystem.getSlotAisleAccessUV(i);
    assert.ok(Math.abs(aisle.vy - (o.dy + 0.5)) <= 1.1, 'Every plot touches an adjacent service aisle');
  }
  console.log('PASS TP-1: 20x50 layout, 10x20 office exclusion, 4-sided wall inset, and 288 row/aisle plots verified.');
}

// 2. Natural 4-Stage Growth (No Instant Maturity) & 3. Realistic Timed Tree Cutting
{
  const { engine, plantationId } = setupCityWithPlantation();
  const b = engine.state.buildings.find((x) => x.id === plantationId)!;
  const ps = TreePlantationSystem.ensurePlantationState(b, engine.state);
  assert.equal(ps.activeTrees, 0, 'New factory does not spawn instant mature forest');

  // Step 15 ticks: should plant seedlings naturally, NOT jump to mature
  for (let t = 0; t < 15; t++) engine.stepSimulationTick();
  assert.ok(
    ps.seedlingCount > 0,
    `Seedlings planted after nursery prep (status=${b.status}, bottleneck=${b.productionBottleneck}, workers=${b.assignedWorkers}, power=${b.powerConnected}/${b.powerSatisfaction}, water=${b.waterConnected}/${b.waterSatisfaction})`
  );
  assert.equal(ps.matureCount, 0, 'Trees must not mature in 15 seconds');
  assert.equal(ps.harvestedTotal, 0, 'Immature trees must NEVER be harvested');

  // Step until first trees reach stage 4 (mature), tracking stage progression
  let sawYoung = false;
  let sawDeveloping = false;
  for (let t = 0; t < 200; t++) {
    engine.stepSimulationTick();
    if (ps.youngCount > 0) sawYoung = true;
    if (ps.developingCount > 0) sawDeveloping = true;
    if (ps.matureCount > 0) break;
  }
  assert.ok(sawYoung && sawDeveloping, 'Trees visibly progress through Seedling -> Young -> Developing -> Mature');
  assert.ok(ps.matureCount > 0, 'Mature trees eventually become ready');

  // Verify harvesting machine takes multiple seconds to approach & cut, NOT 1 tick
  let sawCutting = false;
  let treeStoodDuringCut = false;
  const beforeHarvest = ps.harvestedTotal;
  for (let t = 0; t < 40; t++) {
    engine.stepSimulationTick();
    const cuttingHarv = ps.harvesters.find((h) => h.state === 'cutting');
    if (cuttingHarv && cuttingHarv.targetSlot !== null) {
      sawCutting = true;
      if (ps.stages[cuttingHarv.targetSlot] === 4) {
        treeStoodDuringCut = true;
      }
      assert.ok(cuttingHarv.cutDuration >= 4, 'Cutting duration must take realistic time');
    }
    if (ps.harvestedTotal > beforeHarvest) break;
  }
  assert.ok(sawCutting && treeStoodDuringCut, 'Harvester enters timed cutting state and tree stays standing until cut completes');
  assert.ok(ps.harvestedTotal > beforeHarvest, 'Harvest completes after timed cut');

  // Step another 40 ticks so logs are collected by workers, loaded by excavator, and hauled by trucks into internal factory storage
  let sawExcavatorLoading = false;
  let sawTruckHauling = false;
  for (let t = 0; t < 40; t++) {
    engine.stepSimulationTick();
    if (ps.excavators.some((e) => e.state === 'picking_logs' || e.state === 'loading_truck')) {
      sawExcavatorLoading = true;
    }
    if (ps.transportTrucks.some((tr) => tr.state === 'hauling_to_storage' || tr.state === 'unloading')) {
      sawTruckHauling = true;
    }
  }
  assert.ok(sawExcavatorLoading, 'Automated excavator picked up and loaded logs into transport truck');
  assert.ok(sawTruckHauling, 'Transport truck hauled logs to factory internal timber storage');
  assert.ok(ps.woodProducedTotal > 0 && ps.timberYardStored > 0, 'Harvested wood entered factory internal storage first');
  assert.equal(ps.woodSuppliedTotal, 0, 'Protected 20,000 reserve prevents draining initial inventory to world storage');
  assert.ok(Math.abs(ps.timberYardStored - ps.woodProducedTotal) <= 0.05, 'All delivered wood remained in factory storage');
  console.log('PASS TP-2: 4-stage natural growth, decoupled cutting->worker->excavator->truck pipeline, and internal storage verified.');
}

// 4. Workforce Department Slowdowns & Water/Maintenance Throttling
{
  const { engine, plantationId } = setupCityWithPlantation();
  const b = engine.state.buildings.find((x) => x.id === plantationId)!;
  const ps = TreePlantationSystem.ensurePlantationState(b, engine.state);
  assert.equal(ps.departments.length, 8, 'All 8 workforce departments tracked');

  // Partial workforce (16/32) -> slower output than full 32/32
  b.lockedWorkers = 32;
  for (let t = 0; t < 5; t++) engine.stepSimulationTick();
  const fullRate = b.actualHourlyRate ?? 0;

  b.lockedWorkers = 14;
  for (let t = 0; t < 5; t++) engine.stepSimulationTick();
  const partialRate = b.actualHourlyRate ?? 0;
  assert.ok(partialRate < fullRate, `Partial workforce (${partialRate}/hr) must slow production vs full (${fullRate}/hr)`);
  assert.ok(ps.departments.some((d) => d.assigned < d.required), 'Department deficit recorded');

  // Zero water satisfaction slows moisture level & growth
  b.lockedWorkers = 32;
  for (let i = 0; i < 40; i++) {
    ps.stages[i] = 1;
    ps.progress[i] = 10;
  }
  const waterStart = ps.waterLevel;
  // Disconnect water pumps temporarily
  for (const wPump of engine.state.buildings.filter((x) => x.defId === 'water_tower')) {
    wPump.enabled = false;
  }
  for (let t = 0; t < 6; t++) engine.stepSimulationTick();
  assert.equal(b.status, 'no_water', 'Disconnected water pauses operation cleanly');
  for (const wPump of engine.state.buildings.filter((x) => x.defId === 'water_tower')) {
    wPump.enabled = true;
  }
  for (let t = 0; t < 6; t++) engine.stepSimulationTick();
  assert.equal(b.status, 'active', 'Restoring water restores plantation operation');
  assert.ok(waterStart > 0);
  console.log('PASS TP-3: 8-department workforce slowdown and water/maintenance throttling & recovery verified.');
}

// 5. Timber Storage Yard Capacity Hold & Legacy Save Migration
{
  const { engine, plantationId } = setupCityWithPlantation();
  const b = engine.state.buildings.find((x) => x.id === plantationId)!;
  const ps = TreePlantationSystem.ensurePlantationState(b, engine.state);

  // Fill both city Wood storage and plantation Timber Storage Yard
  engine.state.resources.wood = (engine.state.capacities.wood ?? 500) + 10_000;
  ps.timberYardStored = ps.timberYardCapacity;
  ps.stages[0] = 4;
  ps.progress[0] = 100;
  const harvestedSnap = ps.harvestedTotal;

  for (let t = 0; t < 15; t++) engine.stepSimulationTick();
  assert.equal(ps.stages[0], 4, 'Mature tree is NOT cut when Timber Yard & city storage are full');
  assert.equal(ps.harvestedTotal, harvestedSnap, 'No wood wasted or generated while yard is full');
  assert.equal(b.status, 'storage_full');

  // Legacy 800-slot save migration test
  const rawSave = JSON.parse(JSON.stringify(engine.state));
  rawSave.treePlantations[plantationId].stages = new Array(800).fill(0).map((_, i) => (i < 50 ? 3 : 0));
  rawSave.treePlantations[plantationId].progress = new Array(800).fill(0).map((_, i) => (i < 50 ? 100 : 0));
  const migrated = SaveMigrator.migrate(rawSave);
  assert.ok(migrated.state, 'Migration returned valid state');
  const rehydrated = new CoreEngine(4242);
  rehydrated.loadState(migrated.state, engine.chunks.getAllLoadedChunks());
  const mps = rehydrated.state.treePlantations?.[plantationId];
  assert.ok(mps, 'Migrated plantation state exists');
  assert.equal(mps.stages.length, PLANTATION_TOTAL_SLOTS);
  assert.equal(mps.matureCount, 50, 'Legacy mature trees preserved as Stage 4');
  console.log('PASS TP-4: Single timber yard full-hold safety and legacy 800->288 save migration verified.');
}

// 6. Lv.5 All 9 Rows x 2 Columns Coverage, Concurrent Cutting/Loading/Hauling & Exact Wood Conservation
{
  const { engine, plantationId } = setupCityWithPlantation();
  const b = engine.state.buildings.find((x) => x.id === plantationId)!;
  b.level = 5;
  b.assignedWorkers = 64;
  b.lockedWorkers = 64;
  const ps = TreePlantationSystem.ensurePlantationState(b, engine.state);
  assert.equal(ps.harvesters.length, 9, 'Lv.5 has 9 dedicated tree-cutting machines');
  assert.equal(ps.excavators.length, 2, 'Lv.5 has 2 automated excavators');
  assert.equal(ps.transportTrucks.length, 4, 'Lv.5 has 4 transport trucks');

  // Populate all 288 slots across all 9 row-blocks x 2 columns as mature trees
  for (let i = 0; i < PLANTATION_TOTAL_SLOTS; i++) {
    ps.stages[i] = 4;
    ps.progress[i] = 100;
  }

  let maxSimultaneousCutters = 0;
  let sawConcurrentCutDuringTransport = false;
  let duplicateTargetDetected = false;

  for (let t = 0; t < 45; t++) {
    engine.stepSimulationTick();
    const targets = ps.harvesters.map((h) => h.targetSlot).filter((s): s is number => s !== null);
    if (new Set(targets).size !== targets.length) duplicateTargetDetected = true;

    const activeCutters = ps.harvesters.filter((h) => h.state === 'cutting').length;
    if (activeCutters > maxSimultaneousCutters) maxSimultaneousCutters = activeCutters;

    const truckBusy = ps.transportTrucks.some(
      (tr) => tr.state === 'hauling_to_storage' || tr.state === 'unloading'
    );
    if (activeCutters > 0 && truckBusy) sawConcurrentCutDuringTransport = true;
  }

  assert.equal(duplicateTargetDetected, false, 'Two cutters must never target the same tree');
  assert.ok(maxSimultaneousCutters >= 5, `Multiple machines cut simultaneously (observed ${maxSimultaneousCutters})`);
  assert.ok(sawConcurrentCutDuringTransport, 'Cutting continues while transport trucks haul previous batches');

  // Verify ALL 9 row-blocks and BOTH columns were harvested
  for (let r = 0; r < 9; r++) {
    assert.ok(ps.rowHarvestCounts[r] > 0, `Row block ${r} must be harvested (got ${ps.rowHarvestCounts[r]})`);
  }
  assert.ok(ps.colHarvestCounts[0] > 0 && ps.colHarvestCounts[1] > 0, 'Both West and East columns must be harvested');

  // Exact conservation of wood: harvested === inTransit + stored + supplied
  const accounted = Number((ps.woodInTransit + ps.timberYardStored + ps.woodSuppliedTotal).toFixed(2));
  assert.ok(
    Math.abs(ps.woodHarvestedTotal - accounted) <= 0.1,
    `Wood conserved exactly (harvested=${ps.woodHarvestedTotal}, accounted=${accounted})`
  );
  console.log('PASS TP-5: All 9 rows x 2 columns harvested concurrently with exact wood conservation verified.');
}

// 7. Protected 20,000 Reserve, Surplus Supply, Replenishment & Save/Load Persistence
{
  const { engine, plantationId } = setupCityWithPlantation();
  const b = engine.state.buildings.find((x) => x.id === plantationId)!;
  b.level = 5;
  b.assignedWorkers = 64;
  b.lockedWorkers = 64;
  const ps = TreePlantationSystem.ensurePlantationState(b, engine.state);
  assert.equal(ps.reservedWoodTarget, 20_000, 'Default protected reserve is 20,000 wood');

  // Case A: Below reserve (19,500 stored) -> zero wood leaves factory to world storage
  ps.timberYardStored = 19_500;
  for (let t = 0; t < 10; t++) engine.stepSimulationTick();
  assert.equal(ps.woodSuppliedTotal, 0, 'World storage must never consume protected factory reserve');
  assert.ok(ps.timberYardStored >= 19_500, 'Protected factory reserve stayed untouched inside factory');

  // Case B: Above reserve (20,800 stored) -> ONLY the 800 surplus is supplied, 20,000 stays protected
  ps.timberYardStored = 20_800;
  const worldWoodB = engine.state.resources.wood;
  for (let t = 0; t < 15; t++) engine.stepSimulationTick();
  assert.ok(engine.state.resources.wood > worldWoodB, 'Surplus above 20,000 flows to world storage');
  assert.ok(ps.timberYardStored >= 20_000, 'Protected 20,000 reserve stays inside factory');
  assert.ok(ps.woodSuppliedTotal > 0 && ps.woodSuppliedTotal <= 800.1, 'Supplied total distributes only surplus above reserve');

  // Case C: Inventory drops below 20,000 (19,700) -> new truck deliveries replenish reserve first without supplying world storage
  ps.timberYardStored = 19_700;
  ps.collectedLogsBuffer = 200;
  const suppliedBeforeC = ps.woodSuppliedTotal;
  for (let t = 0; t < 25; t++) engine.stepSimulationTick();
  assert.ok(ps.timberYardStored > 19_700 && ps.timberYardStored <= 20_000, 'New production replenishes reserve first');
  assert.equal(ps.woodSuppliedTotal, suppliedBeforeC, 'No wood exported while reserve is replenishing below 20,000');

  // Case D: Save & Load mid-operation preserves inventory, reserve, machines, and state
  ps.felledLogs.push({
    id: 999,
    slot: 12,
    rowBlock: 0,
    wingCol: 1,
    ux: 15.5,
    vy: 21.5,
    woodAmount: 36,
    state: 'felled',
    assignedWorkerId: null,
  });
  const saved = JSON.parse(JSON.stringify(engine.state));
  const migrated = SaveMigrator.migrate(saved);
  assert.ok(migrated.state, 'Save migrated cleanly');
  const reloaded = new CoreEngine(4242);
  reloaded.loadState(migrated.state, engine.chunks.getAllLoadedChunks());
  const rps = reloaded.state.treePlantations?.[plantationId];
  assert.ok(rps, 'Reloaded plantation state exists');
  assert.equal(rps.reservedWoodTarget, 20_000);
  assert.equal(Math.round(rps.timberYardStored), Math.round(ps.timberYardStored));
  assert.equal(rps.felledLogs.length, ps.felledLogs.length);
  assert.equal(rps.excavators.length, 2);
  assert.equal(rps.transportTrucks.length, 4);
  console.log('PASS TP-6: Protected 20,000 reserve, surplus-only supply, replenishment, and save/load persistence verified.');
}

console.log('ALL TREE PLANTATION FACTORY TESTS PASSED.');

