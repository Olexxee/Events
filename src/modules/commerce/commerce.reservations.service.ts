import * as repository from "./commerce.reservations.repository.js";
import { getOrder } from "./commerce.service.js";

export async function initiateReservations(input: {
  orderId: string;
  customerUserId: string;
  requestId: string | null;
}) {
  const order = await repository.initiateTicketingReservations(input);
  const detail = await getOrder(order.id, input.customerUserId);
  return { order: detail.order };
}


export async function acceptZeroValue(input: {
  orderId: string;
  customerUserId: string;
  requestId: string | null;
}) {
  const order = await repository.acceptZeroValueOrder(input);
  const detail = await getOrder(order.id, input.customerUserId);
  return { order: detail.order };
}
