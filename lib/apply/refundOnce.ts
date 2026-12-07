export interface RefundOnceOperations {
  hasAlreadyRefunded(): Promise<boolean>;
  refund(): Promise<boolean>;
}

/** Repeated failure handling skips the RPC after the refund marker is visible. */
export async function refundOnce(
  operations: RefundOnceOperations
): Promise<boolean> {
  if (await operations.hasAlreadyRefunded()) return false;
  return operations.refund();
}
