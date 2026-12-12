import { tb } from "./client";

export async function deleteTinybirdCustomerEvents({
  customerId,
}: {
  customerId: string;
}) {
  if (!customerId.startsWith("cus_")) {
    throw new Error(`Invalid customer ID: ${customerId}`);
  }

  await tb.deleteCustomerEvents(customerId);
}
