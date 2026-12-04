import {
  adjustInventoryAllocation,
  createInventoryHold,
  createInventoryPool,
  getInventoryAvailability,
  releaseInventoryHold,
  listProviderInventoryPools,
  listProviderInventoryPoolAllocations
} from "./vybe-inventory.db.js";
import {
  createVybeStockReservation,
  releaseVybeStockReservation
} from "./vybe-reservations.db.js";
import {
  createVybeSellableVariantVersion,
  createVybeStockQuote
} from "./vybe-commercial.db.js";
import {
  createVybeFulfilmentLocation as createFulfilmentLocation,
  createVybeSellableVariant as createSellableVariant,
  setVybeFulfilmentLocationStatus,
  setVybeSellableVariantStatus,
  listVybeProviderLocations,
  listVybeProviderVariants,
  listVybeStockMovements,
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
export {
  setVybeFulfilmentLocationStatus,
  setVybeSellableVariantStatus,
  listVybeProviderLocations,
  listVybeProviderVariants,
  listVybeStockMovements
};
export {
  createVybeSellableVariantVersion,
  createVybeStockQuote,
  createVybeStockReservation,
  releaseVybeStockReservation
};

export { assertOfferingCanTrade as assertVybeOfferingCanTrade } from "./vybe-inventory.db.js";

export const listVybeProviderInventoryPools = listProviderInventoryPools;
export const listVybeProviderInventoryPoolAllocations =
  listProviderInventoryPoolAllocations;
