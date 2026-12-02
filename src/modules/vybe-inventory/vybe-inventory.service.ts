import {
  adjustInventoryAllocation,
  createInventoryHold,
  createInventoryPool,
  getInventoryAvailability,
  releaseInventoryHold
} from "./vybe-inventory.db.js";
import {
  createVybeSellableVariantVersion,
  createVybeStockQuote
} from "./vybe-commercial.db.js";
import {
  createVybeFulfilmentLocation as createFulfilmentLocation,
  createVybeSellableVariant as createSellableVariant,
  listVybeProviderStock as listProviderStock,
  recordVybeStockMovement as recordStockMovement
} from "./vybe-stock.db.js";

export const createVybeInventoryPool = createInventoryPool;
export const adjustVybeInventoryAllocation = adjustInventoryAllocation;
export const getVybeInventoryAvailability = getInventoryAvailability;
export const createVybeInventoryHold = createInventoryHold;
export const releaseVybeInventoryHold = releaseInventoryHold;
export const createVybeFulfilmentLocation = createFulfilmentLocation;
export const createVybeSellableVariant = createSellableVariant;
export const recordVybeStockMovement = recordStockMovement;
export const listVybeProviderStock = listProviderStock;
export { createVybeSellableVariantVersion, createVybeStockQuote };

export { assertOfferingCanTrade as assertVybeOfferingCanTrade } from "./vybe-inventory.db.js";
