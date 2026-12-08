import * as db from "./ticketing.db.js";
import * as managementDb from "./ticketing.management.db.js";

export async function createTicketType(
  input: Parameters<typeof db.createTicketType>[0]
) {
  return db.createTicketType(input);
}
export async function listTicketTypes(eventId: string, userId: string | null) {
  return db.listTicketTypes(eventId, userId);
}
export async function listManagedTicketTypes(eventId: string, userId: string) {
  return db.listManagedTicketTypes(eventId, userId);
}
export async function createHold(input: Parameters<typeof db.createHold>[0]) {
  return db.createHold(input);
}
export async function releaseHold(holdId: string, userId: string) {
  return db.releaseHold(holdId, userId);
}

export async function createTicketTypeVersion(
  input: Parameters<typeof managementDb.createTicketTypeVersion>[0]
) {
  return managementDb.createTicketTypeVersion(input);
}

export async function updateTicketTypeSalesRules(
  input: Parameters<typeof managementDb.updateTicketTypeSalesRules>[0]
) {
  return managementDb.updateTicketTypeSalesRules(input);
}

export async function changeTicketTypeStatus(
  input: Parameters<typeof managementDb.changeTicketTypeStatus>[0]
) {
  return managementDb.changeTicketTypeStatus(input);
}

export async function adjustTicketTypeCapacity(
  input: Parameters<typeof managementDb.adjustTicketTypeCapacity>[0]
) {
  return managementDb.adjustTicketTypeCapacity(input);
}

export async function listManagedTicketHolds(
  input: Parameters<typeof managementDb.listManagedTicketHolds>[0]
) {
  return managementDb.listManagedTicketHolds(input);
}

export async function consumeAndIssueTicketHold(
  input: Parameters<typeof db.consumeAndIssueTicketHold>[0]
) {
  return db.consumeAndIssueTicketHold(input);
}


export async function listCustomerTickets(
  input: Parameters<typeof db.listCustomerTickets>[0]
) {
  return db.listCustomerTickets(input);
}

export async function getCustomerTicketCredential(
  input: Parameters<typeof db.getCustomerTicketCredential>[0]
) {
  return db.getCustomerTicketCredential(input);
}
