import type { VybeCategory } from "@prisma/client";
import {
  activateCategory,
  createOfferingDraft,
  listPublicOfferings,
  listOrganizationVybeOfferings,
  listVybeCategoryActivations,
  getOrganizationVybeOffering,
  publishOffering,
  updateOfferingDraft
} from "./vybe-catalogue.db.js";
import {
  createProviderEntityOfferingDraft,
  getProviderEntityOffering,
  listProviderEntityOfferings,
  updateProviderEntityOfferingDraft
} from "./vybe-provider-entity-catalogue.db.js";
import { getManagedVybeOfferingSupplyReadiness } from "./vybe-readiness.db.js";
import type { VybeOfferingContent } from "./vybe-catalogue.validators.js";

export function createVybeOffering(input: {
  organizationId: string;
  actorUserId: string;
  category: VybeCategory;
  content: VybeOfferingContent;
}) {
  return createOfferingDraft(input);
}

export function updateVybeOffering(input: {
  offeringId: string;
  actorUserId: string;
  content: VybeOfferingContent;
}) {
  return updateOfferingDraft(input);
}

export function publishVybeOffering(input: {
  offeringId: string;
  actorUserId: string;
}) {
  return publishOffering(input);
}

export function setVybeCategoryActivation(input: {
  category: VybeCategory;
  actorUserId: string;
  active: boolean;
  reason: string;
  checks: {
    key: string;
    completed: true;
    evidenceReference: string;
    notes: string;
  }[];
}) {
  return activateCategory(input);
}

export async function discoverVybeOffering(input: {
  id: string;
  eventId?: string;
}) {
  const offerings = await listPublicOfferings(input);
  return offerings[0] ?? null;
}

export function discoverVybeOfferings(input: {
  category?: VybeCategory;
  city?: string;
  state?: string;
  eventId?: string;
}) {
  return listPublicOfferings(input);
}

export function listManagedVybeOfferings(input: {
  organizationId: string;
  actorUserId: string;
  limit: number;
  cursor?: string;
}) {
  return listOrganizationVybeOfferings(input);
}

export function getManagedVybeOffering(input: {
  organizationId: string;
  actorUserId: string;
  offeringId: string;
}) {
  return getOrganizationVybeOffering(input);
}

export function discoverVybeCategoryActivations() {
  return listVybeCategoryActivations();
}

export function getManagedVybeOfferingReadiness(input: {
  organizationId: string;
  actorUserId: string;
  offeringId: string;
}) {
  return getManagedVybeOfferingSupplyReadiness(input);
}


export function createProviderEntityVybeOffering(input: {
  providerEntityId: string;
  actorUserId: string;
  category: VybeCategory;
  content: VybeOfferingContent;
}) {
  return createProviderEntityOfferingDraft(input);
}

export function listManagedProviderEntityVybeOfferings(input: {
  providerEntityId: string;
  actorUserId: string;
  limit: number;
  cursor?: string;
}) {
  return listProviderEntityOfferings(input);
}

export function getManagedProviderEntityVybeOffering(input: {
  providerEntityId: string;
  actorUserId: string;
  offeringId: string;
}) {
  return getProviderEntityOffering(input);
}


export function updateManagedProviderEntityVybeOffering(input: {
  providerEntityId: string;
  offeringId: string;
  actorUserId: string;
  content: VybeOfferingContent;
}) {
  return updateProviderEntityOfferingDraft(input);
}
