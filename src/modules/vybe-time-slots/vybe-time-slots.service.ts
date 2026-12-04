import {
  addTimeSlotResourceGroupMember,
  createTimeSlotCapacityHold,
  discoverPublicTimeSlotOccurrences,
  createTimeSlotOccurrence,
  createTimeSlotResource,
  createTimeSlotResourceGroup,
  getTimeSlotCapacityAvailability,
  getTimeSlotResourceAvailability,
  createTimeSlotResourceHold,
  releaseTimeSlotHold,
  listProviderTimeSlotOccurrences,
  listProviderTimeSlotResourceGroups,
  listProviderTimeSlotResources,
  listProviderTimeSlotResourceGroupMembers,
  updateProviderTimeSlotOccurrence
} from "./vybe-time-slots.db.js";

export const createVybeTimeSlotOccurrence = createTimeSlotOccurrence;
export const createVybeTimeSlotResourceGroup = createTimeSlotResourceGroup;
export const createVybeTimeSlotResource = createTimeSlotResource;
export const addVybeTimeSlotResourceGroupMember =
  addTimeSlotResourceGroupMember;
export const getVybeTimeSlotAvailability = getTimeSlotCapacityAvailability;
export const discoverVybePublicTimeSlotOccurrences =
  discoverPublicTimeSlotOccurrences;
export const createVybeTimeSlotCapacityHold = createTimeSlotCapacityHold;
export const getVybeTimeSlotResourceAvailability =
  getTimeSlotResourceAvailability;
export const createVybeTimeSlotResourceHold = createTimeSlotResourceHold;
export const releaseVybeTimeSlotHold = releaseTimeSlotHold;
export const listVybeProviderTimeSlotOccurrences =
  listProviderTimeSlotOccurrences;
export const listVybeProviderTimeSlotResourceGroups =
  listProviderTimeSlotResourceGroups;
export const listVybeProviderTimeSlotResources = listProviderTimeSlotResources;
export const listVybeProviderTimeSlotResourceGroupMembers =
  listProviderTimeSlotResourceGroupMembers;

export { assertOfferingAvailabilityAccess as assertVybeOfferingAvailabilityAccess } from "./vybe-time-slots.db.js";

export const updateVybeProviderTimeSlotOccurrence =
  updateProviderTimeSlotOccurrence;
