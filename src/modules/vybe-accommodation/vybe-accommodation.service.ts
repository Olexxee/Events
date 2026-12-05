import {
  createAccommodationHold as createHold,
  discoverPublicAccommodationRoomCategory,
  getAccommodationAvailability as getAvailability,
  getMyAccommodationHold,
  releaseMyAccommodationHold
} from "./vybe-accommodation.holds.db.js";
import {
  adjustAccommodationAllocationNight as adjustAllocationNight,
  createAccommodationAllocation as createAllocation,
  createAccommodationProperty as createProperty,
  createAccommodationRoomCategory as createRoomCategory,
  listMyAccommodationProperties,
  listProviderAccommodationProperties,
  listProviderAccommodationRoomCategories,
  listProviderAccommodationAllocations,
  listProviderAccommodationAllocationAdjustments,
  releaseAccommodationAllocation as releaseAllocation,
  updateAccommodationPhysicalCapacity,
  updateAccommodationPropertyStatus,
  updateAccommodationRoomCategoryStatus,
  updateAccommodationAllocationStatus
} from "./vybe-accommodation.db.js";

export const createVybeAccommodationProperty = createProperty;
export const listMyVybeAccommodationProperties = listMyAccommodationProperties;
export const listVybeProviderAccommodationProperties =
  listProviderAccommodationProperties;
export const listVybeProviderAccommodationRoomCategories =
  listProviderAccommodationRoomCategories;
export const listVybeProviderAccommodationAllocations =
  listProviderAccommodationAllocations;
export const listVybeProviderAccommodationAllocationAdjustments =
  listProviderAccommodationAllocationAdjustments;
export const createVybeAccommodationRoomCategory = createRoomCategory;
export const updateVybeAccommodationPhysicalCapacity =
  updateAccommodationPhysicalCapacity;
export const createVybeAccommodationAllocation = createAllocation;
export const adjustVybeAccommodationAllocationNight = adjustAllocationNight;
export const releaseVybeAccommodationAllocation = releaseAllocation;

export const getVybeAccommodationAvailability = getAvailability;
export const discoverVybePublicAccommodationRoomCategory =
  discoverPublicAccommodationRoomCategory;
export const createVybeAccommodationHold = createHold;
export const getMyVybeAccommodationHold = getMyAccommodationHold;
export const releaseMyVybeAccommodationHold = releaseMyAccommodationHold;

export const updateVybeAccommodationPropertyStatus =
  updateAccommodationPropertyStatus;
export const updateVybeAccommodationRoomCategoryStatus =
  updateAccommodationRoomCategoryStatus;
export const updateVybeAccommodationAllocationStatus =
  updateAccommodationAllocationStatus;
