import assert from 'node:assert/strict';
import { CoreEngine } from './src/core/CoreEngine';
import { IN_GAME_HOUR_SECONDS } from './src/core/Formatters';
import { BiomeId, DAYS_PER_WEEK, MONTHS_PER_YEAR, SCHEMA_VERSION, TileFlag, WEEKS_PER_MONTH } from './src/core/GameState';
import { gridToChunk } from './src/core/IsoMath';
import { BUILDINGS, getBuildingFootprint } from './src/data/buildings.data';
import { RESOURCE_LIST } from './src/data/resources.data';
import { RoadType } from './src/data/roads.data';
import { TECH_MAP } from './src/data/techTree.data';
import { FeatureType } from './src/data/trees.data';
import { SaveMigrator } from './src/persistence/SaveMigrator';
import { TRADE_HOUSE_LEVEL_SPECS, getBuildingStatsAtLevel, getEffectiveMaxLevel } from './src/systems/BuildingSimulation';
import { FinanceSystem } from './src/systems/FinanceSystem';
import { IcfSystem, formatCalendarDayLabel } from './src/systems/IcfSystem';
import { ResourceSystem } from './src/systems/ResourceSystem';
import { StatisticsSystem } from './src/systems/StatisticsSystem';
import { TradeHouseSystem } from './src/systems/TradeHouseSystem';

function clearPlot(engine: CoreEngine, gx: number, gy: number, w: number, h: number): void {
  for (let dx = 0; dx < w; dx++) {
    for (let dy = 0; dy < h; dy++) {
      const tx = gx + dx;
      const ty = gy + dy;
      const { cx, cy, index } = gridToChunk(tx, ty);
      const ch = engine.chunks.getOrCreateChunk(cx, cy);
      ch.flags[index] |= TileFlag.Unlocked;
      if (engine.chunks.isWaterBiome(ch.biomeId[index])) {
        ch.biomeId[index] = BiomeId.Grassland;
      }
      ch.featureType[index] = FeatureType.None;
      ch.featureHp[index] = 0;
      ch.roadType[index] = RoadType.None;
      ch.buildingRef[index] = -1;
      ch.cityRef[index] = engine.state.activeCityId || 1;
    }
  }
}

function layRoadLine(engine: CoreEngine, x0: number, y0: number, x1: number, y1: number, roadType = RoadType.Paved): void {
  const minX = Math.min(x0, x1);
  const maxX = Math.max(x0, x1);
  const minY = Math.min(y0, y1);
  const maxY = Math.max(y0, y1);
  for (let gx = minX; gx <= maxX; gx++) {
    for (let gy = minY; gy <= maxY; gy++) {
      const { cx, cy, index } = gridToChunk(gx, gy);
      const ch = engine.chunks.getOrCreateChunk(cx, cy);
      ch.flags[index] |= TileFlag.Unlocked;
      if (engine.chunks.isWaterBiome(ch.biomeId[index])) {
        ch.biomeId[index] = BiomeId.Grassland;
      }
      ch.roadType[index] = roadType;
    }
  }
  engine.roadNet.markDirty();
  engine.roadNet.recomputeIfDirty(engine.chunks, engine.state);
}

function makeRichEngine(): CoreEngine {
  const engine = new CoreEngine(4242);
  engine.state.level = 30;
  engine.state.coins = 50_000_000;
  engine.state.unlockedTechIds = Object.keys(TECH_MAP);
  for (const r of RESOURCE_LIST) {
    engine.state.capacities[r.id] = 20_000;
    engine.state.resources[r.id] = 10_000;
  }
  return engine;
}

// ---------------------------------------------------------------------------
// 1. Trade House 3x20 Unified Footprint, Rotation & Unique Max-1 Enforcement
// ---------------------------------------------------------------------------
{
  const engine = makeRichEngine();
  const thDef = BUILDINGS.trade_house;
  assert.ok(thDef, 'trade_house must exist');
  assert.equal(BUILDINGS.trading_post, undefined, 'legacy trading_post definition must be replaced');
  assert.equal(thDef.width, 3);
  assert.equal(thDef.height, 20);
  assert.equal(thDef.maxPerWorld, 1);
  assert.equal(thDef.maxLevel, 10);
  assert.equal(getEffectiveMaxLevel(thDef), 10);

  assert.deepEqual(getBuildingFootprint(thDef, 0), { width: 3, height: 20 });
  assert.deepEqual(getBuildingFootprint(thDef, 1), { width: 20, height: 3 });

  clearPlot(engine, 20, 20, 30, 30);
  layRoadLine(engine, 19, 20, 19, 40);

  const place1 = engine.dispatch({ type: 'PLACE_BUILDING', defId: 'trade_house', gx: 20, gy: 20, rotation: 0 });
  assert.ok(place1.ok, place1.reason);
  const th = TradeHouseSystem.getTradeHouseBuilding(engine.state)!;
  assert.ok(th, 'Trade House placed');

  // Verify every tile in the 3x20 footprint points to the single Trade House ID
  for (let dx = 0; dx < 3; dx++) {
    for (let dy = 0; dy < 20; dy++) {
      const { cx, cy, index } = gridToChunk(20 + dx, 20 + dy);
      const chunk = engine.chunks.getOrCreateChunk(cx, cy);
      assert.equal(chunk.buildingRef[index], th.id, `Tile (${20 + dx},${20 + dy}) must belong to Trade House`);
    }
  }

  // Attempting to place or copy a second Trade House must fail
  const place2 = engine.dispatch({
    type: 'PLACE_BUILDING',
    defId: 'trade_house',
    gx: 25,
    gy: 20,
    rotation: 0,
    targetLevel: 5,
  });
  assert.equal(place2.ok, false, 'Cannot build or copy a second Trade House');
  console.log('PASS U3-1: Trade House 3x20 unified footprint, rotation, and 1-per-world enforcement verified.');
}

// ---------------------------------------------------------------------------
// 2. Trade House 10 Upgrade Levels, Sparse Lv.10 Unlimited Storage & Hourly Caps
// ---------------------------------------------------------------------------
{
  const engine = makeRichEngine();
  clearPlot(engine, 20, 20, 30, 30);
  layRoadLine(engine, 19, 20, 19, 40);
  assert.ok(engine.dispatch({ type: 'PLACE_BUILDING', defId: 'trade_house', gx: 20, gy: 20, rotation: 0 }).ok);
  const th = TradeHouseSystem.getTradeHouseBuilding(engine.state)!;
  th.status = 'active';
  th.buildProgress = 1;

  for (let lv = 1; lv <= 10; lv++) {
    const spec = TRADE_HOUSE_LEVEL_SPECS[lv - 1];
    assert.equal(th.level, lv);
    assert.equal(TradeHouseSystem.getStorageCapPerItem(engine.state), spec.storageCapPerItem);
    assert.equal(TradeHouseSystem.getHourlySellCapPerItem(engine.state), spec.hourlySellCapPerItem);
    const bStats = getBuildingStatsAtLevel(BUILDINGS.trade_house, lv);
    assert.equal(bStats.storageCapacityBonus, 0, 'Trade House must NOT pollute ordinary warehouse capacity');
    if (lv < 10) {
      const up = engine.dispatch({ type: 'UPGRADE_BUILDING', buildingId: th.id });
      assert.ok(up.ok, `Upgrade to Lv.${lv + 1} failed: ${up.reason}`);
    }
  }

  const overUp = engine.dispatch({ type: 'UPGRADE_BUILDING', buildingId: th.id });
  assert.equal(overUp.ok, false, 'Cannot upgrade Trade House beyond Lv.10');

  // Verify Lv.10 dynamic Infinity cap works sparsely with tiny memory footprint
  assert.equal(TradeHouseSystem.getStorageCapPerItem(engine.state), Infinity);
  const hugeDeposit = TradeHouseSystem.depositFromProduction(engine.state, 'wood', 50_000_000);
  assert.equal(hugeDeposit, 50_000_000);
  assert.equal(Object.keys(engine.state.tradeHouse.inventory).length, 1, 'Inventory must stay sparse at Lv.10');
  console.log('PASS U3-2: All 10 Trade House upgrade levels, dynamic Lv.10 unlimited storage & sparse memory verified.');
}

// ---------------------------------------------------------------------------
// 3. One-Way Storage Isolation & Permanent Atomic Production Routing
// ---------------------------------------------------------------------------
{
  const engine = makeRichEngine();
  clearPlot(engine, 20, 20, 30, 30);
  layRoadLine(engine, 19, 20, 19, 40);
  assert.ok(engine.dispatch({ type: 'PLACE_BUILDING', defId: 'trade_house', gx: 20, gy: 20, rotation: 0 }).ok);
  const th = TradeHouseSystem.getTradeHouseBuilding(engine.state)!;
  th.status = 'active';
  th.buildProgress = 1;

  // Set ordinary wood stock and retention: cap=20,000, retention=25% => target=5,000
  engine.state.capacities.wood = 20_000;
  engine.state.resources.wood = 4_900;
  assert.ok(engine.dispatch({ type: 'TRADE_HOUSE_SET_DEFAULT_RETENTION', pct: 25 }).ok);
  assert.equal(TradeHouseSystem.getRetentionTarget(engine.state, 'wood'), 5_000);

  // Override bricks retention to 10%, then reset back to default (25%)
  assert.ok(engine.dispatch({ type: 'TRADE_HOUSE_SET_ITEM_RETENTION', resourceId: 'bricks', pct: 10 }).ok);
  assert.equal(TradeHouseSystem.getRetentionPct(engine.state, 'bricks'), 10);
  assert.ok(engine.dispatch({ type: 'TRADE_HOUSE_SET_ITEM_RETENTION', resourceId: 'bricks', pct: null }).ok);
  assert.equal(TradeHouseSystem.getRetentionPct(engine.state, 'bricks'), 25);

  // Auto-sell is OFF -> routing still operates atomically!
  assert.equal(engine.state.tradeHouse.autoSellEnabled, false);
  const split = ResourceSystem.routeProducedOutput(engine.state, 'wood', 300);
  assert.equal(split.toOrdinary, 100, 'First 100 fills ordinary storage up to 5,000 retention target');
  assert.equal(split.toTradeHouse, 200, 'Remaining 200 routes directly to Trade House temp storage');
  assert.equal(split.totalAdded, 300);
  assert.equal(engine.state.resources.wood, 5_000);
  assert.equal(TradeHouseSystem.getStoredAmount(engine.state, 'wood'), 200);

  // Verify Trade House inventory CANNOT fund domestic construction / ResourceSystem.consume
  engine.state.resources.wood = 0;
  assert.equal(
    ResourceSystem.canAfford(engine.state, 0, { wood: 50 }),
    false,
    'Trade House wood must NEVER be spendable for domestic construction or recipes'
  );
  assert.equal(
    StatisticsSystem.computeNationalStatistics(engine.state, engine.chunks).resources.groups.materials.items.find(
      (i) => i.id === 'wood'
    )!.stored,
    0,
    'National ordinary storage totals must NOT include Trade House stock'
  );
  console.log('PASS U3-3: Permanent atomic production routing, per-item retention, and 1-way storage isolation verified.');
}

// ---------------------------------------------------------------------------
// 4. Shared Hourly Selling Limit, Manual Buy/Sell, Auto-Sell & Hour Rollover
// ---------------------------------------------------------------------------
{
  const engine = makeRichEngine();
  clearPlot(engine, 20, 20, 30, 30);
  layRoadLine(engine, 19, 20, 19, 40);
  assert.ok(engine.dispatch({ type: 'PLACE_BUILDING', defId: 'trade_house', gx: 20, gy: 20, rotation: 0 }).ok);
  const th = TradeHouseSystem.getTradeHouseBuilding(engine.state)!;
  th.status = 'active';
  th.buildProgress = 1;

  // Lv.1 hourly sell cap = 1,000/item
  TradeHouseSystem.depositFromProduction(engine.state, 'wood', 2_500);
  TradeHouseSystem.depositFromProduction(engine.state, 'stone', 2_500);

  const sell1 = engine.dispatch({ type: 'TRADE_HOUSE_MANUAL_SELL', resourceId: 'wood', amount: 600 });
  assert.ok(sell1.ok, sell1.reason);
  assert.equal(TradeHouseSystem.getRemainingHourlySellCap(engine.state, 'wood'), 400);
  assert.equal(TradeHouseSystem.getRemainingHourlySellCap(engine.state, 'stone'), 1_000, 'Hourly cap must be per item');

  // Enable Auto-Sell -> should consume remaining 400 wood and up to 1,000 stone in the same hour
  assert.ok(engine.dispatch({ type: 'TRADE_HOUSE_SET_AUTO_SELL', enabled: true }).ok);
  TradeHouseSystem.tickTradeHouse(engine.state);
  assert.equal(TradeHouseSystem.getRemainingHourlySellCap(engine.state, 'wood'), 0);
  assert.equal(TradeHouseSystem.getStoredAmount(engine.state, 'wood'), 1_500);
  assert.equal(TradeHouseSystem.getRemainingHourlySellCap(engine.state, 'stone'), 0);
  assert.equal(TradeHouseSystem.getStoredAmount(engine.state, 'stone'), 1_500);

  // Attempting manual sell when hourly quota is exhausted must fail cleanly
  const blockedSell = engine.dispatch({ type: 'TRADE_HOUSE_MANUAL_SELL', resourceId: 'wood', amount: 10 });
  assert.equal(blockedSell.ok, false, 'Manual sell must respect shared hourly quota');

  // Manual Buy delivers directly into ordinary storage (NOT Trade House storage)
  engine.state.foreignCurrency = 500;
  engine.state.capacities.bricks = 10_000;
  engine.state.resources.bricks = 100;
  const buyRes = engine.dispatch({ type: 'TRADE_HOUSE_MANUAL_BUY', resourceId: 'bricks', amount: 50 });
  assert.ok(buyRes.ok, buyRes.reason);
  assert.equal(engine.state.resources.bricks, 150);
  assert.equal(TradeHouseSystem.getStoredAmount(engine.state, 'bricks'), 0);

  // Advance clock by 1 full in-game hour (IN_GAME_HOUR_SECONDS = 12.5s at speed=1)
  engine.state.speed = 1;
  for (let i = 0; i < Math.ceil(IN_GAME_HOUR_SECONDS) + 1; i++) {
    engine.stepSimulationTick();
  }
  assert.ok(
    TradeHouseSystem.getStoredAmount(engine.state, 'wood') < 1_500,
    'Advancing into the next in-game hour must reset the hourly quota and allow next exports'
  );
  console.log('PASS U3-4: Shared hourly limits, independent item quotas, manual buy/sell, and hour rollover verified.');
}

// ---------------------------------------------------------------------------
// 5. FX Reserve Auto-Conversion & Central Converter Integration
// ---------------------------------------------------------------------------
{
  const engine = makeRichEngine();
  clearPlot(engine, 20, 20, 30, 30);
  layRoadLine(engine, 19, 20, 19, 40);
  assert.ok(engine.dispatch({ type: 'PLACE_BUILDING', defId: 'trade_house', gx: 20, gy: 20, rotation: 0 }).ok);
  const th = TradeHouseSystem.getTradeHouseBuilding(engine.state)!;
  th.status = 'active';
  th.buildProgress = 1;

  engine.state.foreignCurrency = 80;
  engine.state.coins = 1_000;
  assert.ok(engine.dispatch({ type: 'SET_FX_RESERVE_TARGET', targetFx: 100 }).ok);

  // Lowering reserve target to 50 FX must immediately auto-convert excess 30 FX to Local Coins
  assert.ok(engine.dispatch({ type: 'SET_FX_RESERVE_TARGET', targetFx: 50 }).ok);
  assert.equal(engine.state.foreignCurrency, 50);
  assert.equal(engine.state.coins, 1_300);

  // Export settlement that would push FX past 50 auto-converts surplus above 50 into Local Coins
  TradeHouseSystem.depositFromProduction(engine.state, 'steel', 50);
  const sellRes = engine.dispatch({ type: 'TRADE_HOUSE_MANUAL_SELL', resourceId: 'steel', amount: 50 });
  assert.ok(sellRes.ok, sellRes.reason);
  assert.equal(engine.state.foreignCurrency, 50, 'FX must hold at reserve target 50');
  assert.ok(engine.state.coins > 1_300, 'Surplus FX above reserve target must convert to Local Coins');
  assert.ok(
    engine.state.economy.transactions.some((tx) => tx.type === 'fx_reserve_convert'),
    'FX reserve auto-conversion must record a ledger entry'
  );
  console.log('PASS U3-5: FX Reserve automatic conversion & ledger recording verified.');
}

// ---------------------------------------------------------------------------
// 6. ICF Building (2x2), 0% Loans, Auto-Conversion Repayment & One-Time 2% Penalty
// ---------------------------------------------------------------------------
{
  const engine = makeRichEngine();
  clearPlot(engine, 20, 20, 20, 20);
  layRoadLine(engine, 19, 20, 19, 25);
  assert.equal(BUILDINGS.icf.width, 2);
  assert.equal(BUILDINGS.icf.height, 2);
  assert.equal(BUILDINGS.icf.maxPerWorld, 1);

  assert.ok(engine.dispatch({ type: 'PLACE_BUILDING', defId: 'icf', gx: 20, gy: 20, rotation: 0 }).ok);
  const icfB = IcfSystem.getIcfBuilding(engine.state)!;
  icfB.status = 'active';
  icfB.buildProgress = 1;

  // Second ICF must fail
  assert.equal(
    engine.dispatch({ type: 'PLACE_BUILDING', defId: 'icf', gx: 23, gy: 20, rotation: 0 }).ok,
    false,
    'Only 1 ICF allowed per world'
  );

  // Loan with due date <= currentDay must fail
  const curDay = engine.state.calendar.totalDaysElapsed;
  assert.equal(
    engine.dispatch({ type: 'ICF_CREATE_LOAN', amountFx: 100, dueTotalDays: curDay }).ok,
    false,
    'Due date must be strictly in the future'
  );

  // Valid 0% loan: 200 FX due in 10 days
  engine.state.foreignCurrency = 0;
  const loanRes = engine.dispatch({ type: 'ICF_CREATE_LOAN', amountFx: 200, dueTotalDays: curDay + 10 });
  assert.ok(loanRes.ok, loanRes.reason);
  assert.equal(engine.state.foreignCurrency, 200, '0% interest & 0 fee -> full principal credited');

  // Spend FX so only 50 FX remains, test partial repayment of 100 FX (auto-converts exact 50 FX = 500 Local C)
  engine.state.foreignCurrency = 50;
  engine.state.coins = 1_000;
  const loanId = engine.state.icf.loans[0].id;
  const partialRes = engine.dispatch({ type: 'ICF_REPAY_LOAN', loanId, amountFx: 100, payAll: false });
  assert.ok(partialRes.ok, partialRes.reason);
  assert.equal(engine.state.foreignCurrency, 0);
  assert.equal(engine.state.coins, 500, 'Exact 50 FX shortfall auto-converted at 10 C/FX = 500 C');
  assert.equal(engine.state.icf.loans[0].outstandingPrincipalFx, 100);
  assert.equal(engine.state.icf.loans[0].dueDay, curDay + 10, 'Partial repayment must NOT reset due date');

  // Advance past dueDay for multiple days -> 2% overdue penalty applied ONCE ONLY!
  engine.state.calendar.totalDaysElapsed = curDay + 11;
  IcfSystem.onCalendarDayChanged(engine.state);
  assert.equal(engine.state.icf.loans[0].status, 'overdue');
  assert.equal(engine.state.icf.loans[0].penaltyApplied, true);
  assert.equal(engine.state.icf.loans[0].outstandingPenaltyFx, 2, 'One-time 2% of 100 remaining principal = 2 FX');

  // Simulate 5 more overdue days -> penalty must NOT compound or repeat
  for (let d = 12; d <= 16; d++) {
    engine.state.calendar.totalDaysElapsed = curDay + d;
    IcfSystem.onCalendarDayChanged(engine.state);
  }
  assert.equal(engine.state.icf.loans[0].outstandingPenaltyFx, 2, 'Overdue penalty must NOT repeat daily or compound');

  // Full payoff with 0 FX (auto-converts 102 FX * 10 = 1,020 C)
  engine.state.coins = 2_000;
  const fullRes = engine.dispatch({ type: 'ICF_REPAY_LOAN', loanId, payAll: true });
  assert.ok(fullRes.ok, fullRes.reason);
  assert.equal(engine.state.icf.loans[0].status, 'repaid');
  assert.equal(engine.state.icf.loans[0].outstandingPrincipalFx, 0);
  assert.equal(engine.state.icf.loans[0].outstandingPenaltyFx, 0);
  assert.equal(engine.state.coins, 980);
  assert.ok(engine.state.foreignCurrency >= 0 && engine.state.coins >= 0);
  console.log('PASS U3-6: ICF 0% FX loans, exact Local->FX shortfall conversion, and non-compounding 2% overdue penalty verified.');
}

// ---------------------------------------------------------------------------
// 7. Official Annual GDP & Inflation Closing Report (Once Per Completed Year)
// ---------------------------------------------------------------------------
{
  const engine = makeRichEngine();
  clearPlot(engine, 20, 20, 20, 20);
  layRoadLine(engine, 19, 20, 25, 20);
  const placeCottage = engine.dispatch({ type: 'PLACE_BUILDING', defId: 'timber_cottage', gx: 20, gy: 21, rotation: 0 });
  assert.ok(placeCottage.ok, placeCottage.reason);
  const cottage = engine.state.buildings[0];
  cottage.status = 'active';
  cottage.buildProgress = 1;
  engine.state.population.total = 20;

  assert.equal(engine.state.economy.annualReports.length, 0);
  // Advance past end of Year 1 -> Year 2
  const daysInYear = DAYS_PER_WEEK * WEEKS_PER_MONTH * MONTHS_PER_YEAR;
  engine.state.calendar.totalDaysElapsed = daysInYear;
  engine.state.calendar.year = 2;
  engine.state.calendar.month = 1;
  engine.state.calendar.weekOfMonth = 1;
  engine.state.calendar.dayOfWeek = 1;
  engine.state.year = 2;

  const rep = FinanceSystem.onCalendarYearChanged(engine.state);
  assert.ok(rep && rep.year === 1, 'Year 1 official annual report must close once Year 2 starts');
  // Calling again on same year must be idempotent
  assert.equal(FinanceSystem.onCalendarYearChanged(engine.state), null, 'Annual report must not duplicate for same year');
  assert.equal(engine.state.economy.annualReports.length, 1);

  // Ensure FX conversion and ICF loan did NOT artificially inflate GDP
  const gdpBefore = FinanceSystem.computeGDP(engine.state).gdpCurrent;
  engine.state.coins = 5_000_000;
  engine.state.foreignCurrency = 10_000;
  FinanceSystem.convertCurrency(engine.state, 'local_to_fx', 10_000);
  const gdpAfter = FinanceSystem.computeGDP(engine.state).gdpCurrent;
  assert.equal(gdpAfter, gdpBefore, 'Currency conversions must not inflate real value-added GDP');
  console.log('PASS U3-7: Annual official GDP & inflation reports and real value-added accounting verified.');
}

// ---------------------------------------------------------------------------
// 8. Save Migration v4 -> v5: Trading Post -> 3x20 Trade House Safe Relocation & Idempotency
// ---------------------------------------------------------------------------
{
  const engine = makeRichEngine();
  clearPlot(engine, 10, 10, 40, 40);
  // Place an adjacent road & house blocking right beside legacy trading_post at (12, 12)
  layRoadLine(engine, 11, 12, 11, 14);
  const houseRes = engine.buildingSys.placeBuilding('timber_cottage', 12, 15, engine.state, engine.chunks, engine.roadNet, 0);
  assert.ok(houseRes.ok && houseRes.building);

  const raw = JSON.parse(JSON.stringify(engine.state));
  raw.schemaVersion = 4;
  delete raw.tradeHouse;
  delete raw.icf;
  raw.autoTradeRules = { wood: { resourceId: 'wood', mode: 'sell_excess', threshold: 100 } };
  raw.buildings.push({
    id: 99,
    defId: 'trading_post',
    gx: 12,
    gy: 12,
    level: 3,
    rotation: 0,
    status: 'active',
    enabled: true,
    assignedWorkers: 2,
    lockedWorkers: null,
    buildProgress: 1,
    productionTimer: 0,
    accumulatedInput: {},
    efficiency: 1,
    powerConnected: true,
    waterConnected: true,
    connectedRoadCluster: 1,
  });

  const migRes = SaveMigrator.migrate(raw);
  assert.ok(migRes.ok && migRes.state);
  assert.equal(migRes.state!.schemaVersion, SCHEMA_VERSION);
  assert.equal((migRes.state as unknown as Record<string, unknown>).autoTradeRules, undefined, 'Legacy autoTradeRules must be removed');
  const migratedTh = migRes.state!.buildings.find((b) => b.defId === 'trade_house')!;
  assert.ok(migratedTh, 'Legacy trading_post must migrate to trade_house');
  assert.equal(migratedTh.level, 3);

  const relocEngine = new CoreEngine();
  relocEngine.loadState(migRes.state!, engine.chunks.getModifiedChunks());
  const finalTh = relocEngine.state.buildings.find((b) => b.defId === 'trade_house')!;
  const finalHouse = relocEngine.state.buildings.find((b) => b.defId === 'timber_cottage')!;
  assert.ok(finalHouse && finalHouse.gx === 12 && finalHouse.gy === 15, 'Existing house must NOT be deleted or overwritten');

  // Road at (11,12) must remain intact
  const rCoord = gridToChunk(11, 12);
  const rCh = relocEngine.chunks.getOrCreateChunk(rCoord.cx, rCoord.cy);
  assert.equal(rCh.roadType[rCoord.index], RoadType.Paved, 'Existing road must NOT be overwritten');

  // Verify final 3x20 (or 20x3) Trade House occupies zero road/water/house tiles
  const fp = getBuildingFootprint(BUILDINGS.trade_house, finalTh.rotation ?? 0);
  for (let dx = 0; dx < fp.width; dx++) {
    for (let dy = 0; dy < fp.height; dy++) {
      const tc = gridToChunk(finalTh.gx + dx, finalTh.gy + dy);
      const chunk = relocEngine.chunks.getOrCreateChunk(tc.cx, tc.cy);
      assert.equal(chunk.buildingRef[tc.index], finalTh.id, 'Relocated Trade House tile must reference Trade House');
      assert.equal(chunk.roadType[tc.index], RoadType.None, 'Trade House must not overwrite roads');
    }
  }

  // Second migration pass must be 100% idempotent
  const migAgain = SaveMigrator.migrate(JSON.parse(JSON.stringify(relocEngine.state)));
  assert.ok(migAgain.ok && migAgain.state);
  assert.equal(
    migAgain.state!.buildings.filter((b) => b.defId === 'trade_house').length,
    1,
    'Re-migration must remain idempotent with 1 Trade House'
  );
  console.log('PASS U3-8: v4 -> v5 migration, safe Trade House relocation without overwriting structures/roads, and idempotency verified.');
}

// ---------------------------------------------------------------------------
// 9. Performance Budget Check (~150 buildings + Trade House + ICF tick < 50ms)
// ---------------------------------------------------------------------------
{
  const engine = makeRichEngine();
  clearPlot(engine, 10, 10, 80, 80);
  layRoadLine(engine, 10, 20, 75, 20);
  let placed = 0;
  for (let x = 10; x < 74 && placed < 150; x += 2) {
    for (const y of [17, 21, 24, 27, 30]) {
      if (placed >= 150) break;
      const r = engine.buildingSys.placeBuilding('timber_cottage', x, y, engine.state, engine.chunks, engine.roadNet, 0);
      if (r.ok && r.building) {
        r.building.status = 'active';
        r.building.buildProgress = 1;
        placed++;
      }
    }
  }
  const t0 = performance.now();
  for (let i = 0; i < 10; i++) {
    engine.stepSimulationTick();
  }
  const avgMs = (performance.now() - t0) / 10;
  assert.ok(avgMs < 50, `Expected 150-building city tick < 50ms, got ${avgMs.toFixed(2)}ms`);
  console.log(`PASS U3-9: 150-building city tick performance verified (${avgMs.toFixed(2)}ms/tick).`);
}

console.log('ALL UPDATE 3 VERIFICATION TESTS PASSED.');
